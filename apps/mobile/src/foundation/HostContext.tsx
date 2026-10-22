import type { ConnectivityObserver } from '../../../../packages/foundation-connectivity/src/index.ts';
import type { AppInfo } from '../../../../packages/foundation-environment/src/index.ts';
import type { LifecycleCoordinator } from '../../../../packages/foundation-lifecycle/src/index.ts';
import type { PermissionProvider } from '../../../../packages/foundation-permissions/src/index.ts';
import type { CompiledHostAcceptance } from './host-acceptance';
import type { HostConfiguration } from './host-configuration';
import type { NativeHostSession } from './host-session-platform';
import type { HostProfile } from './host-site';
import type { HostUpgrade } from './host-upgrade';

import { createContext, useContext } from 'react';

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
  session?: NativeHostSession;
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
