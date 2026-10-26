/** Trusted native build configuration, never an RN method argument. */
export interface FilesBuildPolicy { production: boolean; debug: boolean; internal: boolean; }
export function allowDebugCleanup(policy: FilesBuildPolicy): boolean {
  return policy.production === false && policy.debug === true && policy.internal === true;
}
