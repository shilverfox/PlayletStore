import type {
  AuthProvider,
  NetworkClient,
} from "@foundation/network";

/** Public native Session metadata. Credentials never enter this contract. */
export type NetworkSessionFence = Readonly<{
  installation: string;
  bootId: string;
  realmId: string;
  environment: string;
  generation: number;
  revision: number;
}>;
export type NetworkSessionIdentity = Readonly<{
  accountId: null | string;
  appId: string;
  environment: "development" | "staging" | "production";
  generation: number;
  installation: string;
}>;
/** Durable identity intentionally excludes boot, realm and revision. */
export function networkSessionIdentityKey(
  identity: NetworkSessionIdentity,
): string {
  return JSON.stringify([
    identity.installation,
    identity.appId,
    identity.environment,
    identity.accountId,
    identity.generation,
  ]);
}
export type FencedSessionNetworkProvider = {
  readonly capabilities: {
    durableIdentityRetirement: 1;
    nativeRequestFence: 1;
  };
  create(input: {
    auth: AuthProvider;
    captureFence(): NetworkSessionFence;
    fence: NetworkSessionFence;
    identity: NetworkSessionIdentity;
    signal: AbortSignal;
  }): Promise<{ client: NetworkClient; dispose(): Promise<void> }>;
  retireIdentity(
    identity: NetworkSessionIdentity,
    signal: AbortSignal,
  ): Promise<void>;
};
