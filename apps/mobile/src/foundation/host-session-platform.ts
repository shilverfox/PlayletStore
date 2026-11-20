/** Internal default controller factory. Production imports platform-runtime. */
import { DebugSessionController } from '@foundation/debug/controller';

import {
  createLegacyNativeHostSession as createLegacyRuntimeSession,
  createNativeHostSession as createRuntimeSession,
  type NativeHostSessionOptions,
} from './host-session-platform-runtime.ts';
export type {
  NativeHostSession,
  NativeHostSessionOptions,
} from './host-session-platform-runtime.ts';
export function createNativeHostSession(options: NativeHostSessionOptions) {
  return createRuntimeSession({
    ...options,
    controllerFactory:
      options.controllerFactory ??
      ((value) => new DebugSessionController(value)),
  });
}

/** removed in P3c: tests of retired mechanisms retain the raw producer. */
export function createLegacyNativeHostSession(
  options: NativeHostSessionOptions,
) {
  return createLegacyRuntimeSession({
    ...options,
    controllerFactory:
      options.controllerFactory ??
      ((value) => new DebugSessionController(value)),
  });
}
