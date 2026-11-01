// Host-only fixture: actual public policy source, Foundation JSON and Security
// verification. No Session, Keychain or device authority is supplied by this test.
#import <Foundation/Foundation.h>
#include FOUNDATION_INSTALLED_POLICY_SOURCE

int main(int argc, char **argv) {
  @autoreleasepool {
    @try {
      BOOL internal = strcmp(argv[1], "external") != 0;
      FoundationInstalledModulePolicyV3 *policy =
          [FoundationInstalledModulePolicyV3 policyWithInternalHost:internal production:!internal];
      NSDictionary *signedArtifact = FHP3Asset(@"testEnvelope");
      NSDictionary *manifest = [policy verifySignedArtifact:signedArtifact];
      if (![manifest[@"moduleId"] isEqual:@"demo"])
        return 4;
      BOOL allowed = [policy allowsModuleId:@"host-configuration"
                                       url:[NSURL URLWithString:@"https://fixture.invalid/provision"]];
      BOOL expected = strcmp(argv[2], "allowed") == 0;
      if (allowed != expected ||
          [policy allowsModuleId:@"unknown"
                             url:[NSURL URLWithString:@"https://fixture.invalid/provision"]] ||
          [policy allowsModuleId:@"host-configuration"
                             url:[NSURL URLWithString:@"https://other.invalid/provision"]])
        return 5;
      puts("policy-init-signature-and-controls-ok");
      return 0;
    } @catch (NSException *error) {
      // Never report fixture contents or exception messages.
      fputs("native-policy-rejected", stderr);
      return 2;
    }
  }
}
