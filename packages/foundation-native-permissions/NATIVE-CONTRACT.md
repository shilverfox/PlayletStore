# Native contract

Bridge name: `FoundationPermissions`. Protocol: `1`. Only `permission: "camera"` and `scene: "qr-scan"` are supported. Photos, location, microphone and notifications are outside the implementation.

| Method         | Input                                          | Result                                           |
| -------------- | ---------------------------------------------- | ------------------------------------------------ |
| `getStatus`    | `{protocolVersion: 1, permission: "camera"}`   | `{permission, status, canRequest}`               |
| `request`      | Status input plus `scene: "qr-scan"` and owner | Status, or existing native rejection             |
| `cancel`       | Owner                                          | Boolean; owner mismatch rejects                  |
| `openSettings` | Owner                                          | `{opened: true}` if the platform accepted launch |

Owner is `{requestId, moduleId, sessionId}`. Each field must match `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`. These are cancellation resource identifiers, not authenticated Session credentials or an isolation boundary against hostile JS.

`cancel`, host destruction, realm invalidation and JS timeout do not dismiss system UI. They suppress the logical reply; the process-wide physical gate remains occupied until the corresponding system callback. A permission dialog may itself pause the Activity: pause is not cancellation. Foreground admission, actual system authorization and physical UI are native decisions. A successful settings launch does not mean permission was granted, nor that the user returned.

Android reads the real OS grant and the existing `foundation-permissions` / `camera-requested` SharedPreferences marker. Statuses remain unavailable, granted, not-determined, denied or blocked. iOS Camera also preserves restricted. A `limited` value in a broader JS type does not imply photo permission support. Denied iOS camera authorization maps to blocked. Production Android allows settings launch despite unavailable camera; iOS Production rejects request and settings with `E_UNAVAILABLE`, returns unavailable status and false cancellation.

The broker and module implementations retain their existing lifetime behavior. In particular, a closed Android module suppresses a callback that arrives before queued cleanup; no stronger guarantee that an abandoned realm's Promise always settles is introduced. iOS retains main-queue dispatch and atomic close fencing. Android request-ID history is consumed before foreground admission; iOS history is consumed after foreground admission. Neither platform's existing history semantics are normalized.

Errors retain `E_INVALID_REQUEST`, `E_UNAVAILABLE`, `E_BACKGROUND`, `E_BUSY`, `E_DUPLICATE`, `E_OWNER`, `E_CANCELLED`, `E_DISPOSED` and camera denial handling. Native scanner callback uses `E_PERMISSION_DENIED`; RN status handling remains the original implementation.

The source closure has no Boot, authenticated Session, JS Lifecycle SDK or NativeStorage dependency. Android uses React Android, AndroidX Core, Android SDK and private SharedPreferences. iOS uses React-Core and Foundation; only Camera includes UIKit/AVFoundation. Harmony requires the exact native Lifecycle HAR for current context/stage/page admission. Trusted native configuration controls Android/Harmony availability, and the selected Pod subspec controls iOS availability. JS cannot elevate these policies.

Android no-argument package initialization adopts an already frozen trusted native
policy, or freezes default UNAVAILABLE if none exists. An explicit package
configuration must match the process policy. This avoids a second autolinked
initialization overriding early Application policy. Register only one package.

Harmony's native policy defaults to UNAVAILABLE. Valid status/request inputs then
return unavailable without querying camera/access APIs; settings rejects
`E_UNAVAILABLE`. Native `configure` or the first availability read freezes policy;
repeating the same enum is allowed, changes reject `E_CONFIGURATION_FROZEN`, and
an invalid enum rejects `E_INVALID_CONFIGURATION`. The native host initializes
policy before RN factories and internal scanners; it is not a JS method.

Enabled Harmony UI requires canonical `HostLifecycle.capture(context)`, including
the actual current stage and one attached active page, before starting the
system operation. A same-name context is insufficient. System dialogs may make
the window inactive; a later successful OS completion is not rejected solely for
that transition. Cancellation/destruction before scheduled dispatch prevents UI;
after dispatch, logical cancellation suppresses replies but does not release the
physical gate. These are separately tested improvements over the old host code.

Harmony DENIED still maps to blocked/settings-only. Production has no CAMERA
declaration and disables the native policy, while the library still imports the
system camera capability. This is not physical camera-code removal or a proof of
OS permission UI. iOS Production and Android settings behavior remain distinct.
