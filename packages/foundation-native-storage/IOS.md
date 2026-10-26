# iOS storage primitives

`FoundationNativeStorage` provides the single Swift CryptoKit implementation of
the existing `FSSessionCrypto` Objective-C class and the recoverable metadata file
primitive header. It owns no application identity, session lifecycle or storage
directory. Callers supply the same keys, AAD, schema and native file policy as
before extraction.

The public primitive declarations are consumed explicitly from Objective-C++
translation units:

```objc
#import <FoundationNativeStorage/FoundationSessionCrypto.h>
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>
```

The headers are guarded by `__cplusplus` so CocoaPods' generated Swift underlying
module does not parse C++ metadata definitions or redeclare its own Swift class.
The Pod uses the standard generated module map; no custom module map is required.
Only one `FoundationSessionCrypto.swift` implementation may be linked into a host.
Remove any copied host implementation when adopting the Pod.

There is no JavaScript entry point and no standalone Keychain/credential product
API. The existing metadata regression harness compiles the moved CryptoKit source
and real Session/Image persistence functions; its synthetic Keychain and temporary
filesystem fixtures do not substitute for platform Keychain/device acceptance.
