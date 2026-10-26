#import "FoundationDeepLinkInboxKeyProviderV1.h"
#import <CommonCrypto/CommonHMAC.h>
#import <LocalAuthentication/LocalAuthentication.h>
#include <cstdio>
#include <functional>
using namespace FDIK2;
static NSMutableArray *passed;
static void Need(bool b) {
  if (!b)
    @throw [NSException exceptionWithName:@"HOST_ASSERT"
                                   reason:@"assert"
                                 userInfo:nil];
}
static void Case(NSString *n, const std::function<void()> &f) {
  Need(![passed containsObject:n]);
  f();
  [passed addObject:n];
}
static void Reject(const std::function<void()> &f) {
  bool failed = false;
  @try {
    f();
  } @catch (NSException *e) {
    Need([@[
      @"E_INVALID_REQUEST", @"E_INBOX_CAPACITY", @"E_INBOX_KEY_STATE_BLOCKED",
      @"E_INBOX_AUTHENTICATION"
    ] containsObject:e.reason]);
    failed = true;
  }
  Need(failed);
}
static NSData *Hex(NSString *v) {
  NSMutableData *d = [NSMutableData data];
  for (NSUInteger i = 0; i < v.length; i += 2) {
    unsigned x = 0;
    sscanf([[v substringWithRange:NSMakeRange(i, 2)] UTF8String], "%02x", &x);
    uint8_t c = x;
    [d appendBytes:&c length:1];
  }
  return d;
}
struct Model {
  NSString *__strong app;
  NSMutableArray<NSMutableDictionary *> *__strong rows = [NSMutableArray array];
  int discover = 0, loads = 0, calls = 0;
  OSStatus discoveryStatus = errSecSuccess, loadStatus = errSecSuccess;
  bool forceEmptySuccess = false, leakDiscoveryData = false;
  std::function<void(Model &)> before;
  explicit Model(NSString *a) : app([a copy]) {}
  void add(NSString *account, NSData *data) {
    [rows addObject:[@{
            (__bridge id)kSecAttrAccount : account,
            (__bridge id)kSecAttrService : FDIO2::Service(app),
            (__bridge id)kSecAttrAccessible :
                (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            (__bridge id)kSecAttrSynchronizable : @NO,
            (__bridge id)kSecAttrAccessGroup : @"SYNTHETIC.com.foundation.host",
            (__bridge id)kSecValueData : data
          } mutableCopy]];
  }
  OSStatus query(CFDictionaryRef input, CFTypeRef *out) {
    calls++;
    if (before)
      before(*this);
    NSDictionary *q = (__bridge NSDictionary *)input;
    Need(*out == nullptr);
    Need([q[(__bridge id)kSecClass]
             isEqual:(__bridge id)kSecClassGenericPassword] &&
         [q[(__bridge id)kSecAttrService] isEqual:FDIO2::Service(app)]);
    Need([q[(__bridge id)kSecUseDataProtectionKeychain] boolValue] &&
         [q[(__bridge id)kSecReturnAttributes] boolValue]);
    Need([q[(__bridge id)kSecAttrSynchronizable]
             isEqual:(__bridge id)kSecAttrSynchronizableAny] &&
         q[(__bridge id)kSecAttrAccessGroup] == nil &&
         q[(__bridge id)kSecAttrAccessible] == nil);
    LAContext *c = q[(__bridge id)kSecUseAuthenticationContext];
    Need([c isKindOfClass:LAContext.class] && c.interactionNotAllowed);
    Need(q[(__bridge id)kSecReturnRef] == nil &&
         q[(__bridge id)kSecReturnPersistentRef] == nil);
    NSString *account = q[(__bridge id)kSecAttrAccount];
    NSUInteger limit = [q[(__bridge id)kSecMatchLimit] unsignedIntegerValue];
    bool data = [q[(__bridge id)kSecReturnData] boolValue];
    if (account) {
      loads++;
      Need(limit == 2 && data);
      if (loadStatus != errSecSuccess)
        return loadStatus;
    } else {
      discover++;
      Need(limit == 10 && !data);
      if (discoveryStatus != errSecSuccess)
        return discoveryStatus;
    }
    NSMutableArray *result = [NSMutableArray array];
    for (NSDictionary *r in rows) {
      if (account && ![r[(__bridge id)kSecAttrAccount] isEqual:account])
        continue;
      NSMutableDictionary *a = [r mutableCopy];
      if (!data && !leakDiscoveryData)
        [a removeObjectForKey:(__bridge id)kSecValueData];
      [result addObject:a];
      if (result.count == limit)
        break;
    }
    if (result.count == 0 && !forceEmptySuccess)
      return errSecItemNotFound;
    *out = CFBridgingRetain(result);
    return errSecSuccess;
  }
  std::shared_ptr<KeyProvider> provider() {
    return KeyProvider::SyntheticForApp(
        app, [this](CFDictionaryRef q, CFTypeRef *r) { return query(q, r); });
  }
};
static std::shared_ptr<Model> Complete(NSDictionary *v, NSDictionary *fixture) {
  auto m = std::make_shared<Model>(v[@"app"]);
  NSString *b = FDIO2::Base(v[@"app"]), *i = v[@"installation"];
  NSData *mark =
      Hex(@"1111111111111111111111111111111111111111111111111111111111111111");
  m->add([NSString
             stringWithFormat:@"%@.intent.%@.%@", b, i, v[@"descriptorHash"]],
         mark);
  m->add([NSString stringWithFormat:@"%@.aes.%@", b, i],
         Hex(fixture[@"aesKey"]));
  m->add([NSString stringWithFormat:@"%@.auth.%@", b, i],
         Hex(fixture[@"authKey"]));
  m->add([b stringByAppendingFormat:@".bound.%@", v[@"bindingHash"]], mark);
  m->add([b stringByAppendingFormat:@".complete.%@", v[@"bindingHash"]], mark);
  return m;
}
static void AddHead(Model &m, NSDictionary *v, uint64_t version,
                    NSString *digest) {
  NSString *b = FDIO2::Base(m.app), *i = v[@"installation"];
  NSData *mark =
      Hex(@"2222222222222222222222222222222222222222222222222222222222222222");
  m.add([NSString stringWithFormat:@"%@.head.%@.%llu.%@.%@", b, i,
                                   (unsigned long long)version, digest, i],
        mark);
}
#include "DeepLinkInboxKeychainPolicyIOSCases.h"
int main(int argc, char **argv) {
  @autoreleasepool {
    @try {
      Need(argc == 3 || (argc == 4 && strcmp(argv[3], "--legacy-only") == 0));
      passed = [NSMutableArray array];
      NSData *f = [NSData
          dataWithContentsOfFile:[NSString stringWithUTF8String:argv[1]]];
      NSDictionary *fixture = [NSJSONSerialization JSONObjectWithData:f
                                                              options:0
                                                                error:nil];
      NSArray *vs = fixture[@"vectors"];
      for (NSUInteger ix = 0; ix < vs.count; ix++) {
        NSDictionary *v = vs[ix];
        FDIC1::Scope scope(v[@"app"], v[@"installation"], @"ios");
        NSData *raw = [[NSData alloc] initWithBase64EncodedString:v[@"binding"]
                                                          options:0];
        NSString *p =
            [NSString stringWithFormat:@"vector%lu-", (unsigned long)ix];
        Case([p stringByAppendingString:@"exact-independent-Node-FDII"], [&] {
          auto b = FDIB2::Decode(raw, scope);
          Need([FDIB2::Descriptor(scope)
              isEqual:[v[@"descriptor"]
                          dataUsingEncoding:NSUTF8StringEncoding]]);
          Need([b->rawHash() isEqual:v[@"bindingHash"]] &&
               [b->possessionInput()
                   isEqual:[[NSData alloc]
                               initWithBase64EncodedString:v[@"possession"]
                                                   options:0]]);
          Need(
              [FDIB2::Encode(scope, b->activeFrame(), b->tag32()) isEqual:raw]);
        });
        Case([p stringByAppendingString:@"actual-S1-CryptoKit-HMAC-empty-open"],
             [&] {
               auto m = Complete(v, fixture);
               auto c = m->provider()->openBoundInitial(raw);
               Need([c->canonicalBytes()
                   isEqual:[v[@"empty"]
                               dataUsingEncoding:NSUTF8StringEncoding]]);
               Need([c->ledger()[@"records"] count] == 0);
               Need(m->discover == 3 && m->loads == 15);
             });
        Case([p stringByAppendingString:@"complete-discovery-head-unseeded"],
             [&] {
               auto m = Complete(v, fixture);
               auto p = m->provider();
               Need(p->observeExisting().phase() == Phase::Completed);
               Need(p->observeHeadsExisting()->stage() == HeadStage::Unseeded);
             });
      }
      NSDictionary *v = vs[0];
      NSData *raw = [[NSData alloc] initWithBase64EncodedString:v[@"binding"]
                                                        options:0];
      FDIC1::Scope scope(v[@"app"], v[@"installation"], @"ios");
      Case(@"absence-is-only-observation-zero-data-loads", [&] {
        Model m(v[@"app"]);
        auto p = m.provider();
        Need(p->observeExisting().phase() == Phase::NoInstallationEvidence &&
             m.discover == 2 && m.loads == 0);
        Reject([&] { p->openBoundInitial(raw); });
        Need(m.loads == 0);
      });
      Case(@"success-empty-array-is-not-notFound", [&] {
        Model m(v[@"app"]);
        m.forceEmptySuccess = true;
        Reject([&] { m.provider()->observeExisting(); });
      });
      for (OSStatus code :
           {errSecInteractionNotAllowed, errSecAuthFailed, errSecNotAvailable,
            errSecDecode, errSecParam, errSecMissingEntitlement})
        Case([NSString
                 stringWithFormat:@"discovery-status-%d-is-blocked", (int)code],
             [&] {
               Model m(v[@"app"]);
               m.discoveryStatus = code;
               Reject([&] { m.provider()->observeExisting(); });
               Need(m.loads == 0);
             });
      for (OSStatus code :
           {errSecItemNotFound, errSecInteractionNotAllowed, errSecAuthFailed})
        Case([NSString
                 stringWithFormat:@"load-status-%d-after-discovery-is-blocked",
                                  (int)code],
             [&] {
               auto m = Complete(v, fixture);
               m->loadStatus = code;
               Reject([&] { m->provider()->observeExisting(); });
             });
      Case(@"ten-attribute-sentinel-before-any-secret-load", [&] {
        auto m = Complete(v, fixture);
        while (m->rows.count < 10)
          m->add([NSString stringWithFormat:@"%@.unknown%lu",
                                            FDIO2::Base(m->app),
                                            (unsigned long)m->rows.count],
                 Hex(fixture[@"aesKey"]));
        Reject([&] { m->provider()->observeExisting(); });
        Need(m->loads == 0);
      });
      Case(@"unknown-role-before-any-secret-load", [&] {
        auto m = Complete(v, fixture);
        m->add([FDIO2::Base(m->app) stringByAppendingString:@".unknown"],
               Hex(fixture[@"aesKey"]));
        Reject([&] { m->provider()->observeExisting(); });
        Need(m->loads == 0);
      });
      Case(@"duplicate-account-rejected", [&] {
        auto m = Complete(v, fixture);
        [m->rows addObject:[m->rows[0] mutableCopy]];
        Reject([&] { m->provider()->observeExisting(); });
        Need(m->loads == 0);
      });
      Case(@"discovery-return-data-protocol-violation", [&] {
        auto m = Complete(v, fixture);
        m->leakDiscoveryData = true;
        Reject([&] { m->provider()->observeExisting(); });
        Need(m->loads == 0);
      });
      for (NSString *attr in @[
             (__bridge id)kSecAttrAccessible,
             (__bridge id)kSecAttrSynchronizable, (__bridge id)kSecAttrService,
             (__bridge id)kSecAttrAccessGroup
           ])
        Case([@"attribute-policy-reject-" stringByAppendingString:attr], [&] {
          auto m = Complete(v, fixture);
          m->rows[0][attr] =
              [attr isEqual:(__bridge id)kSecAttrSynchronizable]
                  ? @YES
                  : ([attr isEqual:(__bridge id)kSecAttrAccessGroup]
                         ? @""
                         : @"wrong");
          Reject([&] { m->provider()->observeExisting(); });
          Need(m->loads == 0);
        });
      Case(@"database-integer-sync-zero-canonicalized", [&] {
        auto m = Complete(v, fixture);
        m->rows[0][(__bridge id)kSecAttrSynchronizable] = @0;
        auto observation = m->provider()->observeExisting();
        Need(observation.phase() == FDIK2::Phase::Completed);
      });
      Case(@"access-control-extra-rejected", [&] {
        auto m = Complete(v, fixture);
        m->rows[0][(__bridge id)kSecAttrAccessControl] = @"synthetic";
        Reject([&] { m->provider()->observeExisting(); });
      });
      Case(@"key-material-length-is-not-32", [&] {
        auto m = Complete(v, fixture);
        m->rows[1][(__bridge id)kSecValueData] =
            [NSMutableData dataWithLength:31];
        Reject([&] { m->provider()->observeExisting(); });
      });
      Case(@"same-account-replacement-AES-cannot-pass-possession", [&] {
        auto m = Complete(v, fixture);
        m->rows[1][(__bridge id)kSecValueData] = Hex(fixture[@"authKey"]);
        Reject([&] { m->provider()->openBoundInitial(raw); });
      });
      Case(@"same-account-replacement-AUTH-cannot-pass-possession", [&] {
        auto m = Complete(v, fixture);
        m->rows[2][(__bridge id)kSecValueData] = Hex(fixture[@"aesKey"]);
        Reject([&] { m->provider()->openBoundInitial(raw); });
      });
      Case(@"between-reads-material-replacement-rejected", [&] {
        auto m = Complete(v, fixture);
        m->before = [](Model &x) {
          if (x.calls == 7)
            x.rows[2][(__bridge id)kSecValueData] =
                [NSMutableData dataWithLength:32];
        };
        Reject([&] { m->provider()->openBoundInitial(raw); });
      });
      Case(@"load-attribute-drift-rejected", [&] {
        auto m = Complete(v, fixture);
        m->before = [](Model &x) {
          if (x.calls == 2)
            x.rows[0][(__bridge id)kSecAttrAccessGroup] = @"OTHER.group";
        };
        Reject([&] { m->provider()->observeExisting(); });
      });
      Case(@"noBOUND-inprogress-cannot-open-initial", [&] {
        auto m = Complete(v, fixture);
        [m->rows removeLastObject];
        [m->rows removeLastObject];
        Need(m->provider()->observeExisting().phase() == Phase::InProgress);
        Reject([&] { m->provider()->openBoundInitial(raw); });
      });
      Case(@"bound-key-missing-not-repaired", [&] {
        auto m = Complete(v, fixture);
        [m->rows removeObjectAtIndex:1];
        NSUInteger n = m->rows.count;
        Reject([&] { m->provider()->observeExisting(); });
        Need(m->rows.count == n);
      });
      Case(@"malformed-input-before-any-SecItem-call", [&] {
        Model m(v[@"app"]);
        Reject([&] { m.provider()->openBoundInitial([NSData data]); });
        Need(m.calls == 0);
      });
      Case(@"frame-tag-corruption", [&] {
        auto m = Complete(v, fixture);
        NSMutableData *b = [raw mutableCopy];
        ((uint8_t *)b.mutableBytes)[b.length - 1] ^= 1;
        Reject([&] { m->provider()->openBoundInitial(b); });
      });
      Case(@"descriptor-cross-platform-rejected", [&] {
        Reject([&] {
          FDIB2::Decode(
              raw, FDIC1::Scope(v[@"app"], v[@"installation"], @"android"));
        });
      });
      Case(@"all-truncations-rejected", [&] {
        for (NSUInteger i = 0; i < raw.length; i++)
          Reject([&] {
            FDIB2::Decode([raw subdataWithRange:NSMakeRange(0, i)], scope);
          });
      });
      Case(@"trailing-byte-rejected", [&] {
        NSMutableData *d = [raw mutableCopy];
        uint8_t z = 0;
        [d appendBytes:&z length:1];
        Reject([&] { FDIB2::Decode(d, scope); });
      });
      Case(@"max-plus-one-rejected", [&] {
        Reject([&] { FDIB2::Preflight([NSMutableData dataWithLength:16385]); });
      });
      Case(@"new-native-owner-cold-load-no-create", [&] {
        auto one = Complete(v, fixture);
        auto a = one->provider()->openBoundInitial(raw);
        auto two = std::make_shared<Model>(v[@"app"]);
        two->rows = [one->rows mutableCopy];
        Need([a->canonicalBytes()
            isEqual:two->provider()->openBoundInitial(raw)->canonicalBytes()]);
        Need(two->rows.count == 5 && two->loads == 15);
      });
      Case(@"private-result-defensive-copies", [&] {
        auto m = Complete(v, fixture);
        NSMutableData *input = [raw mutableCopy];
        auto c = m->provider()->openBoundInitial(input);
        memset(input.mutableBytes, 0, input.length);
        NSMutableDictionary *ledger = [c->ledger() mutableCopy];
        ledger[@"version"] = @2;
        Need([c->ledger()[@"version"] isEqual:@1]);
        Need([c->canonicalBytes()
            isEqual:[v[@"empty"] dataUsingEncoding:NSUTF8StringEncoding]]);
      });
      Case(@"bad-HMAC-even-when-OS-BOUND-digest-matches", [&] {
        auto m = Complete(v, fixture);
        NSMutableData *bad = [raw mutableCopy];
        ((uint8_t *)bad.mutableBytes)[bad.length - 1] ^= 1;
        NSString *b = FDIO2::Base(m->app), *hash = FDIB2::Hash(bad);
        m->rows[3][(__bridge id)kSecAttrAccount] =
            [b stringByAppendingFormat:@".bound.%@", hash];
        m->rows[4][(__bridge id)kSecAttrAccount] =
            [b stringByAppendingFormat:@".complete.%@", hash];
        Reject([&] { m->provider()->openBoundInitial(bad); });
      });
      Case(@"real-AEAD-and-HMAC-valid-nonempty-genesis-rejected", [&] {
        auto m = Complete(v, fixture);
        NSMutableDictionary *ledger = [[NSJSONSerialization
            JSONObjectWithData:[v[@"empty"]
                                   dataUsingEncoding:NSUTF8StringEncoding]
                       options:0
                         error:nil] mutableCopy];
        ledger[@"timeFloor"] = @1;
        NSData *frame =
            FDIE1::SealActive(ledger, scope, Hex(fixture[@"aesKey"]));
        NSData *unsignedRaw =
            FDIB2::Encode(scope, frame, [NSMutableData dataWithLength:32]);
        NSData *input = FDIB2::Decode(unsignedRaw, scope)->possessionInput();
        NSData *key = Hex(fixture[@"authKey"]);
        uint8_t tag[32];
        CCHmac(kCCHmacAlgSHA256, key.bytes, key.length, input.bytes,
               input.length, tag);
        NSData *bad =
            FDIB2::Encode(scope, frame, [NSData dataWithBytes:tag length:32]);
        NSString *b = FDIO2::Base(m->app), *hash = FDIB2::Hash(bad);
        m->rows[3][(__bridge id)kSecAttrAccount] =
            [b stringByAppendingFormat:@".bound.%@", hash];
        m->rows[4][(__bridge id)kSecAttrAccount] =
            [b stringByAppendingFormat:@".complete.%@", hash];
        Reject([&] { m->provider()->openBoundInitial(bad); });
      });
      Case(@"head-prefix-order-and-real-HMAC-ready", [&] {
        auto m = Complete(v, fixture);
        NSString *b = FDIO2::Base(m->app);
        NSData *k = Hex(fixture[@"authKey"]);
        m->add([b stringByAppendingFormat:@".head-intent.%@.%@",
                                          v[@"installation"], v[@"frameHash"]],
               k);
        Need(m->provider()->observeHeadsExisting()->stage() ==
             HeadStage::SeedIntent);
        AddHead(*m, v, 1, v[@"frameHash"]);
        Need(m->provider()->observeHeadsExisting()->stage() ==
             HeadStage::SeedHead);
        m->add([b stringByAppendingFormat:@".head-ready.%@", v[@"frameHash"]],
               k);
        auto h = m->provider()->observeHeadsExisting();
        Need(h->stage() == HeadStage::ReadySingle && h->heads().size() == 1);
        AddHead(*m, v, 2,
                @"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
                @"aaa");
        Need(m->provider()->observeHeadsExisting()->stage() ==
             HeadStage::ReadyPair);
      });
      Case(@"head-before-complete-rejected", [&] {
        auto m = Complete(v, fixture);
        [m->rows removeLastObject];
        m->add([FDIO2::Base(m->app)
                   stringByAppendingFormat:@".head-intent.%@.%@",
                                           v[@"installation"], v[@"frameHash"]],
               Hex(fixture[@"authKey"]));
        Reject([&] { m->provider()->observeHeadsExisting(); });
      });
      Case(@"head-ready-no-head-rejected", [&] {
        auto m = Complete(v, fixture);
        NSString *b = FDIO2::Base(m->app);
        m->add([b stringByAppendingFormat:@".head-intent.%@.%@",
                                          v[@"installation"], v[@"frameHash"]],
               Hex(fixture[@"authKey"]));
        m->add([b stringByAppendingFormat:@".head-ready.%@", v[@"frameHash"]],
               Hex(fixture[@"authKey"]));
        Reject([&] { m->provider()->observeHeadsExisting(); });
      });
      const NSUInteger baseCaseCount = passed.count;
      Need(baseCaseCount == 50);
      if (argc == 3) RunAttributePolicyCases(vs[0], fixture);
      const NSUInteger policyCaseCount = passed.count - baseCaseCount;
      Need(policyCaseCount == (argc == 3 ? 61 : 0));
      Need(forbiddenSecItemCalls == 0 && forbiddenRandomCalls == 0);
      NSDictionary *out = @{
        @"passed" : @(passed.count),
        @"baseCaseCount" : @(baseCaseCount),
        @"attributePolicyCaseCount" : @(policyCaseCount),
        @"forbiddenSecItemCalls" : @(forbiddenSecItemCalls),
        @"forbiddenRandomCalls" : @(forbiddenRandomCalls),
        @"cases" : passed,
        @"realKeychainExecuted" : @NO,
        @"deviceExecuted" : @NO,
        @"hostCryptoKitAndHMAC" : @YES,
        @"bootstrapAuthorityGranted" : @NO
      };
      NSData *outData =
          [NSJSONSerialization dataWithJSONObject:out
                                          options:NSJSONWritingPrettyPrinted
                                            error:nil];
      Need([outData writeToFile:[NSString stringWithUTF8String:argv[2]]
                     atomically:YES]);
      printf("PASS %lu named actual-class/port cases; no Keychain/device\n",
             (unsigned long)passed.count);
      return 0;
    } @catch (NSException *e) {
      fprintf(stderr, "HOST_FAIL %s %s\n", e.name.UTF8String,
              e.reason.UTF8String);
      return 1;
    }
  }
}
