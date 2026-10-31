import type { ProductionHostConfiguration } from './host-configuration';

/** Consumer supplies approved endpoints/auth and may pin the installed runtime ID.
 * Missing configuration blocks business startup; there is no diagnostic fallback.
 */
export const productionHostConfiguration:
  | ProductionHostConfiguration
  | undefined = undefined;
