import { canonical, record } from "../../foundation-config/src/schema.ts";
import { catalog, checkCancellation, UpgradeError } from "./schema.ts";
import type { Catalog } from "./schema.ts";
import type { OpenAppStore } from "./index.ts";
export type NativeAppStoreBinding = Readonly<{
  openAppStore(
    request: Readonly<{
      protocolVersion: 1;
      appId: string;
      binaryAppId: string;
      environment: string;
      platform: string;
      channel: string;
      targetId: string;
      uri: string;
    }>,
  ): Promise<unknown>;
}>;
/** Missing bridge stays unsupported. Host registers native compiled allowlist separately; this is not a Linking fallback. */
export function createNativeAppStoreOpener(
  binding: NativeAppStoreBinding | undefined,
  compiled: Catalog,
): OpenAppStore | undefined {
  if (!binding || typeof binding.openAppStore !== "function") return undefined;
  const fixed = catalog(compiled),
    open = binding.openAppStore.bind(binding);
  return async ({ target, signal }) => {
    checkCancellation(signal, "upgrade-opening-cancelled");
    const allowed = fixed.targets.find((t) => t.id === target.id);
    if (!allowed || canonical(allowed) !== canonical(target))
      throw new UpgradeError("upgrade-target-scope-mismatch");
    let raw: unknown;
    try {
      raw = await open({
        protocolVersion: 1,
        appId: target.appId,
        binaryAppId: target.binaryAppId,
        environment: target.environment,
        platform: target.platform,
        channel: target.channel,
        targetId: target.id,
        uri: target.uri,
      });
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? error.code
          : null;
      throw new UpgradeError(
        code === "E_UNSUPPORTED"
          ? "upgrade-native-unsupported"
          : "upgrade-opening-failed",
      );
    }
    checkCancellation(signal, "upgrade-opening-cancelled");
    try {
      const result = record(raw, [
        "schemaVersion",
        "opened",
        "platform",
        "channel",
        "targetId",
      ]);
      if (
        result.schemaVersion !== 1 ||
        result.opened !== true ||
        result.platform !== target.platform ||
        result.channel !== target.channel ||
        result.targetId !== target.id
      )
        throw Error();
      return Object.freeze({ opened: true });
    } catch {
      throw new UpgradeError("upgrade-opening-failed");
    }
  };
}
