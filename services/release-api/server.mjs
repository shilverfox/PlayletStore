import fs from 'node:fs/promises';
import path from 'node:path';
import { createReleaseService } from './service.mjs';

const configPath = path.resolve(process.env.RELEASE_CONFIG_FILE ?? '/config/release.json');
const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
const base = path.dirname(configPath);
async function readSecret(file) {
  const target = path.resolve(base, file); const stat = await fs.lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) throw Error('Secret files must be regular files readable only by their owner');
  return (await fs.readFile(target, 'utf8')).trim();
}
const artifactKeys = {};
for (const [app, keys] of Object.entries(config.artifactKeyFiles ?? {})) {
  artifactKeys[app] = {};
  for (const [keyId, file] of Object.entries(keys)) artifactKeys[app][keyId] = await fs.readFile(path.resolve(base, file), 'utf8');
}
// JSON config contains only a secret file path, never inline S3 access keys.
const s3 = config.s3 === undefined ? undefined : { ...config.s3 };
if (s3) {
  if (typeof s3.credentialFile !== 'string' || !s3.credentialFile) throw Error('S3 credentialFile required');
  s3.credentialFile = path.resolve(base, s3.credentialFile);
}
const service = await createReleaseService({
  dataDirectory: process.env.RELEASE_DATA_DIR ?? config.dataDirectory,
  bootstrapToken: await readSecret(config.bootstrapTokenFile),
  signingPrivateKey: await readSecret(config.signingPrivateKeyFile),
  signingKeyId: config.signingKeyId, artifactKeys, publicOrigin: config.publicOrigin,
  allowHttp: config.allowHttp === true,
  blobStore: config.blobStore ?? (s3 ? 's3' : 'local'), s3,
});
const port = Number(process.env.PORT ?? config.port ?? 9500);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
service.server.listen(port, process.env.BIND_HOST ?? config.bindHost ?? '127.0.0.1', () => process.stdout.write(`Foundation release API listening on port ${port}\n`));
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, async () => {
  if (stopping) return; stopping = true;
  try { await service.close(); process.exit(0); } catch { process.exit(1); }
});
