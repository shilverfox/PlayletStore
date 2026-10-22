/** HAP build-time assets only. No OTA ownership, activation or crash recovery. */
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

function relativeAssetPath(value) {
  if (typeof value !== 'string' || !value || /[\\:\x00]/.test(value) || path.posix.isAbsolute(value) ||
      value.split('/').some((part) => !part || part === '.' || part === '..')) throw Error('Unsafe asset relative path: ' + value);
  return value;
}
const within = (parent, child) => child === parent || child.startsWith(parent + path.sep);
// Locale-independent, deliberately conservative caseless key (also folds ß/SS,
// final sigma and ligatures). NFC catches decomposed/precomposed aliases.
const aliasKey = (value) => value.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
function plainDirectory(directory, allowMissing = false) {
  directory = path.resolve(directory);
  const parsed = path.parse(directory), parts = directory.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]); let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) { if (error.code === 'ENOENT' && allowMissing && i === parts.length - 1) return false; throw error; }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Asset directory/ancestor must be a plain directory: ' + current);
  }
  return true;
}
function readTree(directory, allowMissing = false) {
  const files = new Map(), directories = new Set();
  if (!plainDirectory(directory, allowMissing)) return {files, directories, exists:false};
  function walk(parent, prefix = '') {
    for (const name of fs.readdirSync(parent).sort()) {
      const relative = relativeAssetPath(prefix ? prefix + '/' + name : name), file = path.join(parent, name), stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) throw Error('Asset symlink rejected: ' + file);
      if (stat.isDirectory()) { directories.add(relative); walk(file, relative); }
      else if (stat.isFile()) {
        const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        try {
          const actual = fs.fstatSync(fd);
          if (!actual.isFile() || actual.dev !== stat.dev || actual.ino !== stat.ino) throw Error('Asset changed during capture: ' + file);
          const bytes = fs.readFileSync(fd);
          if (bytes.length !== actual.size) throw Error('Asset size changed during capture: ' + file);
          files.set(relative, {bytes, sha256:createHash('sha256').update(bytes).digest('hex')});
        } finally { fs.closeSync(fd); }
      } else throw Error('Asset must be an ordinary file/directory: ' + file);
    }
  }
  walk(directory); return {files, directories, exists:true};
}
function checkPaths(files, directories) {
  const keys = new Map();
  for (const [name, type] of [...[...directories].map((p) => [p, 'directory']), ...[...files.keys()].map((p) => [p, 'file'])]) {
    const key = aliasKey(name), previous = keys.get(key);
    if (previous && (previous.name !== name || previous.type !== type)) throw Error('Asset path alias/type conflict: ' + previous.name + ' <> ' + name);
    keys.set(key, {name, type});
    const components = name.split('/'); components.pop();
    while (components.length) {
      const ancestor = components.join('/');
      if (files.has(ancestor)) throw Error('Asset file/directory prefix conflict: ' + ancestor + ' <> ' + name);
      components.pop();
    }
  }
}

function mergeModuleAssets({stages, destination, temporaryRoot, resourceRoot}) {
  destination = path.resolve(destination); temporaryRoot = path.resolve(temporaryRoot); resourceRoot = path.resolve(resourceRoot);
  if (!within(resourceRoot, destination) || destination === resourceRoot || within(resourceRoot, temporaryRoot) || within(temporaryRoot, resourceRoot)) throw Error('Asset transaction must be outside the rawfile resource tree');
  plainDirectory(temporaryRoot); plainDirectory(path.dirname(destination));
  if (fs.statSync(temporaryRoot).dev !== fs.statSync(path.dirname(destination)).dev) throw Error('Asset transaction must be on the same filesystem');
  if (!Array.isArray(stages) || !stages.length) throw Error('Asset stages required');
  const incoming = new Map(), incomingDirectories = new Set(), owners = new Set();
  for (const stage of stages) {
    if (!stage || !/^[a-zA-Z0-9_-]+$/.test(stage.owner) || owners.has(stage.owner)) throw Error('Unique asset stage owner required');
    owners.add(stage.owner); const directory = path.resolve(stage.directory);
    if (within(resourceRoot, directory) || within(directory, resourceRoot)) throw Error('Asset staging must be outside the rawfile resource tree');
    const tree = readTree(directory);
    for (const relative of tree.directories) incomingDirectories.add(relative);
    for (const [relative, file] of tree.files) {
      const previous = incoming.get(relative);
      if (previous && (previous.sha256 !== file.sha256 || !previous.bytes.equals(file.bytes))) throw Error('Asset content conflict: ' + relative + ' (' + previous.owners.join(',') + ':' + previous.sha256 + ' <> ' + stage.owner + ':' + file.sha256 + ')');
      if (previous) previous.owners.push(stage.owner); else incoming.set(relative, {...file, owners:[stage.owner]});
    }
  }
  checkPaths(incoming, incomingDirectories);
  const original = readTree(destination, true), files = new Map(original.files), directories = new Set([...original.directories, ...incomingDirectories]);
  for (const [relative, file] of incoming) files.set(relative, file);
  checkPaths(files, directories);
  const transaction = fs.mkdtempSync(path.join(temporaryRoot, 'asset-commit-')), candidate = path.join(transaction, 'candidate'), backup = path.join(transaction, 'backup');
  let movedOriginal = false, keepBackup = false;
  try {
    fs.mkdirSync(candidate, {mode:0o700});
    for (const relative of [...directories].sort()) fs.mkdirSync(path.join(candidate, relative), {recursive:true});
    for (const [relative, file] of files) {
      const output = path.join(candidate, relative); fs.mkdirSync(path.dirname(output), {recursive:true});
      fs.writeFileSync(output, file.bytes, {flag:'wx', mode:0o644});
    }
    plainDirectory(path.dirname(destination));
    if (original.exists) { plainDirectory(destination); fs.renameSync(destination, backup); movedOriginal = true; }
    try { fs.renameSync(candidate, destination); }
    catch (commitError) {
      if (movedOriginal) {
        try { fs.renameSync(backup, destination); movedOriginal = false; }
        catch (rollbackError) {
          keepBackup = true;
          const error = new Error('Asset commit and rollback failed; original bytes retained at ' + backup, {cause:commitError});
          error.backupPath = backup; error.rollbackError = rollbackError; throw error;
        }
      }
      throw commitError;
    }
    return {scope:'hap-build-time-module-assets', deviceRun:false,
      assets:[...incoming].map(([relative, file]) => ({relative, bytes:file.bytes.length, sha256:file.sha256, owners:file.owners})),
      preservedExistingFiles:[...original.files.keys()].filter((relative) => !incoming.has(relative)).length};
  } finally {
    // A failed rollback may leave backup as the only copy of the old assets.
    // Never remove it; the reported transaction directory needs manual recovery.
    if (!keepBackup) fs.rmSync(transaction, {recursive:true, force:true});
  }
}
module.exports = {mergeModuleAssets, relativeAssetPath, plainDirectory};
