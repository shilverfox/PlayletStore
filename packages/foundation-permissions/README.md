# Camera permissions SDK

The existing camera / QR scan facade as a versioned ESM package with declarations. Only `permission: "camera"`, `scene: "qr-scan"`, protocol version `1` are implemented. This is not a catalogue of notification, location, photo or microphone permissions. A `limited` member in the shared status type does not implement photo access.

<!-- foundation-current-packages:start -->

```sh
npm install --save-exact @foundation/permissions@0.1.0-next.0 @foundation/native-permissions@0.1.0-next.0
```

The native peer is optional for pure JS tests and adapter consumers. A real application must link the matching native bridge and follow its Android / iOS / Harmony initialization guide. Installing the JS package alone does not register a bridge or grant camera access.

<!-- foundation-current-packages:end -->

```ts
import { NativeModules } from "react-native";
import {
  PermissionProvider,
  type NativePermissions,
  type Request,
} from "@foundation/permissions";

const native = NativeModules.FoundationPermissions as
  | NativePermissions
  | undefined;
if (!native) throw Error("E_UNAVAILABLE");
const provider = new PermissionProvider(native);
const request: Request = {
  protocolVersion: 1,
  permission: "camera",
  scene: "qr-scan",
  requestId: "scan-1",
  moduleId: "scanner",
  sessionId: "screen-1",
};
const status = await provider.request(request);
// Render the status. Start the scanner only after native authorization permits it.
// On logical screen disposal:
provider.dispose();
```

Use one provider per host realm. It accepts an explicit `NativePermissions` adapter, so the same package can be tested without importing React Native. There is one local active operation, bounded timeout (default 60 seconds, configurable from 1 to 120000 ms), exact owner cancellation and suppression of late results. `getStatus` re-reads native state; `openSettings` returns `{opened:true}` only after the platform accepted the launch. It does not mean the user returned or granted permission. Re-read status after a real foreground transition.

`cancel`, timeout and `dispose` settle the logical operation and request native cancellation. They do not dismiss system UI or release its process-wide busy gate before the real OS callback. Android's settings gate covers the synchronous launch call; iOS's launch completion also does not wait for the user to return. Module invalidation does not promise every abandoned realm's Promise settles.

The owner is `{requestId,moduleId,sessionId}`, with each field matching `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`. It identifies the cancellable caller, not an authenticated Session credential or a hostile-JS isolation boundary. Reuse of native request IDs is rejected according to platform history rules.

Availability and foreground admission are native decisions. Android defaults to unavailable unless the native host configures its policy before first use; iOS defaults to the Production variant without camera UI; Harmony's native policy also defaults to unavailable. JS has no policy setter. Platform errors and Production behavior differ; follow the native contract rather than expecting identical permission UI.

This first public candidate preserves the private facade's behavior except for one cancellation fix: native cancellation now receives the operation's saved owner, so a caller mutating its input after cancellation cannot redirect the deferred native call. The active-operation declaration explicitly permits `undefined` for strict TypeScript `exactOptionalPropertyTypes`; that type edit does not change emitted JS. No old data migration is introduced. Native extraction, trusted initialization and native fixes have their own validation scope.

The delivery status, actual artifacts, pending OS interactions and upgrade limits are recorded in the repository's Permissions integration guide. A source or adapter test is not evidence of system authorization UI or final release signing.
