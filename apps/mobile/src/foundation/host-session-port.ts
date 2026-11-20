import type { HostControlNetwork } from './host-control-network';
import type { HostDebugPort } from './host-debug-port';
import type { HostImagePort } from './host-image-port';
import type { PortableReleaseIOFactory } from './release-native-io-v3';
import type { NativeDownloadResult } from '@foundation/native-network';
import type { NetworkRequest, NetworkResponse } from '@foundation/network';
import type {
  HostResources,
  HostTransferInput,
  LiteIdentity,
} from '@foundation/session/lite';
import type { QueryClient } from '@tanstack/react-query';
export type PortableHostResources = {
  readonly debug?: HostDebugPort;
  readonly image?: HostImagePort;
} & HostResources<
  NetworkRequest,
  NetworkResponse<unknown>,
  HostTransferInput,
  NativeDownloadResult,
  QueryClient
>;
export type PortableHostSession = {
  readonly controlNetwork?: HostControlNetwork;
  dispose(): Promise<unknown>;
  logout(): Promise<unknown>;
  refresh(): Promise<unknown>;
  readonly releaseIO?: PortableReleaseIOFactory;
  resources(): PortableHostResources;
  snapshot(): PortableHostSnapshot;
  subscribe(listener: () => void): () => void;
};
export type PortableHostSnapshot = Readonly<{
  accountId: null | string;
  environment: LiteIdentity['environment'] | null;
  expiresAt: null | number;
  generation: null | number;
  identityKey: string;
  installation: null | string;
  status: string;
}>;
