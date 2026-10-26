#pragma once
#import <Foundation/Foundation.h>

// Native-private declarations only. No React export or JS-controlled locator.
// Implementations live beside the real Session FS helpers, not a second store.
typedef NS_ENUM(NSUInteger, FoundationCandidateEnrollmentLoadRoute) {
  FoundationCandidateEnrollmentLegacyV2 = 0,
  // Native recovery may safely finish, but the schema3 business attach/reducer
  // and four-domain capabilities are not yet installed. Never claim ready.
  FoundationCandidateEnrollmentSchema3BusinessUnavailable = 1,
};

// Actual trusted build configuration only. Unconfigured default is disabled;
// malformed/partial enabled configuration throws a fixed non-material error.
FOUNDATION_EXPORT BOOL FoundationCandidateEnrollmentGateEnabled(void);

// Invoke under the Boot OS lock BEFORE BootRead/BootHasKey/BootService. Queries
// app-fixed OS scope without knowing installation. Must not call Boot APIs or
// acquire Session while holding the provider lock. Never creates Boot identity
// markers, Boot keys, Sessionroot, installation secret or bootstrap markers.
FOUNDATION_EXPORT void FoundationCandidateEnrollmentPreBootCheck(void);

// Call before EVERY old FSLoad/FSSave ordinary recovery, not only attach. The
// native existingRoot comes from the controlled Session path. No auto-recovery
// or key creation in this business barrier; pending enrollment must be routed
// through the sole pre-attach entry point below.
FOUNDATION_EXPORT void FoundationCandidateEnrollmentBeforeLegacySessionLoad(
    NSString *existingRoot);

// Caller already holds Boot -> Session OS locks. Runs only exact existing
// enrollment recovery, using the original source BEFORE realm/revision bump.
// Default disabled/no enrollment returns LegacyV2. A recovered/stable schema3
// returns BusinessUnavailable so old v2 code cannot mutate/advertise it ready.
FOUNDATION_EXPORT FoundationCandidateEnrollmentLoadRoute
FoundationCandidateEnrollmentRecoverBeforeAttach(NSString *existingRoot);
