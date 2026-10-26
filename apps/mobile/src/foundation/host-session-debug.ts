/** Internal adapter: the production identity runtime never imports this module. */
import { DebugSessionController } from '@foundation/debug/controller';
import {
  createDurableHostSessionDebugProvider as createIdentityProvider,
  type DurableHostSessionDebugOptions,
  type NativeDebugIdentityBinding,
} from './host-session-identity.ts';
export * from './host-session-identity.ts';
export function createDurableHostSessionDebugProvider(
  binding: NativeDebugIdentityBinding,
  options: DurableHostSessionDebugOptions,
) {
  return createIdentityProvider(binding, {
    ...options,
    controllerFactory:
      options.controllerFactory ??
      ((value) => new DebugSessionController(value)),
  });
}
