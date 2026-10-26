import { createNativeBoot } from "@foundation/boot";
import { createHarmonyNativeSession } from "./NativeSessionHost.js";
import { productionHostConfiguration } from "./production-host-config.js";
let bootFlight,
  sessionFlight,
  readyFlight,
  session,
  sessionClosed = false;
const lifetime = new AbortController();
/** One Boot attachment per JS realm, after the native pre-RN Boot begin. */
export function attachHarmonyBoot(getNative) {
  bootFlight ??= (async () => {
    const native = getNative("FoundationBoot");
    const boot = createNativeBoot(
      Object.freeze({
        getState: native.getState.bind(native),
        markHostReady: native.markHostReady.bind(native),
        beginRelease: native.beginRelease.bind(native),
        markRelease: native.markRelease.bind(native),
      }),
    );
    const state = await boot.attach();
    if (state.recoveryRequired) throw Error("Native recovery required");
    const digest = await getNative("FoundationSecurity").sha256(
      "foundation-host-bootstrap-v1",
    );
    if (!/^[a-f0-9]{64}$/.test(digest))
      throw Error("Native digest contract invalid");
    await getNative("FoundationFiles").listChildren("staging");
    await getNative("FoundationNetwork").cancelScope({
      moduleId: "foundation-bootstrap",
      sessionId: state.bootId,
    });
    return { boot, state };
  })();
  return bootFlight;
}
/** Configuration is an embedded first-party import, never a downloaded module or link. */
export function startHarmonySession(getNative) {
  if (sessionClosed) return Promise.reject(Error("host-session-disposed"));
  sessionFlight ??= (async () => {
    const configuration =
      productionHostConfiguration?.session ?? productionHostConfiguration;
    if (!configuration)
      throw Error("host-session-trusted-configuration-required");
    const { state } = await attachHarmonyBoot(getNative);
    const created = await createHarmonyNativeSession({
      configuration,
      bootId: state.bootId,
      getNative,
      signal: lifetime.signal,
    });
    if (sessionClosed) {
      await created.dispose();
      throw Error("host-session-disposed");
    }
    session = created;
    return created;
  })();
  return sessionFlight;
}
export function harmonySession() {
  return session;
}
export async function disposeHarmonySession() {
  sessionClosed = true;
  lifetime.abort();
  await session?.dispose();
}
/** Host health cannot precede real five-domain Session recovery. */
export function markHarmonyHostReady(getNative) {
  readyFlight ??= (async () => {
    await startHarmonySession(getNative);
    const { boot } = await attachHarmonyBoot(getNative);
    return boot.markHostReady();
  })();
  return readyFlight;
}
