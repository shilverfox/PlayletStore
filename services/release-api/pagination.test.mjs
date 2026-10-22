import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { paginationFixture } from './pagination-fixture.mjs';

const lists = [
  ['/uploads', 'uploads', 'uploadId'],
  ['/artifacts', 'artifacts', 'artifactId'],
  ['/releases', 'releases', 'releaseId'],
  ['/channels/stable/history', 'history', 'generation'],
];
const identity = (record, key) =>
  key === 'artifactId' ? record.manifest.artifactId : record[key];
const descending = (values) =>
  [...values].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
async function remainder(s, route, field, first, token) {
  const all = [...first[field]],
    cursors = new Set();
  let cursor = first.page.nextCursor;
  while (cursor) {
    assert.ok(!cursors.has(cursor));
    cursors.add(cursor);
    const page = await s.ok(s.scope() + route + '?cursor=' + cursor, { token });
    assert.equal(page.page.limit, first.page.limit);
    all.push(...page[field]);
    cursor = page.page.nextCursor;
  }
  return all;
}
test('real HTTP/SQLite traverses 505 legal rows per list, same-ms ties and concurrent new rows stay outside the high-water set', async (t) => {
  const s = await paginationFixture(t, 505),
    starts = [];
  for (const [route, field, key] of lists) {
    const legacy = await s.ok(s.scope() + route);
    assert.equal(legacy[field].length, 500);
    assert.ok(legacy.page.nextCursor);
    starts.push(await s.ok(s.scope() + route + '?limit=73'));
  }
  const extra = await s.insert(900);
  await s.history(s.seeds[0]);
  for (let i = 0; i < lists.length; i++) {
    const [route, field, key] = lists[i],
      rows = await remainder(s, route, field, starts[i]);
    const ids = rows.map((r) => identity(r, key)),
      expected =
        key === 'generation'
          ? Array.from({ length: 505 }, (_, n) => 505 - n)
          : descending(s.seeds.slice(0, 505).map((r) => r[key]));
    assert.deepEqual(ids, expected, field);
    assert.equal(new Set(ids).size, 505);
    assert.ok(!ids.includes(extra[key]));
    assert.equal((await s.ok(s.scope() + route + '?limit=1'))[field].length, 1);
  }
});
test('artifact environment imports after the first page do not enter that membership traversal', async (t) => {
  const s = await paginationFixture(t, 3);
  for (const seed of s.seeds.slice(0, 2))
    await s.ok(s.scope('production') + `/artifacts/${seed.artifactId}/import`, {
      value: { sourceEnvironment: 'staging' },
    });
  const first = await s.ok(s.scope('production') + '/artifacts?limit=1');
  await s.ok(
    s.scope('production') + `/artifacts/${s.seeds[2].artifactId}/import`,
    { value: { sourceEnvironment: 'staging' } },
  );
  const next = await s.ok(
    s.scope('production') + '/artifacts?cursor=' + first.page.nextCursor,
  );
  assert.deepEqual(
    new Set(
      [...first.artifacts, ...next.artifacts].map((r) => r.manifest.artifactId),
    ),
    new Set(s.seeds.slice(0, 2).map((r) => r.artifactId)),
  );
});
test('cursor is actor/app/env/list/channel/limit bound, persists restart, expires explicitly, and every page rechecks current authorization', async (t) => {
  const s = await paginationFixture(t, 3),
    reader = await s.credential('reader'),
    other = await s.credential('reader');
  const first = await s.ok(s.scope() + '/releases?limit=1', {
      token: reader.token,
    }),
    cursor = first.page.nextCursor;
  for (const route of [
    s.scope('production') + '/releases',
    s.scope() + '/artifacts',
    s.scope() + '/channels/other/history',
  ]) {
    const result = await s.request(route + '?cursor=' + cursor, {
      token: reader.token,
    });
    assert.ok([400, 403].includes(result.status));
  }
  await s.ok(
    '/v1/apps',
    { value: { appId: 'other', displayName: 'Other' } },
    201,
  );
  assert.equal(
    (
      await s.request(
        s.scope('staging', 'other') + '/releases?cursor=' + cursor,
        { token: reader.token },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await s.request(s.scope() + '/releases?cursor=' + cursor, {
        token: other.token,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await s.request(s.scope() + '/releases?limit=2&cursor=' + cursor, {
        token: reader.token,
      })
    ).status,
    400,
  );
  const bootstrapPage = await s.ok(s.scope() + '/releases?limit=1');
  assert.equal(
    (
      await s.request(
        s.scope('staging', 'other') +
          '/releases?cursor=' +
          bootstrapPage.page.nextCursor,
      )
    ).status,
    400,
  );
  const historyPage = await s.ok(
    s.scope() + '/channels/stable/history?limit=1',
  );
  assert.equal(
    (
      await s.request(
        s.scope() +
          '/channels/other/history?cursor=' +
          historyPage.page.nextCursor,
      )
    ).status,
    400,
  );
  await s.restart();
  assert.equal(
    (
      await s.request(s.scope() + '/releases?cursor=' + cursor, {
        token: reader.token,
      })
    ).status,
    200,
  );
  const db = new DatabaseSync(
    path.join(s.config.dataDirectory, 'release.sqlite'),
  );
  try {
    db.prepare('UPDATE credentials SET grants=? WHERE id=?').run(
      JSON.stringify([
        {
          appId: 'app',
          environment: 'staging',
          role: 'publisher',
          permissions: ['upload'],
        },
      ]),
      reader.credentialId,
    );
  } finally {
    db.close();
  }
  assert.equal(
    (
      await s.request(s.scope() + '/releases?cursor=' + cursor, {
        token: reader.token,
      })
    ).status,
    403,
  );
  await s.ok(s.scope() + `/credentials/${other.credentialId}`, {
    method: 'DELETE',
    value: {},
  });
  assert.equal(
    (
      await s.request(s.scope() + '/releases?cursor=malformed', {
        token: other.token,
      })
    ).status,
    401,
  );
  s.clock += 30 * 60 * 1000 + 1;
  const expired = await s.request(s.scope() + '/releases?cursor=' + cursor); // wrong actor is still invalid, not an expiry oracle
  assert.equal(expired.status, 400);
  const b = await s.ok(s.scope() + '/releases?limit=1');
  s.clock += 30 * 60 * 1000 + 1;
  assert.deepEqual(
    await s.request(s.scope() + '/releases?cursor=' + b.page.nextCursor),
    { status: 410, value: { error: 'cursor-expired' } },
  );
});
test('uploads remain SQL actor-filtered across pages and cross-actor cursors cannot widen them', async (t) => {
  const s = await paginationFixture(t),
    a = await s.credential('publisher'),
    b = await s.credential('publisher'),
    envelope = s.envelope(100);
  const mine = [];
  for (let n = 0; n < 6; n++) {
    const u = await s.ok(
      s.scope() + '/uploads',
      { token: n % 2 ? a.token : b.token, value: envelope },
      201,
    );
    if (n % 2) mine.push(u.uploadId);
  }
  const first = await s.ok(s.scope() + '/uploads?limit=1', { token: a.token });
  const rows = await remainder(s, '/uploads', 'uploads', first, a.token);
  assert.deepEqual(
    rows.map((r) => r.uploadId),
    descending(mine),
  );
  assert.equal(
    (
      await s.request(s.scope() + '/uploads?cursor=' + first.page.nextCursor, {
        token: b.token,
      })
    ).status,
    400,
  );
});
test('strict query/cursor schemas reject duplicates, tampering, malformed signed fields and unsupported endpoint queries as bounded 4xx', async (t) => {
  const s = await paginationFixture(t, 2),
    first = await s.ok(s.scope() + '/releases?limit=1'),
    valid = first.page.nextCursor;
  for (const query of [
    'limit=0',
    'limit=501',
    'limit=01',
    'limit=-1',
    'limit=1.0',
    'limit=1&limit=2',
    'unknown=1',
    'cursor=',
    'cursor=x',
    'cursor=' + valid + '&cursor=' + valid,
    'cursor=' + valid.slice(0, -1) + (valid.at(-1) === 'A' ? 'B' : 'A'),
    'cursor=' + 'a'.repeat(2100),
  ])
    assert.equal(
      (await s.request(s.scope() + '/releases?' + query)).status,
      400,
      query.slice(0, 80),
    );
  assert.equal(
    (await s.request(s.scope() + '/modules?limit=1')).value.error,
    'query-not-supported',
  );
  const db = new DatabaseSync(
    path.join(s.config.dataDirectory, 'release.sqlite'),
  );
  let key;
  try {
    key = Buffer.from(
      db
        .prepare(
          "SELECT value FROM service_settings WHERE key='list_cursor_hmac_v1'",
        )
        .get().value,
      'hex',
    );
  } finally {
    db.close();
  }
  const original = JSON.parse(
    Buffer.from(valid.split('.')[0], 'base64url').toString(),
  );
  for (const change of [
    (p) => (p.extra = true),
    (p) => (p.snapshot.fence = -1),
    (p) => (p.snapshot.membership = 1.5),
    (p) => (p.snapshot.fence = Number.MAX_SAFE_INTEGER + 1),
    (p) => (p.last.created = '1'),
    (p) => (p.last.id = {}),
    (p) => (p.limit = 501),
    (p) => (p.expires = null),
    (p) => (p.scope[0] = 3),
  ]) {
    const payload = structuredClone(original);
    change(payload);
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url'),
      signature = createHmac('sha256', key)
        .update('foundation-release-list-cursor-v1\0')
        .update(body)
        .digest('base64url');
    const result = await s.request(
      s.scope() + '/releases?cursor=' + body + '.' + signature,
    );
    assert.equal(result.status, 400);
    assert.equal(result.value.error, 'invalid-cursor');
  }
});
