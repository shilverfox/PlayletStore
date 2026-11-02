#import "FDDiagnosticsModel.h"
/** Optional adapter work is serialized with clear/ACK; these are not RN
 * exports. */
FOUNDATION_EXPORT BOOL FDWithDiagnosticsStore(
    BOOL (^work)(FDDiagnosticsStore *store, NSUInteger epoch));
FOUNDATION_EXPORT void FDSetPLCrashAttached(BOOL attached);
