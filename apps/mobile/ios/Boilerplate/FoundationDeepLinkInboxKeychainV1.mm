#import "FoundationDeepLinkInboxKeychainV1.h"
#import "FoundationDeepLinkInboxBootstrapCodecV1.h"
#import <LocalAuthentication/LocalAuthentication.h>
#include <functional>
namespace FDIO2 {
namespace {
[[noreturn]] void Block() {
  @throw [NSException exceptionWithName:@"FoundationDeepLinkInboxKeyProviderV1"
                                 reason:@"E_INBOX_KEY_STATE_BLOCKED"
                               userInfo:nil];
}
void Need(BOOL b) {
  if (!b)
    Block();
}
NSString *App() {
  NSString *s = NSBundle.mainBundle.bundleIdentifier;
  FDIC1::App(s);
  return s;
}
// Query does not include accessible/sync=false filters: otherwise weak or
// synced records could disappear from discovery and make a nonempty service
// look empty.
NSMutableDictionary *Query(NSString *service, NSUInteger limit) {
  LAContext *context = [LAContext new];
  context.interactionNotAllowed = YES;
  return [@{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : service,
    (__bridge id)
    kSecAttrSynchronizable : (__bridge id)kSecAttrSynchronizableAny,
    (__bridge id)kSecUseDataProtectionKeychain : @YES,
    (__bridge id)kSecMatchLimit : @(limit),
    (__bridge id)kSecReturnAttributes : @YES,
    (__bridge id)kSecUseAuthenticationContext : context
  } mutableCopy];
}
// Treat only proven public representations of non-synchronizable as false.
// Do not use NSNumber.boolValue: fractions, strings and decimal objects are
// not a supported database integer-zero representation.
BOOL NonSynchronizable(id value) {
  if (![value isKindOfClass:NSNumber.class] ||
      [value isKindOfClass:NSDecimalNumber.class])
    return NO;
  CFTypeRef raw = (__bridge CFTypeRef)value;
  CFTypeID type = CFGetTypeID(raw);
  if (type == CFBooleanGetTypeID())
    return !CFBooleanGetValue((CFBooleanRef)raw);
  if (type != CFNumberGetTypeID() || CFNumberIsFloatType((CFNumberRef)raw))
    return NO;
  SInt64 integer = 1;
  return CFNumberGetValue((CFNumberRef)raw, kCFNumberSInt64Type, &integer) &&
         integer == 0;
}
// An omitted ACL retains the prior contract. A returned ACL must be exactly
// the public no-extra-constraint object for the same required protection.
// Equality is structural through public CFEqual; no private ACL inspection.
BOOL DefaultAccessControl(id value) {
  if (!value)
    return YES;
  CFTypeRef raw = (__bridge CFTypeRef)value;
  if (CFGetTypeID(raw) != SecAccessControlGetTypeID())
    return NO;
  CFErrorRef error = nullptr;
  SecAccessControlRef expected = SecAccessControlCreateWithFlags(
      kCFAllocatorDefault, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      (SecAccessControlCreateFlags)0, &error);
  BOOL equal = expected && !error && CFEqual(raw, expected);
  if (expected)
    CFRelease(expected);
  if (error)
    CFRelease(error);
  return equal;
}
NSDictionary *Attrs(NSDictionary *d, NSString *service) {
  Need([d isKindOfClass:NSDictionary.class] &&
       DefaultAccessControl(d[(__bridge id)kSecAttrAccessControl]));
  id account = d[(__bridge id)kSecAttrAccount];
  Need([account isKindOfClass:NSString.class] && [account length] <= 249);
  Need([d[(__bridge id)kSecAttrService] isEqual:service]);
  Need([d[(__bridge id)kSecAttrAccessible]
      isEqual:(__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]);
  id sync = d[(__bridge id)kSecAttrSynchronizable];
  Need(NonSynchronizable(sync));
  id group = d[(__bridge id)kSecAttrAccessGroup];
  Need([group isKindOfClass:NSString.class] && [group length] > 0 &&
       [group length] <= 1024);
  id cls = d[(__bridge id)kSecClass];
  Need(!cls || [cls isEqual:(__bridge id)kSecClassGenericPassword]);
  // Keep immutable validated security attributes. Do not compare access dates.
  return @{
    (__bridge id)kSecAttrService : service,
    (__bridge id)kSecAttrAccount : [account copy],
    (__bridge id)kSecAttrAccessible :
        (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    (__bridge id)kSecAttrSynchronizable : @NO,
    (__bridge id)kSecAttrAccessGroup : [group copy]
  };
}
} // namespace
struct Keychain::Port {
  std::function<OSStatus(CFDictionaryRef, CFTypeRef *)> copy;
  std::function<OSStatus(CFDictionaryRef)> add;
  std::function<OSStatus(void *, size_t)> random;
  std::function<OSStatus(CFDictionaryRef)> remove;
#ifdef FOUNDATION_INBOX_KEYS_TEST_PORTS
  CreateAccessControlPort createAccessControl;
#endif
};
NSString *Base(NSString *app) {
  FDIC1::App(app);
  return [@"foundation.c05.inbox.v1."
      stringByAppendingString:FDIB2::Hash([app
                                  dataUsingEncoding:NSASCIIStringEncoding])];
}
NSString *Service(NSString *app) {
  FDIC1::App(app);
  return [@"foundation.c05.inbox.keychain.v1."
      stringByAppendingString:FDIB2::Hash([app
                                  dataUsingEncoding:NSASCIIStringEncoding])];
}
Keychain::Keychain(NSString *s, std::shared_ptr<Port> p)
    : service_([s copy]), port_(std::move(p)) {}
std::shared_ptr<Keychain> Keychain::ForCurrentApp() {
  auto p = std::make_shared<Port>();
  p->copy = [](CFDictionaryRef q, CFTypeRef *r) {
    return SecItemCopyMatching(q, r);
  };
  p->add = [](CFDictionaryRef q) { return SecItemAdd(q, nullptr); };
  p->remove = [](CFDictionaryRef q) { return SecItemDelete(q); };
  p->random = [](void *b, size_t n) {
    return SecRandomCopyBytes(kSecRandomDefault, n, b);
  };
  return std::shared_ptr<Keychain>(new Keychain(Service(App()), p));
}
NSString *Keychain::service() const { return [service_ copy]; }
NSArray<NSDictionary *> *Keychain::discoverAttributes() const {
  NSMutableDictionary *q = Query(service_, 10);
  CFTypeRef raw = nullptr;
  OSStatus status = port_->copy((__bridge CFDictionaryRef)q, &raw);
  id result = CFBridgingRelease(raw);
  if (status == errSecItemNotFound) {
    Need(result == nil);
    return @[];
  }
  Need(status == errSecSuccess && [result isKindOfClass:NSArray.class]);
  NSArray *rows = result;
  Need(rows.count > 0 && rows.count < 10);
  NSMutableArray *out = [NSMutableArray arrayWithCapacity:rows.count];
  NSMutableSet *names = [NSMutableSet set];
  for (id d in rows) {
    Need([d isKindOfClass:NSDictionary.class] &&
         d[(__bridge id)kSecValueData] == nil);
    NSDictionary *a = Attrs(d, service_);
    NSString *name = a[(__bridge id)kSecAttrAccount];
    Need(![names containsObject:name]);
    [names addObject:name];
    [out addObject:a];
  }
  return [out copy];
}
NSDictionary *Keychain::loadExact(NSString *name,
                                  NSDictionary *observed) const {
  Need([name isKindOfClass:NSString.class] && name.length <= 249);
  NSMutableDictionary *q = Query(service_, 2);
  q[(__bridge id)kSecAttrAccount] = name;
  q[(__bridge id)kSecReturnData] = @YES;
  CFTypeRef raw = nullptr;
  OSStatus status = port_->copy((__bridge CFDictionaryRef)q, &raw);
  id result = CFBridgingRelease(raw);
  Need(status == errSecSuccess && [result isKindOfClass:NSArray.class] &&
       [result count] == 1);
  NSDictionary *d = [result firstObject];
  NSDictionary *a = Attrs(d, service_);
  Need([a isEqual:observed] && [a[(__bridge id)kSecAttrAccount] isEqual:name]);
  id data = d[(__bridge id)kSecValueData];
  Need([data isKindOfClass:NSData.class] && [data length] == 32);
  return @{
    @"attributes" : a,
    @"material" : [NSData dataWithBytes:[data bytes] length:[data length]]
  };
}
void Keychain::appendIndependent(NSString *account) {
  Need([account isKindOfClass:NSString.class] && account.length <= 249 &&
       port_->add && port_->random);
  NSMutableData *key = [NSMutableData dataWithLength:32];
  CFErrorRef accessError = nullptr;
  SecAccessControlRef accessControl = nullptr;
  @try {
    Need(port_->random(key.mutableBytes, key.length) == errSecSuccess);
    // Specify protection through one public default ACL, matching read policy.
#ifdef FOUNDATION_INBOX_KEYS_TEST_PORTS
    if (port_->createAccessControl)
      accessControl = port_->createAccessControl(
          kCFAllocatorDefault, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
          (SecAccessControlCreateFlags)0, &accessError);
    else
#endif
      accessControl = SecAccessControlCreateWithFlags(
          kCFAllocatorDefault, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
          (SecAccessControlCreateFlags)0, &accessError);
    Need(accessControl && !accessError);
    NSDictionary *q = @{
      (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService : service_,
      (__bridge id)kSecAttrAccount : [account copy],
      (__bridge id)kSecAttrAccessControl : (__bridge id)accessControl,
      (__bridge id)kSecAttrSynchronizable : @NO,
      (__bridge id)kSecUseDataProtectionKeychain : @YES,
      (__bridge id)kSecValueData : key
    };
    OSStatus status = port_->add((__bridge CFDictionaryRef)q);
    if (status != errSecSuccess)
      @throw
          [NSException exceptionWithName:@"FoundationDeepLinkInboxBootstrapV1"
                                  reason:@"E_INBOX_BOOTSTRAP_UNKNOWN"
                                userInfo:nil];
  } @finally {
    if (accessControl)
      CFRelease(accessControl);
    if (accessError)
      CFRelease(accessError);
    volatile uint8_t *p = (volatile uint8_t *)key.mutableBytes;
    for (NSUInteger i = 0; i < key.length; i++)
      p[i] = 0;
  }
}
void Keychain::removeExactHead(NSString *account, NSDictionary *observed,
                               NSData *expected32ByteMaterial) {
  Need([account isKindOfClass:NSString.class] && account.length <= 249 &&
       [account rangeOfString:@".head."].location != NSNotFound && port_->remove);
  Need([expected32ByteMaterial isKindOfClass:NSData.class] &&
       expected32ByteMaterial.length == 32);
  NSData *expected = [NSData dataWithBytes:expected32ByteMaterial.bytes length:32];
  NSString *servicePrefix = @"foundation.c05.inbox.keychain.v1.";
  Need([service_ hasPrefix:servicePrefix]);
  NSString *headPrefix = [[@"foundation.c05.inbox.v1." stringByAppendingString:
      [service_ substringFromIndex:servicePrefix.length]] stringByAppendingString:@".head."];
  Need([account hasPrefix:headPrefix]);
  NSArray<NSString *> *parts = [[account substringFromIndex:headPrefix.length] componentsSeparatedByString:@"."];
  Need(parts.count == 4);
  FDIC1::UUID(parts[0]); FDIC1::UUID(parts[3]);
  NSString *version=parts[1],*digest=parts[2];
  Need(version.length>=1 && version.length<=16 && [version characterAtIndex:0]>='1' && [version characterAtIndex:0]<='9');
  uint64_t number=0;
  for(NSUInteger i=0;i<version.length;i++){unichar c=[version characterAtIndex:i];Need(c>='0'&&c<='9'&&number<=(FDIC1::Max-(c-'0'))/10);number=number*10+c-'0';}
  Need(digest.length==64 && [digest rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch].location==0);
  // Access is an unforgeable ordinary native context. It performs complete
  // grammar, live dual-lease, exact predecessor and retained-material checks.
  // Delete itself narrows to the exact validated service/account/access group.
  NSDictionary *current = loadExact(account, observed);
  Need([current[@"attributes"] isEqual:observed]);
  // The private caller supplies the same-lease predecessor snapshot. Check
  // the material actually returned by this last exact read before deletion;
  // the retained-item delta cannot verify an item after it has been removed.
  NSData *material = current[@"material"];
  Need([material isKindOfClass:NSData.class] && material.length == 32);
  uint8_t difference = 0;
  for (NSUInteger i = 0; i < 32; i++)
    difference |= ((const uint8_t *)material.bytes)[i] ^
                  ((const uint8_t *)expected.bytes)[i];
  if (difference != 0)
    @throw [NSException exceptionWithName:@"FoundationDeepLinkInboxHeadV1"
                                 reason:@"E_INBOX_HEAD_UNKNOWN" userInfo:nil];
  NSMutableDictionary *q = Query(service_, 2);
  [q removeObjectForKey:(__bridge id)kSecMatchLimit];
  [q removeObjectForKey:(__bridge id)kSecReturnAttributes];
  q[(__bridge id)kSecAttrAccount] = [account copy];
  q[(__bridge id)kSecAttrAccessGroup] = observed[(__bridge id)kSecAttrAccessGroup];
  if (port_->remove((__bridge CFDictionaryRef)q) != errSecSuccess)
    @throw [NSException exceptionWithName:@"FoundationDeepLinkInboxHeadV1"
                                 reason:@"E_INBOX_HEAD_UNKNOWN" userInfo:nil];
}
#ifdef FOUNDATION_INBOX_KEYS_TEST_PORTS
std::shared_ptr<Keychain> Keychain::SyntheticForOrdinary(
    NSString *app, CopyPort copy, AddPort add, RandomPort random, DeletePort remove) {
  Need(copy && add && random && remove);
  auto p = std::make_shared<Port>();
  p->copy = std::move(copy); p->add = std::move(add);
  p->random = std::move(random); p->remove = std::move(remove);
  return std::shared_ptr<Keychain>(new Keychain(Service(app), p));
}
std::shared_ptr<Keychain> Keychain::SyntheticForApp(NSString *app,
                                                    CopyPort copy) {
  Need((bool)copy);
  auto p = std::make_shared<Port>();
  p->copy = std::move(copy);
  return std::shared_ptr<Keychain>(new Keychain(Service(app), p));
}
std::shared_ptr<Keychain> Keychain::SyntheticForBootstrap(NSString *app,
                                                          CopyPort copy,
                                                          AddPort add,
                                                          RandomPort random,
                                                          CreateAccessControlPort create) {
  Need(copy && add && random);
  auto p = std::make_shared<Port>();
  p->copy = std::move(copy);
  p->add = std::move(add);
  p->random = std::move(random);
  p->createAccessControl = std::move(create);
  return std::shared_ptr<Keychain>(new Keychain(Service(app), p));
}
#endif
} // namespace FDIO2
