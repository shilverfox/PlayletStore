import layout from "./metro-layout.json";
export { ReleaseModuleResourceSample as LocalModuleResourceSample } from "./ReleaseModuleResourceSample";
// This first-party registry belongs to the embedded base. Downloaded modules
// import its stable hashed ID; no entrypoint or diagnostic host is imported.
const registry = Object.create(null);
export function registerReleaseModule(id, version, Component) {
  if (
    !layout.modules.some((module) => module.moduleId === id) ||
    registry[id] ||
    typeof version !== "string" ||
    typeof Component !== "function"
  )
    throw Error("release-module-registration");
  registry[id] = Object.freeze({ id, version, Component });
}
export function releaseModule(id) {
  const module = registry[id];
  if (!module) throw Error("release-module-missing");
  return module;
}
