import type { CompiledHostAcceptance } from './host-acceptance';
import type { HostConfiguration } from './host-configuration';
import type { PortableHostSession } from './host-session-port';
import type { HostProfile } from './host-site';
import type { HostUpgrade } from './host-upgrade';
import type { PortableReleaseIOFactory } from './release-native-io-v3';
import type { ConnectivityObserver } from '@foundation/connectivity';
import type { AppInfo } from '@foundation/environment';
import type { LifecycleCoordinator } from '@foundation/lifecycle';
import type { PermissionProvider } from '@foundation/permissions';

import { createContext, useContext } from 'react';

/** Business consumers receive only identity and revocable portable resources. */
export type HostResourceAccess = ReturnType<PortableHostSession['resources']>;
export type HostServices = Readonly<{
  appInfo: AppInfo;
  configuration?: HostConfiguration;
  configurationError?: string;
  connectivity: ConnectivityObserver;
  installationId: string;
  lifecycle: LifecycleCoordinator;
  moduleAcceptance?: CompiledHostAcceptance;
  permissions: PermissionProvider;
  profile: HostProfile;
  releaseIO?: PortableReleaseIOFactory;
  session?: PortableHostSession;
  sessionIdentityKey?: string;
  sessionRequired: boolean;
  upgrade?: HostUpgrade;
  upgradeError?: string;
  upgradeRequired: boolean;
}>;
export const HostContext = createContext<HostServices | undefined>(undefined);
export function useHostServices(): HostServices {
  const host = useContext(HostContext);
  if (!host) throw new Error('Host bootstrap not ready');
  return host;
}
