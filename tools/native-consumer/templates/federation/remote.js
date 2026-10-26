import { ModuleScope, ScopeError } from "@foundation/core";
import declaration from "./modules.json";

export { ModuleScope, ScopeError };
export const foundationModuleIdentity = declaration.remote.identity;
export function createScope(identity) {
  return new ModuleScope(identity);
}
