#pragma once
#import "FoundationDeepLinkInboxKeyProviderV1.h"
// Structure only. No OS provenance, material, current or mutation authority.
namespace FDIN3 {
struct Parsed {
  NSString *__strong installation = nil, *__strong intent = nil,
                     *__strong bound = nil, *__strong complete = nil,
                     *__strong headIntent = nil, *__strong headReady = nil;
  NSMutableDictionary<NSString *, NSDictionary *> *__strong attrs =
      [NSMutableDictionary dictionary];
  std::vector<FDIK2::Head> heads;
  bool aes = false, auth = false;
};
std::shared_ptr<Parsed> Parse(NSString *app, NSArray<NSDictionary *> *attributes);
}
