import fs from 'node:fs';
import path from 'node:path';
/** Kept Node-only so rejection cases can be tested without building the SDK. */
export function assertProductionInputs({mode, env = process.env, argv = process.argv, internalSource, faultSource, buildFields = {}}) {
  if (mode !== 'release') throw Error('Production requires buildMode=release');
  for (const [key, value] of Object.entries(buildFields)) if (/^(?:DEBUG|FOUNDATION_INTERNAL_HOST|FOUNDATION_INTERNAL_DEBUG|FOUNDATION_PRE_JS_BOOT_FAULT)$/.test(key) && ![false, 0, 'false', '0'].includes(value)) throw Error('Production refuses build field ' + key);
  for (const key of ['FOUNDATION_INTERNAL_DEBUG', 'FOUNDATION_INTERNAL_HOST', 'FOUNDATION_PRE_JS_BOOT_FAULT']) {
    if (env[key] && env[key] !== '0' && env[key] !== 'false') throw Error('Production refuses ' + key);
  }
  if (argv.some(value => /(?:internal|pre.?js.?boot.?fault|debug)\s*[=:]\s*(?:1|true)/i.test(value))) throw Error('Production refuses internal/debug override');
  if (!/FOUNDATION_INTERNAL_HOST:\s*boolean\s*=\s*false\s*;/.test(internalSource) || /FOUNDATION_INTERNAL_HOST:\s*boolean\s*=\s*true/.test(internalSource)) throw Error('Production requires immutable internal=false source');
  if (!/FOUNDATION_PRE_JS_BOOT_FAULT:\s*boolean\s*=\s*false\s*;/.test(faultSource)) throw Error('Production refuses injected boot faults');
}
export function productionDependencies(projectDir) {
  const deps = JSON.parse(fs.readFileSync(path.join(projectDir, 'production/dependencies.json'), 'utf8'));
  if (Object.keys(deps).some(name => /zxing|debug/i.test(name))) throw Error('Forbidden production dependency');
  return deps;
}
export function readManifest(projectDir, production) {
  return JSON.parse(fs.readFileSync(path.join(projectDir, 'entry/src', production ? 'production' : 'internal', 'module.json5'), 'utf8'));
}
function productionBuildFields(context) {
  const profile = context.getBuildProfileOpt?.() ?? {};
  const target = profile.targets?.find(value => value.name === 'production');
  const product = profile.app?.products?.find(value => value.name === 'production');
  return {...profile.buildOption?.arkOptions?.buildProfileFields, ...product?.buildOption?.arkOptions?.buildProfileFields, ...target?.config?.buildOption?.arkOptions?.buildProfileFields};
}
export function applyProductionProject(context, projectDir) {
  if (context.getCurrentProduct().getProductName() !== 'production') return;
  assertProductionInputs({mode:context.getBuildMode(), buildFields:productionBuildFields(context), internalSource:fs.readFileSync(path.join(projectDir,'entry/src/main/ets/foundation/InternalBuild.ets'),'utf8'), faultSource:fs.readFileSync(path.join(projectDir,'entry/src/main/ets/foundation/BootTestFlags.ets'),'utf8')});
  context.setDependenciesOpt(productionDependencies(projectDir));
  context.setDevDependenciesOpt({});
}
export function applyModuleBoundary(context, projectDir, production) {
  if (production) {
    assertProductionInputs({mode:context.getBuildMode(), buildFields:productionBuildFields(context), internalSource:fs.readFileSync(path.join(projectDir,'entry/src/main/ets/foundation/InternalBuild.ets'),'utf8'), faultSource:fs.readFileSync(path.join(projectDir,'entry/src/main/ets/foundation/BootTestFlags.ets'),'utf8')});
    // Private compiled-health NAPI types belong to the entry module. Keep the
    // allowlist explicit; scanner/debug or arbitrary entry dependencies stay out.
    context.setDependenciesOpt({'libfoundation_release_health.so':'file:./src/main/cpp/types/libfoundation_release_health'});
    context.setDevDependenciesOpt({});
  }
  context.setModuleJsonOpt(readManifest(projectDir, production));
}
