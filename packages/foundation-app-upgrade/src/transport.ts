import { scope } from "../../foundation-config/src/schema.ts";
import type { Scope } from "../../foundation-config/src/schema.ts";
import { checkCancellation, UpgradeError } from "./schema.ts";
export type UpgradeHttp = (
  request: Readonly<{
    uri: string;
    headers: Readonly<Record<string, string>>;
    signal: AbortSignal;
  }>,
) => Promise<Readonly<{ status: number; body: unknown }>>;
export function createUpgradeTransport(options: {
  endpoint: string;
  credentialProvider: (scope: Scope, signal: AbortSignal) => Promise<string>;
  request: UpgradeHttp;
  allowLoopbackHttp?: boolean;
}) {
  const endpoint = new URL(options.endpoint);
  if (
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.pathname !== "/" ||
    (endpoint.protocol !== "https:" &&
      !(
        options.allowLoopbackHttp === true &&
        endpoint.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)
      ))
  )
    throw new UpgradeError("upgrade-untrusted-endpoint");
  const base = endpoint.origin;
  return async (input: {
    scope: Scope;
    signal: AbortSignal;
  }): Promise<unknown> => {
    const fixed = scope(input.scope);
    checkCancellation(input.signal, "upgrade-fetch-cancelled");
    let token: string;
    try {
      token = await options.credentialProvider(fixed, input.signal);
    } catch {
      throw new UpgradeError("upgrade-credential-unavailable");
    }
    checkCancellation(input.signal, "upgrade-fetch-cancelled");
    if (!/^[A-Za-z0-9._~-]{32,256}$/.test(token))
      throw new UpgradeError("upgrade-credential-unavailable");
    const uri = `${base}/v1/apps/${encodeURIComponent(fixed.appId)}/environments/${fixed.environment}/channels/${encodeURIComponent(fixed.channel)}/upgrades/current?platform=${fixed.platform}&runtimeId=${encodeURIComponent(fixed.runtimeId)}`;
    let response: Awaited<ReturnType<UpgradeHttp>>;
    try {
      response = await options.request({
        uri,
        headers: { Authorization: `Bearer ${token}` },
        signal: input.signal,
      });
    } catch {
      throw new UpgradeError("upgrade-fetch-unavailable");
    }
    checkCancellation(input.signal, "upgrade-fetch-cancelled");
    if (response.status !== 200)
      throw new UpgradeError("upgrade-fetch-rejected");
    return response.body;
  };
}
