#import "FoundationDeepLinkInboxPreparedCryptoV1.h"
#import <CommonCrypto/CommonDigest.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <set>
#include <string>
using FDIPC3::Error;
using FDIPC3::ErrorCode;
static unsigned keyTouches = 0;
@interface UnreadablePreparedKey : NSData
@end
@implementation UnreadablePreparedKey
- (NSUInteger)length {
  ++keyTouches;
  @throw [NSException exceptionWithName:@"SentinelKey"
                                 reason:@"NO_READ"
                               userInfo:nil];
}
- (const void *)bytes {
  ++keyTouches;
  @throw [NSException exceptionWithName:@"SentinelKey"
                                 reason:@"NO_READ"
                               userInfo:nil];
}
@end
static void Check(bool b) {
  if (!b) {
    std::fprintf(stderr, "HOST_ASSERTION_FAILED\n");
    std::exit(2);
  }
}
static NSData *Unbase(NSString *s) {
  return [[NSData alloc] initWithBase64EncodedString:s options:0];
}
static NSString *Base(NSData *d) {
  return [d base64EncodedStringWithOptions:0];
}
static NSData *Hex(NSString *s) {
  NSMutableData *d = [NSMutableData new];
  for (NSUInteger n = 0; n < s.length; n += 2) {
    unsigned x = 0;
    Check(std::sscanf([[s substringWithRange:NSMakeRange(n, 2)] UTF8String],
                      "%02x", &x) == 1);
    uint8_t b = (uint8_t)x;
    [d appendBytes:&b length:1];
  }
  return [d copy];
}
static NSString *Hash(NSData *d) {
  uint8_t h[32];
  CC_SHA256(d.bytes, (CC_LONG)d.length, h);
  NSMutableString *s = [NSMutableString new];
  for (auto b : h)
    [s appendFormat:@"%02x", b];
  return [s copy];
}
static FDIC1::Scope Scope(NSDictionary *d) {
  return FDIC1::Scope(d[@"appId"], d[@"inboxInstallation"], d[@"platform"]);
}
static ErrorCode Code(NSString *s) {
  if ([s isEqual:@"E_INBOX_CAPACITY"])
    return ErrorCode::Capacity;
  if ([s isEqual:@"E_INBOX_AUTHENTICATION"])
    return ErrorCode::Authentication;
  Check([s isEqual:@"E_INVALID_REQUEST"]);
  return ErrorCode::InvalidRequest;
}
int main(int argc, char **argv) {
  @autoreleasepool {
    Check(argc == 3);
    NSDictionary *g = [NSJSONSerialization
        JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])]
                   options:0
                     error:nil];
    Check(g != nil);
    NSData *k = Hex(g[@"keyHex"]);
    Check(k.length == 32);
    NSMutableArray *names = [NSMutableArray new],
                   *random = [NSMutableArray new];
    std::set<std::string> unique;
    auto pass = [&](NSString *n, const std::function<void()> &f) {
      Check(unique.insert(n.UTF8String).second);
      @try {
        try {
          f();
        } catch (const Error &e) {
          std::fprintf(stderr, "UNEXPECTED %s %s\n", n.UTF8String, e.what());
          std::exit(3);
        } catch (...) {
          std::fprintf(stderr, "UNEXPECTED_CPP %s\n", n.UTF8String);
          std::exit(4);
        }
      } @catch (NSException *e) {
        std::fprintf(stderr, "UNEXPECTED_OBJC %s %s\n", n.UTF8String,
                     e.name.UTF8String);
        std::exit(5);
      }
      [names addObject:n];
    };
    auto reject = [&](NSString *n, ErrorCode c,
                      const std::function<void()> &f) {
      pass(n, [&] {
        bool hit = false;
        try {
          f();
        } catch (const Error &e) {
          hit = true;
          Check(e.code() == c);
          Check(std::string(e.what()) == std::string(Error(c).what()));
        }
        Check(hit);
      });
    };
    for (NSDictionary *v in g[@"positives"]) {
      @autoreleasepool {
        auto s = Scope(v[@"scope"]);
        NSData *frame = Unbase(v[@"frameBase64"]),
               *plain = Unbase(v[@"plainBase64"]);
        NSString *id = v[@"id"];
        pass([@"golden-authenticated-" stringByAppendingString:id], [&] {
          auto b = FDIPC3::Decode(plain, s);
          Check(b->beforeVersion() ==
                    [v[@"beforeVersion"] unsignedLongLongValue] &&
                b->afterVersion() ==
                    [v[@"afterVersion"] unsignedLongLongValue]);
          Check([b->transactionId() isEqual:v[@"transactionId"]]);
          Check([FDIPC3::Encode(s, b->transactionId(), b->beforeVersion(),
                                b->afterVersion(), b->beforeFrame(),
                                b->candidateFrame()) isEqual:plain]);
          Check([b->description()
              isEqual:@"PreparedStructure(private-not-authenticated)"]);
          auto a = FDIPE3::OpenPrepared(frame, s, k);
          Check([a->frameHash() isEqual:Hash(frame)]);
          Check([a->beforeFrame() isEqual:b->beforeFrame()] &&
                [a->candidateFrame() isEqual:b->candidateFrame()]);
          Check([Hash(a->beforeCanonicalBytes())
                    isEqual:v[@"beforePlainSha256"]] &&
                [Hash(a->candidateCanonicalBytes())
                    isEqual:v[@"candidatePlainSha256"]]);
          Check([a->candidateLedger()[@"records"] count] ==
                [v[@"records"] unsignedLongLongValue]);
          Check([a->description()
              isEqual:@"PreparedCandidate(private-not-current)"]);
        });
        pass([@"native-random-seal-" stringByAppendingString:id], [&] {
          auto b = FDIPC3::Decode(plain, s);
          NSData *out = FDIPE3::SealPrepared(
              b->beforeFrame(), b->candidateFrame(), s, b->transactionId(), k);
          auto c = FDIPE3::OpenPrepared(out, s, k);
          Check([c->beforeFrame() isEqual:b->beforeFrame()] &&
                [c->candidateFrame() isEqual:b->candidateFrame()]);
          Check(out.length == plain.length + 38);
          [random addObject:@{
            @"id" : id,
            @"scope" : v[@"scope"],
            @"frameBase64" : Base(out),
            @"plainBase64" : Base(plain)
          }];
        });
        if ([id isEqual:@"real-exact-maximum-dual-ledger"]) {
          pass(@"real-maximum-complete-canonical-dual-ledger", [&] {
            auto c = FDIPE3::OpenPrepared(frame, s, k);
            Check(c->beforeCanonicalBytes().length == 524288 &&
                  c->candidateCanonicalBytes().length == 524288);
            Check(c->beforeFrame().length == 524326 &&
                  c->candidateFrame().length == 524326);
            Check(plain.length == 1049076 && frame.length == 1049114);
            Check([c->candidateLedger()[@"records"] count] == 32);
          });
        }
      }
    }
    for (NSDictionary *v in g[@"negatives"]) {
      @autoreleasepool {
        reject([@"authenticated-negative-" stringByAppendingString:v[@"id"]],
               Code(v[@"error"]), [&] {
                 FDIPE3::OpenPrepared(Unbase(v[@"frameBase64"]),
                                      Scope(v[@"scope"]), k);
               });
      }
    }
    NSDictionary *v = g[@"positives"][0];
    auto s = Scope(v[@"scope"]);
    NSData *frame = Unbase(v[@"frameBase64"]),
           *plain = Unbase(v[@"plainBase64"]);
    auto structure = FDIPC3::Decode(plain, s);
    NSData *before = structure->beforeFrame(),
           *after = structure->candidateFrame();
    for (NSUInteger n = 0; n < frame.length; n++) {
      NSMutableData *m = [frame mutableCopy];
      ((uint8_t *)m.mutableBytes)[n] ^= 1;
      reject([NSString stringWithFormat:@"outer-every-byte-tamper-%lu",
                                        (unsigned long)n],
             n < 10 ? ErrorCode::InvalidRequest : ErrorCode::Authentication,
             [&] { FDIPE3::OpenPrepared(m, s, k); });
    }
    for (NSUInteger n = 0; n < plain.length; n++) {
      reject([NSString stringWithFormat:@"body-every-truncation-%lu",
                                        (unsigned long)n],
             ErrorCode::InvalidRequest, [&] {
               FDIPC3::Decode([plain subdataWithRange:NSMakeRange(0, n)], s);
             });
    }
    reject(@"prepared-wrong-key", ErrorCode::Authentication, [&] {
      FDIPE3::OpenPrepared(frame, s,
                           [NSData dataWithBytes:std::string(32, 'z').data()
                                          length:32]);
    });
    reject(@"prepared-invalid-key-size", ErrorCode::Authentication, [&] {
      FDIPE3::OpenPrepared(frame, s, [NSData dataWithBytes:"x" length:1]);
    });
    reject(@"active-is-not-prepared", ErrorCode::InvalidRequest,
           [&] { FDIPE3::OpenPrepared(before, s, k); });
    pass(@"prepared-is-not-active", [&] {
      bool hit = false;
      @try {
        FDIE1::OpenActive(frame, s, k);
      } @catch (NSException *e) {
        hit = [e.reason isEqual:@"E_INVALID_REQUEST"];
      }
      Check(hit);
    });
    UnreadablePreparedKey *sentinel = [UnreadablePreparedKey new];
    auto prekey = [&](NSString *n, ErrorCode c,
                      const std::function<void()> &f) {
      reject(n, c, [&] {
        unsigned old = keyTouches;
        try {
          f();
        } catch (...) {
          Check(keyTouches == old);
          throw;
        }
        Check(keyTouches == old);
      });
    };
    prekey(@"scope-foreign-platform-before-key", ErrorCode::InvalidRequest,
           [&] {
             FDIPE3::OpenPrepared(
                 frame, FDIC1::Scope(s.appId, s.installation, @"android"),
                 sentinel);
           });
    prekey(@"transaction-invalid-before-key", ErrorCode::InvalidRequest,
           [&] { FDIPE3::SealPrepared(before, after, s, @"BAD", sentinel); });
    prekey(@"seal-before-shape-before-key", ErrorCode::InvalidRequest, [&] {
      FDIPE3::SealPrepared([NSData data], after, s, structure->transactionId(),
                           sentinel);
    });
    prekey(@"seal-candidate-shape-before-key", ErrorCode::InvalidRequest, [&] {
      FDIPE3::SealPrepared(before, [NSData data], s, structure->transactionId(),
                           sentinel);
    });
    prekey(@"open-header-before-key", ErrorCode::InvalidRequest,
           [&] { FDIPE3::OpenPrepared([NSData data], s, sentinel); });
    prekey(@"open-overcap-before-key", ErrorCode::Capacity, [&] {
      FDIPE3::OpenPrepared(
          [NSMutableData dataWithLength:FDIPE3::MaxFrameBytes + 1], s,
          sentinel);
    });
    prekey(@"active-overcap-before-key", ErrorCode::Capacity, [&] {
      FDIPE3::SealPrepared(
          before, [NSMutableData dataWithLength:FDIPC3::MaxActiveBytes + 1], s,
          structure->transactionId(), sentinel);
    });
    pass(@"structural-dummy-frame-never-authenticated", [&] {
      NSMutableData *d = [NSMutableData dataWithLength:39];
      std::memcpy(d.mutableBytes, "FDIB\1\1\0\0\0\35", 10);
      NSData *b = FDIPC3::Encode(s, structure->transactionId(), 1, 2, d, d);
      auto c = FDIPC3::Decode(b, s);
      Check(c->beforeFrame().length == 39 &&
            [c->description()
                isEqual:@"PreparedStructure(private-not-authenticated)"]);
    });
    reject(@"structural-dummy-cannot-seal", ErrorCode::Authentication, [&] {
      NSMutableData *d = [NSMutableData dataWithLength:39];
      std::memcpy(d.mutableBytes, "FDIB\1\1\0\0\0\35", 10);
      FDIPE3::SealPrepared(d, d, s, structure->transactionId(), k);
    });
    for (auto pair : {std::pair<uint64_t, uint64_t>{0, 1},
                      {1, 1},
                      {FDIC1::Max, FDIC1::Max},
                      {FDIC1::Max + 1, FDIC1::Max + 2}}) {
      reject([NSString stringWithFormat:@"encode-version-%llu-%llu",
                                        (unsigned long long)pair.first,
                                        (unsigned long long)pair.second],
             ErrorCode::InvalidRequest, [&] {
               FDIPC3::Encode(s, structure->transactionId(), pair.first,
                              pair.second, before, after);
             });
    }
    pass(@"immutable-input-and-candidate-snapshots", [&] {
      NSMutableData *b = [before mutableCopy], *a = [after mutableCopy],
                    *key = [k mutableCopy];
      NSData *out =
          FDIPE3::SealPrepared(b, a, s, structure->transactionId(), key);
      auto c = FDIPE3::OpenPrepared(out, s, key);
      memset(b.mutableBytes, 0, b.length);
      memset(a.mutableBytes, 0, a.length);
      memset(key.mutableBytes, 0, key.length);
      Check([c->beforeFrame() isEqual:before] &&
            [c->candidateFrame() isEqual:after]);
      NSMutableData *clear = [c->candidateCanonicalBytes() mutableCopy];
      memset(clear.mutableBytes, 0, clear.length);
      Check(c->candidateCanonicalBytes().length > 0 &&
            [Hash(c->candidateCanonicalBytes())
                isEqual:v[@"candidatePlainSha256"]]);
      NSMutableDictionary *ledger = [c->candidateLedger() mutableCopy];
      ledger[@"version"] = @99;
      Check(FDIC1::UInt(c->candidateLedger()[@"version"]) == 2);
    });
    pass(@"native-random-64-unique-nonce-samples", [&] {
      NSMutableSet *nonces = [NSMutableSet new];
      for (unsigned i = 0; i < 64; i++) {
        NSData *out = FDIPE3::SealPrepared(before, after, s,
                                           structure->transactionId(), k);
        [nonces addObject:[out subdataWithRange:NSMakeRange(10, 12)]];
      }
      Check(nonces.count == 64);
    });
    NSDictionary *out = @{
      @"passed" : @(names.count),
      @"cases" : names,
      @"randomFrames" : random,
      @"keyTouchesDuringPreflightNegatives" : @(keyTouches),
      @"realKeychain" : @NO,
      @"iOSSDK" : @NO,
      @"device" : @NO,
      @"authorityGranted" : @NO,
      @"realHostCryptoKit" : @YES
    };
    NSError *error = nil;
    NSData *encoded =
        [NSJSONSerialization dataWithJSONObject:out
                                        options:NSJSONWritingPrettyPrinted
                                          error:&error];
    Check(encoded != nil && error == nil &&
          [encoded writeToFile:@(argv[2]) atomically:NO]);
    std::printf("native-prepared-checks=%lu\n", (unsigned long)names.count);
    return 0;
  }
}
