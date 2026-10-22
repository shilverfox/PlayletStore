import type { Server } from "node:http";
export function createConfigService(config: {
  dataDirectory: string;
  bootstrapToken: string;
  signingPrivateKey: string;
  signingKeyId: string;
  now?: () => number;
  maxTtlMs?: number;
  maxCredentialTtlMs?: number;
} & (
  | { existingServer?: never; publicOrigin?: string }
  | { existingServer: Server; publicOrigin: string }
)): { server: Server; close(): Promise<void> };
