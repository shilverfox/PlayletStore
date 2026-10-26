import { NativeEventEmitter, TurboModuleRegistry } from "react-native";
import { LifecycleCoordinator } from "@foundation/lifecycle";
import { PermissionProvider } from "@foundation/permissions";
import { createAppInfoProvider } from "@foundation/app-info";
import { startHarmonySession, harmonySession } from "./BootHost";
/** runtimeId/capabilities come from the compiled host, never module input. */
export function createHarmonyHostServices(trusted, observe) {
  const getNative = (name) => TurboModuleRegistry.getEnforcing(name);
  const native = getNative("FoundationLifecycle");
  const lifecycle = new LifecycleCoordinator(
    native,
    new NativeEventEmitter(native),
  );
  const unsubscribe = lifecycle.subscribe(observe);
  const appInfo = createAppInfoProvider(
    getNative("FoundationAppInfo"),
    trusted,
  );
  const permissions = new PermissionProvider(
    getNative("FoundationPermissions"),
  );
  return {
    lifecycle,
    appInfo,
    permissions,
    get session() {
      return harmonySession();
    },
    startSession: () => startHarmonySession(getNative),
    start: () => lifecycle.start(),
    dispose: () => {
      permissions.dispose();
      unsubscribe();
      lifecycle.dispose();
    },
  };
}
