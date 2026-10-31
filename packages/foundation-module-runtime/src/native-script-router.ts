/** One Re.Pack AsyncSeriesBailHook dispatcher for every managed namespace. */
export type NativeScriptManager = {
  hooks: {
    load(
      hook: (input: {
        script: { locator: { url: string } };
        loadScript(): Promise<unknown>;
      }) => Promise<boolean>,
    ): void;
  };
};
export type NativeScriptRegistration = Readonly<{
  owner: object;
  run(): boolean;
}>;
export type NativeScriptRegistry = Readonly<{
  protocolVersion: 1;
  set(url: string, registration: NativeScriptRegistration): void;
  releaseOwner(owner: object): void;
}>;
const key = Symbol.for("@foundation/native-script-router/v1");
function managed(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "file:" &&
      /\/foundation\/installed\/(debug|release)\//.test(
        decodeURIComponent(parsed.pathname).toLowerCase(),
      )
    );
  } catch {
    return false;
  }
}
/** Registration supplies a real native evaluator. This does not grant authority;
 * that evaluator must recheck Current, signed bytes and its actual lifetime. */
export function getNativeScriptRegistry(
  manager: NativeScriptManager,
): NativeScriptRegistry {
  const existing = Object.getOwnPropertyDescriptor(manager, key)?.value as
    | NativeScriptRegistry
    | undefined;
  if (existing !== undefined) {
    if (
      existing.protocolVersion !== 1 ||
      typeof existing.set !== "function" ||
      typeof existing.releaseOwner !== "function"
    )
      throw Error("E_NATIVE_SCRIPT_ROUTER_VERSION");
    return existing;
  }
  if (!Object.isExtensible(manager))
    throw Error("E_NATIVE_SCRIPT_ROUTER_MANAGER");
  const entries = new Map<string, NativeScriptRegistration>();
  const registry: NativeScriptRegistry = Object.freeze({
    protocolVersion: 1,
    set(url: string, entry: NativeScriptRegistration) {
      if (
        !managed(url) ||
        !entry ||
        typeof entry.owner !== "object" ||
        entry.owner === null ||
        typeof entry.run !== "function"
      )
        throw Error("E_NATIVE_SCRIPT_REGISTRATION");
      const previous = entries.get(url);
      if (previous && previous.owner !== entry.owner)
        throw Error("E_NATIVE_SCRIPT_OWNER");
      entries.set(url, Object.freeze({ ...entry }));
    },
    releaseOwner(owner: object) {
      for (const [url, entry] of entries)
        if (entry.owner === owner) entries.delete(url);
    },
  });
  manager.hooks.load(async ({ script, loadScript }) => {
    const entry = entries.get(script.locator.url);
    if (entry) {
      if (entry.run() !== true) throw Error("E_NATIVE_SCRIPT_REJECTED");
      return true;
    }
    if (managed(script.locator.url))
      throw Error("E_NATIVE_SCRIPT_UNREGISTERED");
    await loadScript();
    return true;
  });
  Object.defineProperty(manager, key, { value: registry });
  return registry;
}
