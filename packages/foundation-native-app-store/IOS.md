# iOS native AppStore opener

<!-- foundation-current-packages:start -->

Native identity: `@foundation/native-app-store@0.1.0-next.0`.

<!-- foundation-current-packages:end -->

`FoundationNativeAppStore.podspec` contains one implementation of `FoundationAppStore`, its URL policy and trusted configuration. It depends on React-Core, Foundation and UIKit; it contains no diagnostic targets and no AVFoundation dependency. Use standard RN autolink, or one local Pod dependency:

```ruby
pod 'FoundationNativeAppStore', :path => '../node_modules/@foundation/native-app-store'
```

The podspec's `example.invalid` source is an explicit non-publishing placeholder. The supported path here is the actual npm-installed package via local `:path`, not a claimed remote CocoaPods Specs release.

Before RN creates the bridge, configure the host's approved compiled catalog from native initialization:

```objc
#import <FoundationNativeAppStore/FoundationAppStoreHostConfiguration.h>

FoundationConfigureAppStore(
  [[FoundationAppStoreHostConfiguration alloc]
    initWithScope:approvedScope targets:approvedTargets]);
```

The configuration copies the scope, list and every target dictionary, including mutable string values. Exposed dictionaries and arrays are immutable. `FoundationConfigureAppStore` and `FoundationAppStoreConfigurationSnapshot` serialize access through the process-wide configuration lock. The first configuration or bridge initialization freezes values; an equal scope and equal ordered targets are idempotent, changes throw `NSException` named `E_CONFIGURATION_FROZEN`. Non-string catalog maps or wrong native containers throw `E_INVALID_CONFIGURATION`. No JS setter/reset exists. Reading the snapshot also freezes empty defaults, so initialization order is intentional.

The only RN method is `openAppStore`. Empty defaults produce `E_UNSUPPORTED` for a valid request, preserving iOS behavior; malformed inputs still fail `E_INVALID_ARGUMENT` first. This differs from the Android bridge's early `E_UNAVAILABLE` default. The request must exactly match the compiled scope/target, including the actual `NSBundle.mainBundle.bundleIdentifier`. HTTPS is required; credentials and fragments are rejected. Internal URLs cannot have a query. Public URLs retain the strict `https://itunes.apple.com/app/id<1–20 decimal digits, nonzero first digit>` form. No alternative browser or unapproved URL fallback is introduced.

The existing foreground condition remains `UIApplicationStateActive`. This extraction does not add or claim a UIWindowScene/session/page admission contract. Opening a store may background the app, so the successful system completion is not rejected just for that transition. There is one process-wide native flight across module instances, held until `UIApplication.openURL` completion or its synchronous exception. `invalidate` closes that module without prematurely releasing the pending system flight; weak lifetime/closed fences reject the late reply as `E_DISPOSED`. OS rejection and launch exceptions remain `E_UNAVAILABLE`. `{opened: true}` is launch acceptance, not installation.

Policy/header bytes are unchanged. The bridge's exact old body is retained after replacing compiled-host target includes with the immutable native snapshot. New configuration validation/copy/freeze is explicitly additional behavior. Main-host integration must remove the old AppStore `.mm` from compilation; retaining both would duplicate the Objective-C class and the native busy gate.

Tests from the repository root on macOS:

```sh
node --test packages/foundation-native-app-store/tests/ios.test.mjs
node --test packages/foundation-native-app-store/tests/preservation.test.mjs
python3 packages/foundation-native-app-store/tests/build-fixtures.py --platform ios --output /tmp/app-store-ios-evidence
```

Behavior tests compile the actual Objective-C++ implementation and actual Foundation with explicit UIKit/RN ports. The CocoaPods fixture uses the real Simulator UIKit/Foundation and a declaration-only React-Core port, then checks the linked bridge/symbols. It does not claim full React-Core runtime integration, a final archive-installed consumer, OS store UI, device compatibility or release signing. Temporary projects/DerivedData are removed; shared caches are retained. The normal podspec itself continues to depend on the real React-Core rather than any test port.
