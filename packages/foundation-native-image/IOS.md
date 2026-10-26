# iOS native integration

Install this npm package and its exact `@foundation/native-storage` dependency.
React Native 0.84.x integration supplies React-Core; CocoaPods consumes the two
installed package directories, not app implementation sources:

```ruby
pod 'FoundationNativeStorage', :path => '../node_modules/@foundation/native-storage'
pod 'FoundationNativeImage', :path => '../node_modules/@foundation/native-image'
```

Before any FoundationImage instance or configuration acquisition, install one
immutable native configuration from the application initialization path:

```objc
#import <FoundationNativeImage/FoundationImageHostConfiguration.h>
FoundationImageHostConfiguration *configuration =
    [[FoundationImageHostConfiguration alloc]
        initWithTransportPolicy:FoundationImageTransportHTTPSOnly
        installationProvider:trustedNativeProvider];
if (!FoundationImageConfigureHost(configuration)) {
  // Initialization was already frozen; fail application initialization.
}
```

The default is HTTPS only with no installation provider. Public images remain
available; all private image request specifications require an existing native
installation secret of exactly 32 bytes. A missing provider, nil, exception or
incorrect length fails closed, including the legacy setAccount path. Installation
material must never come from JavaScript. The package does not create a secret.
The producer must preserve its existing durable installation identity, storage
location, verification and cleanup semantics. Replacing it changes the identity
and may invalidate existing encrypted metadata.

`FoundationImageTransportInternalLoopback` additionally admits HTTP localhost and
127.0.0.1 for an explicitly configured internal host. It is not a release default.
The application must choose its build policy; the independent Pod does not read
a host compilation macro. Configuration can succeed once, before first acquire;
an existing instance cannot be relaxed through a later configuration change.

The module and token view retain the existing RN registration and promise APIs.
The host remains responsible for its account lifecycle and owner cleanup calls.
This extraction does not provide an OTA module runtime or a network session fence.

The macOS Foundation SDK regression in `tests/ios-native-configuration.test.mjs`
compiles the actual configuration implementation and executes extracted real
setAccount/current/spec bodies with empty cache/task/view stand-ins. It covers
admission and policy, not UIKit decoding, full RN registration or device runtime.
