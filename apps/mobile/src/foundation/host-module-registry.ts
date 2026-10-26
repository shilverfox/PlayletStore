import {
  assertReleaseHostArtifact,
  assertReleaseHostModuleSet,
  type ReleaseHostSelection,
  selectReleaseHostModules,
  validateHostModuleDeclarations,
} from "@foundation/module-runtime/host-declarations";
import declarations from '../../host-modules.json';

const compiled = validateHostModuleDeclarations(declarations);
export const compiledHostModuleIds = Object.freeze(
  Object.keys(compiled.modules),
);
export function assertCompiledReleaseArtifact(
  selection: ReleaseHostSelection,
  manifest: unknown,
) {
  return assertReleaseHostArtifact(compiled, selection, manifest);
}
export function assertCompiledReleaseModuleSet(
  selection: ReleaseHostSelection,
  ids: unknown,
) {
  assertReleaseHostModuleSet(selection, ids);
}
export function selectCompiledReleaseModules(expectedIdentities: unknown) {
  return selectReleaseHostModules(compiled, expectedIdentities);
}
