# iOS integration

<!-- foundation-current-packages:start -->

Install `@foundation/native-permissions@0.1.0-next.1`. Standard RN CLI
autolinking consumes `FoundationNativePermissions.podspec` from the installed
package. Its default subspec is **Production**, which exposes the complete
bridge's unavailable behavior without compiling camera source or declaring an
AVFoundation dependency.

<!-- foundation-current-packages:end -->

The Pod requires React-Core and iOS 15.1 or later. Native code must be rebuilt;
a JS update cannot enable Camera or replace this native implementation.

## One implementation for a consumer

Production and Camera expose the same `FoundationPermissions` bridge and public
`FoundationRequestCameraPermission(completion)` function from
`<FoundationNativePermissions/FoundationPermissions.h>`. Production defines the
function and completes with `E_UNAVAILABLE`; consumers never see a declaration
whose implementation is missing from the library.

The default Production source includes Foundation and no camera UI. Its
`getStatus` returns unavailable, request/settings reject `E_UNAVAILABLE`, and
valid cancellation returns false. React-Core may independently link UIKit;
the permissions Production implementation does not directly require UIKit or
AVFoundation.

An explicitly camera-enabled native consumer selects only
`FoundationNativePermissions/Camera` at the installed npm package path and
provides `NSCameraUsageDescription`. The Camera subspec links UIKit and
AVFoundation and compiles the original complete camera broker/module. Do not
also select Production. Opposite compile guards reject conflicting source
selection rather than silently enabling Camera.

## A single host with distribution and internal configurations

For a standard static-Pods host that needs Camera in Debug/Release and the
Production stub in a separate distribution configuration, use the explicit
`HostVariants` subspec and the delivered Ruby helper. Do not list both Camera
and Production with `:configurations`: CocoaPods can combine their sources and
framework requirements into one Pod target.

Resolve the installed package metadata, then configure the same Pod target's
actual build configurations in `post_install`:

```ruby
permissions_root = File.dirname(Pod::Executable.execute_command('node', [
  '--print', "require.resolve('@foundation/native-permissions/package.json')"
]).strip)
require File.join(permissions_root, 'ios/configure-host-variants')

target 'YourHost' do
  pod 'FoundationNativePermissions/HostVariants', :path => permissions_root
  # Existing RN configuration and use_react_native! remain here.
  post_install do |installer|
    # Run the host's normal react_native_post_install first.
    FoundationPermissionsHostVariants.configure(
      installer, camera_configurations: ['Debug', 'Release']
    )
  end
end
```

The helper selects exactly one source and matching macro for each real Pod
configuration. Only named Camera configurations receive the camera implementation
and aggregate UIKit/AVFoundation link flags; every other configuration selects
Production. Unknown Camera configuration names, missing HostVariants selection,
conflicting preconfigured macros, and AVFoundation in a Production aggregate
are rejected. Call the helper once after the normal RN post-install hook.
HostVariants with no helper fails compilation because no variant macro is
selected. This is trusted native build configuration, not a JS runtime switch.
Dynamic `use_frameworks!` HostVariants consumption has not been established by
the static-Pods fixture; default Production and single Camera subspec selection
are distinct from the multi-configuration integration.

The repository host removes its old permission sources/header from Sources and
imports the packaged public header from its internal scanner. Production still
physically excludes the scanner itself. A native scanner calls the exported
function from this one library; it must not copy a second static lock.

## Behavior and verification

Camera retains its main method queue, main-thread/application-active admission,
module scene/key-window/root-view checks, authorization mapping, request history,
exact owner cancellation, atomic close fence and late-result behavior. The
native scanner function preserves its original main-thread/app-active guard;
scanner presentation admission remains the scanner's responsibility. No Boot,
Session or Storage service is introduced.

```sh
node --test packages/foundation-native-permissions/tests/ios.test.mjs
python3 packages/foundation-native-permissions/tests/cocoapods-variants.py --mode host --output /absolute/new-host-evidence
python3 packages/foundation-native-permissions/tests/cocoapods-variants.py --mode default --output /absolute/new-default-evidence
python3 packages/foundation-native-permissions/tests/cocoapods-variants.py --mode conflicting --output /absolute/new-negative-evidence
```

The source ports use real Foundation with controlled UIKit/AVFoundation APIs.
The CocoaPods fixture creates and links actual Simulator SDK applications in
three configurations, verifies one bridge class/native function and framework
boundaries, and rejects conflicting subspecs. Its React-Core is a test-only
header declaration port. Full installed RN consumers and actual OS permission
interactions are separate acceptance gates; neither is inferred from ports.
