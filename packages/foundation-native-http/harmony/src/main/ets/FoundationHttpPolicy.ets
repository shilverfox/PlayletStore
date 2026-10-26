export interface FoundationHttpBuildPolicy { production: boolean; debug: boolean; internal: boolean; }
/** Native initialization only. No RN method accepts build policy. */
export function allowUploadLoopback(policy: FoundationHttpBuildPolicy): boolean {
  return policy.production === false && policy.debug === true && policy.internal === true;
}
/** Presence, including false/undefined, must never downgrade a fenced request to v1. */
export function hasFencedMarkers(input: Object): boolean {
  const keys = Object.keys(input);
  return ['nativeSession','identity','fence','authentication'].some((key: string) => keys.includes(key));
}
