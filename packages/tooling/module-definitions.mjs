import {lstatSync, readdirSync, readFileSync, realpathSync, openSync, fstatSync, closeSync, constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateArtifactPath, validateModuleMetadata} from '../module-contracts/artifact-manifest.mjs';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const MODULE_DEFINITION = 'foundation-module.json';
const metadataKeys = ['moduleId','moduleVersion','sdkVersionRange','sdkCapabilities','routes','dependencies'];
export function plainPath(file, directory = false) {
  let current = path.parse(path.resolve(file)).root;
  for (const part of path.resolve(file).slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) throw Error('Module path must not contain a symlink');
  }
  const stat = lstatSync(file);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw Error('Module path has an invalid file type');
  return stat;
}
function boundedFile(file, limit) {
  const stat = plainPath(file);if (stat.size > limit) throw Error('Module definition too large');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {const actual = fstatSync(fd);if (actual.dev !== stat.dev || actual.ino !== stat.ino || !actual.isFile()) throw Error('Module file changed');
    const raw = readFileSync(fd);if (raw.length > limit || raw.length !== actual.size) throw Error('Module file changed');return raw;
  } finally {closeSync(fd);}
}
export function validateModuleDefinition(definition) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition) ||
      Object.keys(definition).length !== 10 || Object.keys(definition).some((k) => ![...metadataKeys,'schemaVersion','entry','platforms','runtimeIdentity'].includes(k))) throw Error('Invalid module definition fields');
  if (definition.schemaVersion !== 1 || !/^[a-z][a-z0-9_]{1,63}$/.test(definition.moduleId)) throw Error('Invalid Federation module identity');
  validateModuleMetadata(Object.fromEntries(metadataKeys.map((k) => [k, definition[k]])));
  validateArtifactPath(definition.entry);
  if (!/\.[jt]sx?$/.test(definition.entry)) throw Error('Module entry must be JS or TS');
  if (!Array.isArray(definition.platforms) || !definition.platforms.length || new Set(definition.platforms).size !== definition.platforms.length || definition.platforms.some((p) => !['android','ios'].includes(p))) throw Error('Unsupported module platform; Harmony requires its Metro adapter');
  if (typeof definition.runtimeIdentity !== 'string' || !definition.runtimeIdentity.startsWith(definition.moduleId + ':') || !/^[a-z][a-z0-9_]*:[A-Za-z0-9._-]{1,64}$/.test(definition.runtimeIdentity)) throw Error('Invalid module runtime identity');
  return definition;
}
export function readModuleDefinitions(root = projectRoot) {
  const modules = path.join(root, 'modules');plainPath(modules, true);
  const definitions = [], seen = new Set();
  for (const name of readdirSync(modules).sort()) {
    const directory = path.join(modules,name), stat = lstatSync(directory);
    if (stat.isSymbolicLink()) throw Error('Module root members must not be symlinks');
    if (stat.isFile()) continue; // Root README/editor metadata do not declare a module.
    if (!stat.isDirectory()) throw Error('Module root members must be plain directories');
    if (name.startsWith('.module-create-')) continue; // Only private, unpublished generator transactions.
    const file = path.join(directory,MODULE_DEFINITION);
    const definition = validateModuleDefinition(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(boundedFile(file,65536))));
    if (seen.has(definition.moduleId)) throw Error('Duplicate module identity');seen.add(definition.moduleId);
    plainPath(path.join(directory,definition.entry));
    if (!realpathSync(path.join(directory,definition.entry)).startsWith(realpathSync(directory) + path.sep)) throw Error('Module entry escapes its directory');
    definitions.push({...definition, directory, entryFile:path.join(directory,definition.entry), metadata:Object.fromEntries(metadataKeys.map((k) => [k,definition[k]]))});
  }
  return definitions;
}
export function selectModules(argv = process.argv.slice(2), root = projectRoot) {
  let moduleId, selectedPlatform;
  for (let i=0;i<argv.length;i+=2) {
    const [key,value] = argv.slice(i,i+2);
    if (!value || !['--module','--platform'].includes(key) || key==='--module' && moduleId || key==='--platform' && selectedPlatform) throw Error('Usage: [--module id] [--platform android|ios]');
    if (key==='--module') moduleId=value;else selectedPlatform=value;
  }
  if (selectedPlatform && !['android','ios'].includes(selectedPlatform)) throw Error('Unsupported build platform');
  const all=readModuleDefinitions(root), modules=moduleId ? all.filter((m) => m.moduleId===moduleId) : all;
  if (!modules.length) throw Error('No matching modules');
  const platforms=selectedPlatform ? [selectedPlatform] : ['android','ios'];
  if (selectedPlatform && modules.some((m) => !m.platforms.includes(selectedPlatform))) throw Error('Module does not support requested platform');
  return {modules, platforms};
}
