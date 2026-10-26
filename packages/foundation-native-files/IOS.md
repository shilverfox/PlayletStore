# iOS native Files integration

Install the npm package, then consume its installed directory:

```ruby
pod 'FoundationNativeFiles', :path => '../node_modules/@foundation/native-files'
```

The independent Pod contains the complete `FoundationFiles` RN module: bounded
small-file IO, installer metadata writes, staging/installed/quarantine directory
moves, inventory, module locks, commit and cleanup. It depends on React-Core and
Foundation; it does not require the Storage Pod or a host implementation source.
The npm Storage dependency serves Android.

Before creating a Files module or acquiring its configuration, initialize native
policy once from the application:

```objc
#import <FoundationNativeFiles/FoundationFilesHostConfiguration.h>
FoundationFilesHostConfiguration *configuration =
    [[FoundationFilesHostConfiguration alloc]
        initWithAllowsDebugNamespaceCleanup:NO];
if (!FoundationFilesConfigureHost(configuration)) {
  // Configuration already froze; fail initialization.
}
```

The default denies debug namespace cleanup. A native internal host may explicitly
enable it. Configuration succeeds once before first acquisition; subsequent
replacement is rejected, and module instances capture the immutable policy.
JavaScript cannot configure it. The library does not consult a host's Info.plist,
NSBundle or compilation macros to make that decision. The existing host adapter
snapshots its original `FoundationInternalHost` NSString `YES` rule at startup;
other strings, a boolean true and a missing value remain denied.

Storage remains under Application Support `foundation`, with the original path
and symlink checks, bounds, allowed metadata/directory operations and errors.
Module lock tokens are owned by the module instance; invalidation closes its
held locks and refuses new acquisition. This extraction preserves the original
implementation; it does not introduce a new credential store or change the
filesystem contract. Sibling native Session/credential storage is not its root.

`tests/ios-native-files.test.mjs` compiles the actual complete implementation,
configuration and existing-host adapter with the macOS Foundation SDK at `-O2`.
It executes real temporary file/directory/commit operations and real cross-process
flock exclusion, including frozen policy and actual NSBundle flag cases. RN
declarations and the Application Support base are explicit test ports. It does
not verify RN registration, device execution or every possible crash/IO failure.
