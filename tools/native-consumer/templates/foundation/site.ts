import type { FoundationSiteV3 } from "./resource-host-v3";
/** Review this alongside the compiled native host/authentication/signing policy.
 * No fabricated service URL or business authentication provider is installed. */
export const foundationSite: FoundationSiteV3 = {
  environment: __ENVIRONMENT_JSON__,
  baseUrl: __BASE_URL_JSON__,
  authentication: "anonymous-only",
};
