import type { HostProfile, HostSite } from './host-site';
import type { ReactNode } from 'react';

import { createContext, useContext, useMemo } from 'react';

const Context = createContext<{ profile: HostProfile; site?: HostSite }>({
  profile: 'business',
});
export function HostSiteProvider({
  children,
  profile,
  site = undefined,
}: {
  readonly children: ReactNode;
  readonly profile: HostProfile;
  readonly site?: HostSite;
}) {
  const value = useMemo(() => ({ profile, site }), [profile, site]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const useHostSite = () => useContext(Context);
