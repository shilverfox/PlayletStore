#import "FoundationDeepLinkInboxFilesV1.h"
// Independent TU: a header-local registry would miss this re-entry.
bool C05CrossTUReentry(NSString *home, const FDIC1::Scope &scope) {
  auto files =
      FDIF1::TestAccess::OpenSyntheticExisting(home, scope.appId, scope);
  try {
    files->withExistingLease([](auto) {});
  } catch (const FDIF1::Error &e) {
    return e.code() == FDIF1::ErrorCode::Busy;
  }
  return false;
}
