#pragma once
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <memory>
#ifdef FOUNDATION_INBOX_KEYS_TEST_PORTS
#include <functional>
#endif

// Private bottom adapter: attributes-only bounded discovery and exact load.
// No public mutation/reset/key export. S2b creation is a private Keys friend.
namespace FDIK2 {
namespace detail {
struct Access;
}
} // namespace FDIK2
namespace FDIBK2 {
class Keys;
}
namespace FDIH3 { namespace detail { struct Access; } }
namespace FDIO2 {
class Keychain final {
  NSString *__strong service_;
  struct Port;
  std::shared_ptr<Port> port_;
  Keychain(NSString *, std::shared_ptr<Port>);

public:
  static std::shared_ptr<Keychain> ForCurrentApp();

private:
  friend struct FDIK2::detail::Access;
  friend class FDIBK2::Keys;
  friend struct FDIH3::detail::Access;
  void removeExactHead(NSString *account, NSDictionary *observed,
                       NSData *expected32ByteMaterial);
  void appendIndependent(NSString *account);
  NSArray<NSDictionary *> *discoverAttributes() const;
  NSDictionary *loadExact(NSString *account, NSDictionary *observed) const;
  NSString *service() const;

public:
#ifdef FOUNDATION_INBOX_KEYS_TEST_PORTS
  using CreateAccessControlPort = std::function<SecAccessControlRef(
      CFAllocatorRef, CFTypeRef, SecAccessControlCreateFlags, CFErrorRef *)>;
  void SyntheticAppendIndependent(NSString *account) { appendIndependent(account); }
  using CopyPort = std::function<OSStatus(CFDictionaryRef, CFTypeRef *)>;
  using AddPort = std::function<OSStatus(CFDictionaryRef)>;
  using DeletePort = std::function<OSStatus(CFDictionaryRef)>;
  using RandomPort = std::function<OSStatus(void *, size_t)>;
  static std::shared_ptr<Keychain>
  SyntheticForBootstrap(NSString *app, CopyPort, AddPort, RandomPort,
                        CreateAccessControlPort = {});
  static std::shared_ptr<Keychain> SyntheticForOrdinary(
      NSString *app, CopyPort, AddPort, RandomPort, DeletePort);
  static std::shared_ptr<Keychain> SyntheticForApp(NSString *app,
                                                   CopyPort port);
#endif
};
NSString *Base(NSString *app);
NSString *Service(NSString *app);
} // namespace FDIO2
