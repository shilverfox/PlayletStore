__SECURITY_ETS_IMPORT____LIFECYCLE_ETS_IMPORT__import { FoundationConnectivityPackage } from '@foundation/connectivity';
import type { RNPackageContext, RNOHPackage } from '@rnoh/react-native-openharmony';
export function getRNOHPackages(ctx: RNPackageContext): RNOHPackage[] {
  return [new FoundationConnectivityPackage(ctx)__LIFECYCLE_ETS_PACKAGE____SECURITY_ETS_PACKAGES__];
}
