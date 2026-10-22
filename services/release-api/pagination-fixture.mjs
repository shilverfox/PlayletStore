/** Isolated legal HTTP fixtures. No device evidence and no production service. */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createReleaseService } from './service.mjs';
import {
  createArtifactManifest,
  canonicalJson,
} from '../../packages/module-contracts/artifact-manifest.mjs';

export async function paginationFixture(t, count = 0) {
  const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'release-pagination-'),
    ),
    keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const config = {
    dataDirectory: path.join(directory, 'data'),
    bootstrapToken: 'pagination-test-'.padEnd(64, 'x'),
    publicOrigin: 'http://127.0.0.1:1',
    allowHttp: true,
    signingPrivateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    signingKeyId: 'pagination-test',
    artifactKeys: {
      app: { test: keys.publicKey.export({ type: 'spki', format: 'pem' }) },
    },
    now: () => clock,
  };
  let clock = 1770000000000,
    service,
    base,
    sequence = 0;
  async function start() {
    service = await createReleaseService(config);
    await new Promise((resolve) =>
      service.server.listen(0, '127.0.0.1', resolve),
    );
    base = `http://127.0.0.1:${service.server.address().port}`;
  }
  await start();
  t.after(async () => {
    if (service) await service.close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  async function request(
    route,
    {
      token = config.bootstrapToken,
      value,
      method = value === undefined ? 'GET' : 'POST',
    } = {},
  ) {
    const response = await fetch(base + route, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        ...(value === undefined
          ? {}
          : {
              'Content-Type': 'application/json',
              'Idempotency-Key': 'pagination-' + ++sequence,
            }),
      },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    });
    return { status: response.status, value: await response.json() };
  }
  async function ok(route, options, status = 200) {
    const result = await request(route, options);
    if (result.status !== status)
      throw Error(JSON.stringify({ route, ...result }));
    return result.value;
  }
  const scope = (env = 'staging', app = 'app') =>
    `/v1/apps/${app}/environments/${env}`;
  await ok(
    '/v1/apps',
    { value: { appId: 'app', displayName: 'Pagination fixture' } },
    201,
  );
  await ok(
    scope() + '/modules',
    { value: { moduleId: 'a', displayName: 'Module A' } },
    201,
  );
  const source = path.join(directory, 'source');
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, 'entry.js'), 'export default 1;');
  const host = {
    platform: 'android',
    engineId: 'hermes-test',
    bundleFormat: 'metro-js',
    runtimeScope: 'build-inputs',
    runtimeId: 'android:sha256:' + 'a'.repeat(64),
    basePackageFingerprint: 'b'.repeat(64),
    sdkVersion: '1.0.0',
    sdkCapabilities: ['network'],
    osApi: 34,
  };
  function envelope(n) {
    const { sdkVersion, osApi, ...runtime } = host;
    const manifest = createArtifactManifest(source, {
      ...runtime,
      moduleId: 'a',
      moduleVersion: `1.0.${n}`,
      buildId: 'pagination-' + n,
      sdkVersionRange: '^1.0.0',
      routes: ['App'],
      entry: 'entry.js',
      dependencies: {},
    });
    return {
      manifest,
      signature: {
        algorithm: 'ecdsa-p256-sha256',
        keyId: 'test',
        value: sign(
          'sha256',
          Buffer.from(canonicalJson(manifest)),
          keys.privateKey,
        ).toString('base64'),
      },
    };
  }
  const seeds = [];
  async function insert(n) {
    const signed = envelope(n),
      opened = await ok(scope() + '/uploads', { value: signed }, 201);
    const file = signed.manifest.files[0],
      response = await fetch(
        base + scope() + `/uploads/${opened.uploadId}/file`,
        {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer ' + config.bootstrapToken,
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(file.size),
            'X-Artifact-Path': file.path,
          },
          body: await fs.readFile(path.join(source, file.path)),
        },
      );
    if (response.status !== 200) throw Error(await response.text());
    await response.arrayBuffer();
    await ok(
      scope() + `/uploads/${opened.uploadId}/complete`,
      { value: {} },
      201,
    );
    const spec = {
      schemaVersion: 1,
      buildSource: 'pagination-' + n,
      variants: {
        android: {
          runtimeId: host.runtimeId,
          host,
          artifacts: { a: signed.manifest.artifactId },
        },
      },
    };
    const released = await ok(scope() + '/releases', { value: spec }, 201);
    const seed = {
      uploadId: opened.uploadId,
      artifactId: signed.manifest.artifactId,
      releaseId: released.releaseId,
      createdAt: clock,
      envelope: signed,
      spec,
    };
    seeds.push(seed);
    return seed;
  }
  async function publish(seed) {
    await ok(scope() + `/artifacts/${seed.artifactId}/gate`, {
      method: 'PUT',
      value: {
        status: 'passed',
        kind: 'simulator',
        evidence: 'synthetic-pagination-http-only',
        buildId: seed.envelope.manifest.buildId,
      },
    });
    await ok(scope() + `/releases/${seed.releaseId}/publish`, { value: {} });
  }
  let generation = 0;
  async function history(seed) {
    return ok(scope() + '/channels/stable/promote', {
      value: {
        expectedGeneration: generation++,
        releaseId: seed.releaseId,
        rolloutBps: 10000,
      },
    });
  }
  for (let n = 0; n < count; n++) await insert(n);
  if (count) {
    await publish(seeds[0]);
    if (count > 1) await publish(seeds.at(-1));
    for (let n = 0; n < count; n++)
      await history(n === 0 ? seeds[0] : seeds.at(-1));
  }
  async function credential(role, env = 'staging', permissions) {
    return ok(
      scope(env) + '/credentials',
      {
        value: {
          label: 'pagination test',
          role,
          ttlMs: 3600000,
          ...(permissions ? { permissions } : {}),
        },
      },
      201,
    );
  }
  return {
    directory,
    config,
    scope,
    request,
    ok,
    insert,
    publish,
    history,
    credential,
    envelope,
    seeds,
    get base() {
      return base;
    },
    get clock() {
      return clock;
    },
    set clock(value) {
      clock = value;
    },
    async restart() {
      await service.close();
      service = null;
      await start();
    },
  };
}
