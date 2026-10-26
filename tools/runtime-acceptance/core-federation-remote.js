import { ModuleScope, ScopeError } from "@foundation/core";

const marker = {
  variant: __CORE_FEDERATION_VARIANT__,
  runId: __CORE_FEDERATION_RUN_ID__,
  realm: globalThis.__CORE_MF_REALM__,
  hermes: !!globalThis.HermesInternal,
};
globalThis.__CORE_MF_REMOTE_EVALUATIONS__ ??= [];
globalThis.__CORE_MF_REMOTE_EVALUATIONS__.push(marker);

export { ModuleScope, ScopeError, marker };
export function createScope(identity) {
  return new ModuleScope(identity);
}
export function isScope(scope) {
  return scope instanceof ModuleScope && scope.constructor === ModuleScope;
}
export function isError(error, code) {
  return (
    error instanceof ScopeError &&
    error.constructor === ScopeError &&
    error.code === code
  );
}
export async function disposedError() {
  const scope = new ModuleScope({
    moduleId: "remote-error",
    sessionId: __CORE_FEDERATION_RUN_ID__,
  });
  scope.dispose();
  return scope.run(() => "unreachable");
}
