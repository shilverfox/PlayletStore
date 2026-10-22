import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { canonicalJson, fail } from './primitives.mjs';

const MAX = Number.MAX_SAFE_INTEGER,
  TTL = 30 * 60 * 1000;
const safeInteger = (value) =>
  Number.isSafeInteger(value) && value >= 0 && value <= MAX;
const exact = (value, keys) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((k) => Object.hasOwn(value, k));
export function paginationRoute(route) {
  return (
    ['/uploads', '/artifacts', '/releases'].includes(route) ||
    /^\/channels\/[A-Za-z0-9._-]+\/history$/.test(route)
  );
}

/** Stable append-membership traversal, not a transaction snapshot of mutable values. */
export function createListPagination(db, now) {
  db.prepare(
    "INSERT OR IGNORE INTO service_settings(key,value) VALUES('list_cursor_hmac_v1',?)",
  ).run(randomBytes(32).toString('hex'));
  const stored = db
    .prepare(
      "SELECT value FROM service_settings WHERE key='list_cursor_hmac_v1'",
    )
    .get()?.value;
  if (typeof stored !== 'string' || !/^[a-f0-9]{64}$/.test(stored))
    throw Error('Invalid persisted list cursor key');
  const key = Buffer.from(stored, 'hex');
  const mac = (payload) =>
    createHmac('sha256', key)
      .update('foundation-release-list-cursor-v1\0')
      .update(payload)
      .digest();
  function encode(payload) {
    const body = Buffer.from(canonicalJson(payload)).toString('base64url');
    return body + '.' + mac(body).toString('base64url');
  }
  function decode(cursor, scope, requestedLimit) {
    try {
      if (
        typeof cursor !== 'string' ||
        cursor.length > 2048 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(cursor)
      )
        throw Error();
      const [body, signature] = cursor.split('.'),
        decoded = Buffer.from(body, 'base64url'),
        supplied = Buffer.from(signature, 'base64url');
      if (
        decoded.toString('base64url') !== body ||
        supplied.toString('base64url') !== signature ||
        supplied.length !== 32 ||
        !timingSafeEqual(mac(body), supplied)
      )
        throw Error();
      const p = JSON.parse(decoded.toString('utf8'));
      if (
        !exact(p, ['v', 'scope', 'limit', 'snapshot', 'last', 'expires']) ||
        p.v !== 1 ||
        !Array.isArray(p.scope) ||
        p.scope.length !== 4 ||
        !p.scope.every(
          (s) => typeof s === 'string' && s.length >= 1 && s.length <= 256,
        ) ||
        canonicalJson(p.scope) !== canonicalJson(scope) ||
        !Number.isSafeInteger(p.limit) ||
        p.limit < 1 ||
        p.limit > 500 ||
        (requestedLimit !== undefined && requestedLimit !== p.limit) ||
        !exact(p.snapshot, ['fence', 'membership']) ||
        !safeInteger(p.snapshot.fence) ||
        !safeInteger(p.snapshot.membership) ||
        !exact(p.last, ['created', 'id']) ||
        !safeInteger(p.last.created) ||
        typeof p.last.id !== 'string' ||
        p.last.id.length > 128 ||
        !(scope[2].endsWith('/history')
          ? p.last.id === '' && p.last.created <= p.snapshot.fence
          : /^[A-Za-z0-9:._-]+$/.test(p.last.id)) ||
        !safeInteger(p.expires)
      )
        throw Error();
      if (p.expires <= now()) fail(410, 'cursor-expired');
      return p;
    } catch (error) {
      if (error.status === 410) throw error;
      fail(400, 'invalid-cursor');
    }
  }
  return function list({ params, app, env, route, actor, channel }) {
    for (const name of params.keys())
      if (
        !['limit', 'cursor'].includes(name) ||
        params.getAll(name).length !== 1
      )
        fail(400, 'invalid-list-query');
    const rawLimit = params.get('limit');
    if (
      rawLimit !== null &&
      (!/^[1-9][0-9]{0,2}$/.test(rawLimit) || Number(rawLimit) > 500)
    )
      fail(400, 'invalid-list-limit');
    const requestedLimit = rawLimit === null ? undefined : Number(rawLimit),
      scope = [app, env, route, actor.id];
    let p;
    if (params.has('cursor'))
      p = decode(params.get('cursor'), scope, requestedLimit);
    else {
      const table = {
        '/uploads': 'uploads',
        '/artifacts': 'artifacts',
        '/releases': 'releases',
      }[route];
      p = {
        v: 1,
        scope,
        limit: requestedLimit ?? 500,
        snapshot: {
          fence: channel
            ? db
                .prepare(
                  'SELECT COALESCE(MAX(generation),0) AS n FROM history WHERE app=? AND env=? AND channel=?',
                )
                .get(app, env, channel).n
            : db
                .prepare('SELECT COALESCE(MAX(rowid),0) AS n FROM ' + table)
                .get().n,
          membership:
            route === '/artifacts'
              ? db
                  .prepare(
                    'SELECT COALESCE(MAX(rowid),0) AS n FROM artifact_environments',
                  )
                  .get().n
              : 0,
        },
        last: null,
        expires: now() + TTL,
      };
    }
    let sql, values, ordering;
    if (route === '/uploads') {
      sql =
        'SELECT u.id,u.envelope,u.status,u.created FROM uploads u WHERE u.app=? AND u.env=? AND u.rowid<=?';
      values = [app, env, p.snapshot.fence];
      if (!actor.bootstrap) {
        sql += ' AND u.actor=?';
        values.push(actor.id);
      }
      ordering = 'u';
    } else if (route === '/artifacts') {
      sql =
        'SELECT a.id,a.envelope,a.created FROM artifacts a WHERE a.app=? AND a.rowid<=? AND EXISTS(SELECT 1 FROM artifact_environments e WHERE e.app=a.app AND e.artifact=a.id AND e.env=? AND e.rowid<=?)';
      values = [app, p.snapshot.fence, env, p.snapshot.membership];
      ordering = 'a';
    } else if (route === '/releases') {
      sql =
        'SELECT r.id,r.spec,r.status,r.created FROM releases r WHERE r.app=? AND r.env=? AND r.rowid<=?';
      values = [app, env, p.snapshot.fence];
      ordering = 'r';
    } else {
      sql =
        'SELECT generation,state FROM history WHERE app=? AND env=? AND channel=? AND generation<=?';
      values = [app, env, channel, p.snapshot.fence];
    }
    if (p.last) {
      if (channel) {
        sql += ' AND generation<?';
        values.push(p.last.created);
      } else {
        sql += ` AND (${ordering}.created<? OR (${ordering}.created=? AND ${ordering}.id COLLATE BINARY<?))`;
        values.push(p.last.created, p.last.created, p.last.id);
      }
    }
    sql += channel
      ? ' ORDER BY generation DESC LIMIT ?'
      : ` ORDER BY ${ordering}.created DESC,${ordering}.id COLLATE BINARY DESC LIMIT ?`;
    values.push(p.limit + 1);
    const rows = db.prepare(sql).all(...values),
      more = rows.length > p.limit;
    if (more) rows.pop();
    const last = rows.at(-1),
      nextCursor = more
        ? encode({
            ...p,
            last: channel
              ? { created: last.generation, id: '' }
              : { created: last.created, id: last.id },
          })
        : null;
    return { rows, page: { limit: p.limit, nextCursor } };
  };
}
