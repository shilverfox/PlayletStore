/** Trusted native package initialization only; never a JS bridge input. */
export interface FoundationImageBuildPolicy { production: boolean; debug: boolean; internal: boolean; }
export function allowImageLoopback(policy: FoundationImageBuildPolicy): boolean {
  return policy.production === false && policy.debug === true && policy.internal === true;
}
