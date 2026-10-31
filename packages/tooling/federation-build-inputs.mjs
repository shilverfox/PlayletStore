// Compatibility inputs for the existing module-acceptance host. This collector
// resolves published entries without loading Re.Pack or issuing a native ABI ID.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';

const name = '@foundation/federation-build';
const entries = Object.freeze({
  '.': 'index.mjs',
  './shared': 'shared.mjs',
  './config': 'config.mjs',
  './runtime-plugin': 'runtime-plugin.cjs',
  './package.json': 'package.json',
});
// Older archived SDKs predate this build-only entry. Keep their exact input
// envelope while binding the additional published bytes when it is installed.
const optionalEntries = Object.freeze({
  './runtime-identity': 'runtime-identity.mjs',
});

function bytes(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink())
    throw Error('Federation input must be a regular file: ' + file);
  if (stat.size > 32 * 1024 * 1024) throw Error('Federation input exceeds size limit');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size)
      throw Error('Federation input changed while opening');
    const raw = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (raw.length !== opened.size || opened.size !== after.size || opened.mtimeMs !== after.mtimeMs || opened.ctimeMs !== after.ctimeMs)
      throw Error('Federation input changed while reading');
    return raw;
  } finally { fs.closeSync(fd); }
}
function record(file, relative) {
  const raw = bytes(file);
  return {path: relative, size: raw.length, sha256: createHash('sha256').update(raw).digest('hex')};
}

/** Workspace links are allowed only at the package boundary; published files
 * must resolve inside that one physical package and cannot alias other files. */
export function resolveFederationBuildPackage(app) {
  const require = createRequire(path.join(path.resolve(app), 'package.json'));
  const metadata = fs.realpathSync(require.resolve(name + '/package.json'));
  const directory = path.dirname(metadata);
  const manifest = JSON.parse(bytes(metadata));
  if (manifest.name !== name || typeof manifest.version !== 'string' || !Array.isArray(manifest.files))
    throw Error('Invalid installed Federation build package');
  const publicEntries = Object.freeze({...entries,...Object.fromEntries(Object.entries(optionalEntries).filter(([entry])=>Object.hasOwn(manifest.exports ?? {},entry)))});
  for (const [entry, expected] of Object.entries(publicEntries)) {
    const published = manifest.exports?.[entry];
    const targets = typeof published === 'string' ? [published]
      : published && typeof published === 'object' ? Object.entries(published).filter(([condition]) => condition !== 'types').map(([,target]) => target) : [];
    if (!targets.length || targets.some(target => target !== './' + expected))
      throw Error('Unsupported Federation public runtime export: ' + entry);
    const specifier = entry === '.' ? name : name + entry.slice(1);
    const wanted = path.join(directory, expected);
    bytes(wanted);
    const resolved = require.resolve(specifier);
    if (resolved !== wanted || fs.realpathSync(resolved) !== wanted)
      throw Error('Federation public entry does not match its installed package: ' + specifier);
    if (entry !== './package.json' && !manifest.files.includes(expected))
      throw Error('Federation runtime file absent from publication list: ' + expected);
  }
  for (const file of manifest.files) {
    if (typeof file !== 'string' || file.includes('\\') || file.split('/').some(part => !part || part === '.' || part === '..'))
      throw Error('Invalid Federation publication path');
    if (/\.(?:[cm]?js|json)$/.test(file) && !Object.values(publicEntries).includes(file))
      throw Error('Unregistered Federation runtime input: ' + file);
  }
  if (new Set(manifest.files).size !== manifest.files.length)
    throw Error('Duplicate Federation publication path');
  return {directory, manifest, publicEntries};
}

/** Records use package coordinates rather than physical workspace paths, so a
 * relocation cannot silently replace bytes or introduce machine-local IDs. */
export function captureFederationBuildInputs(root) {
  root = path.resolve(root);
  const {directory, manifest, publicEntries} = resolveFederationBuildPackage(path.join(root, 'apps/mobile'));
  const files = [...new Set(Object.values(publicEntries))].sort().map(file =>
    record(path.join(directory, file), 'node_modules/' + name + '/' + file));
  const locks = ['package-lock.json', 'apps/mobile/yarn.lock'].map(file => record(path.join(root, file), file));
  const optional = 'apps/mobile/package-lock.json';
  try { fs.lstatSync(path.join(root, optional)); locks.push(record(path.join(root, optional), optional)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return {name, version: manifest.version, publicEntries, files, locks};
}
