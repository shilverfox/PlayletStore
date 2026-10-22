/** Compiled Host allowlist, independent of build descriptors or signed combo authorization. */
export type HostModuleDeclaration = Readonly<{
  runtimeIdentity: string;
  expose: "./App";
  entryRoute: "App";
  usages: readonly ["release"];
}>;
export type HostModuleDeclarations = Readonly<{
  schemaVersion: 1;
  modules: Readonly<Record<string, HostModuleDeclaration>>;
}>;
export type ReleaseHostSelection = Readonly<{
  moduleIds: readonly string[];
  identities: Readonly<Record<string, string>>;
}>;
const MAX_MODULES = 128;
function fail(): never {
  throw Error("host-module-declaration-rejected");
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail();
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  if (
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    fail();
}
function moduleId(value: string) {
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(value)) fail();
}
export function validateHostModuleDeclarations(
  value: unknown,
): HostModuleDeclarations {
  const root = record(value);
  exact(root, ["schemaVersion", "modules"]);
  if (root.schemaVersion !== 1) fail();
  const raw = record(root.modules),
    ids = Object.keys(raw).sort();
  if (ids.length > MAX_MODULES) fail();
  const modules: Record<string, HostModuleDeclaration> = Object.create(null);
  for (const id of ids) {
    moduleId(id);
    const declaration = record(raw[id]);
    exact(declaration, ["runtimeIdentity", "expose", "entryRoute", "usages"]);
    if (
      typeof declaration.runtimeIdentity !== "string" ||
      !declaration.runtimeIdentity.startsWith(id + ":") ||
      !/^[a-z][a-z0-9_]*:[A-Za-z0-9._-]{1,64}$/.test(
        declaration.runtimeIdentity,
      ) ||
      declaration.expose !== "./App" ||
      declaration.entryRoute !== "App" ||
      !Array.isArray(declaration.usages) ||
      declaration.usages.length !== 1 ||
      declaration.usages[0] !== "release"
    )
      fail();
    modules[id] = Object.freeze({
      runtimeIdentity: declaration.runtimeIdentity,
      expose: "./App",
      entryRoute: "App",
      usages: Object.freeze(["release"] as const),
    });
  }
  return Object.freeze({ schemaVersion: 1, modules: Object.freeze(modules) });
}
/** Selection is explicit compiled configuration, never every discovered descriptor. */
export function selectReleaseHostModules(
  declarations: HostModuleDeclarations,
  expectedIdentities: unknown,
): ReleaseHostSelection {
  const approved = validateHostModuleDeclarations(declarations),
    raw = record(expectedIdentities),
    ids = Object.keys(raw).sort();
  if (!ids.length || ids.length > MAX_MODULES) fail();
  const identities: Record<string, string> = Object.create(null);
  for (const id of ids) {
    moduleId(id);
    if (
      !Object.hasOwn(approved.modules, id) ||
      raw[id] !== approved.modules[id]!.runtimeIdentity
    )
      fail();
    identities[id] = approved.modules[id]!.runtimeIdentity;
  }
  return Object.freeze({
    moduleIds: Object.freeze(ids),
    identities: Object.freeze(identities),
  });
}
/** Runs in addition to cryptographic manifest/combo verification, before local binding. */
export function assertReleaseHostArtifact(
  declarations: HostModuleDeclarations,
  selection: ReleaseHostSelection,
  manifest: unknown,
): HostModuleDeclaration {
  const approved = validateHostModuleDeclarations(declarations),
    selected = selectReleaseHostModules(approved, selection.identities),
    artifact = record(manifest);
  const id = artifact.moduleId;
  if (
    typeof id !== "string" ||
    !selected.moduleIds.includes(id) ||
    !Object.hasOwn(approved.modules, id) ||
    !Array.isArray(artifact.routes) ||
    !artifact.routes.includes(approved.modules[id]!.entryRoute)
  )
    fail();
  return approved.modules[id]!;
}
export function assertReleaseHostModuleSet(
  selection: ReleaseHostSelection,
  ids: unknown,
): void {
  if (
    !Array.isArray(ids) ||
    Array.from(ids).some((id) => typeof id !== "string") ||
    ids.length !== selection.moduleIds.length ||
    new Set(ids).size !== ids.length ||
    [...ids].sort().some((id, index) => id !== selection.moduleIds[index])
  )
    fail();
}
