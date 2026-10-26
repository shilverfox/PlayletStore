import type { ProductionHostConfiguration } from './host-configuration';

/** Consumer supplies approved endpoints, auth, and build-derived runtime IDs.
 * Missing configuration blocks business startup; there is no diagnostic fallback.
 */
export const productionHostConfiguration:
  | ProductionHostConfiguration
  | undefined = undefined;
