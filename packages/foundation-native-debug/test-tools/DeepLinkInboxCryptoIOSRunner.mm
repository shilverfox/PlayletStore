#import "FoundationDeepLinkInboxCryptoV1.h"
#import "InboxCrypto-Swift.h"
#import <Foundation/Foundation.h>
#include <cstdio>
#include <functional>
#include <set>
#include <string>
using namespace FDIE1;
static NSMutableArray *cases, *randomFrames;
static NSString *currentCase;
static int keyReads = 0;
@interface UnreadableInboxKey : NSData
@end
@implementation UnreadableInboxKey
- (NSUInteger)length {
  ++keyReads;
  @throw [NSException exceptionWithName:@"PRIVATE_KEY_SENTINEL"
                                 reason:@"DO_NOT_LEAK_KEY"
                               userInfo:@{@"private" : @YES}];
}
- (const void *)bytes {
  ++keyReads;
  @throw [NSException exceptionWithName:@"PRIVATE_KEY_SENTINEL"
                                 reason:@"DO_NOT_LEAK_KEY"
                               userInfo:nil];
}
@end
static void ck(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:@"TestFailure"
                                   reason:@"assertion failed"
                                 userInfo:nil];
}
static void pass(NSString *name, std::function<void()> f) {
  currentCase = name;
  f();
  [cases addObject:name];
}
static void rejects(NSString *code, std::function<void()> f) {
  BOOL caught = NO;
  @try {
    f();
  } @catch (NSException *e) {
    caught = YES;
    ck([e.name isEqual:@"FoundationDeepLinkInboxCryptoV1"] &&
       [e.reason isEqual:code] && e.userInfo == nil);
  }
  ck(caught);
}
static NSData *b64(NSString *s) {
  return [[NSData alloc] initWithBase64EncodedString:s options:0];
}
static FDIC1::Scope scope(NSDictionary *v) {
  return FDIC1::Scope(v[@"appId"], v[@"inboxInstallation"], v[@"platform"]);
}
static NSData *hex(NSString *s) {
  NSMutableData *d = [NSMutableData data];
  for (NSUInteger i = 0; i < s.length; i += 2) {
    unsigned x = 0;
    sscanf([[s substringWithRange:NSMakeRange(i, 2)] UTF8String], "%2x", &x);
    uint8_t c = x;
    [d appendBytes:&c length:1];
  }
  return d;
}
static NSDictionary *json(NSData *d) {
  return [NSJSONSerialization JSONObjectWithData:d
                                         options:NSJSONReadingMutableContainers
                                           error:nil];
}
int main(int argc, char **argv) {
  @autoreleasepool {
    @try {
      ck(argc == 3);
      cases = [NSMutableArray new];
      randomFrames = [NSMutableArray new];
      NSDictionary *g = json([NSData dataWithContentsOfFile:@(argv[1])]);
      NSData *key = hex(g[@"keyHex"]);
      UnreadableInboxKey *sentinel = [UnreadableInboxKey new];
      NSDictionary *empty = nil;
      NSData *emptyFrame = nil;
      FDIC1::Scope emptyScope(@"x", @"11111111-1111-4111-8111-111111111111",
                              @"ios");
      for (NSDictionary *v in g[@"positives"]) {
        auto s = scope(v[@"scope"]);
        NSData *f = b64(v[@"frameBase64"]), *expected = b64(v[@"plainBase64"]);
        NSString *name = v[@"id"];
        if ([s.platform isEqual:@"android"]) {
          pass(
              [@"foreign-positive-scope-pre-key:" stringByAppendingString:name],
              [&] {
                int n = keyReads;
                rejects(@"E_INVALID_REQUEST",
                        [&] { OpenActive(f, s, sentinel); });
                ck(n == keyReads);
              });
          continue;
        }
        pass([@"golden-open:" stringByAppendingString:name], [&] {
          auto c = OpenActive(f, s, key);
          ck([c->canonicalBytes() isEqual:expected] &&
             [c->frameHash() isEqual:v[@"frameSha256"]] &&
             [c->description() isEqual:@"CryptoCandidate(private)"]);
          ck([FDIC1::Encode(c->ledger(), s) isEqual:expected]);
        });
        pass([@"random-seal-open:" stringByAppendingString:name], [&] {
          NSDictionary *ledger = FDIC1::Decode(expected, s);
          NSData *a = SealActive(ledger, s, key),
                 *b = SealActive(ledger, s, key);
          ck(![a isEqual:b]);
          ck(a.length == expected.length + 38 && b.length == a.length);
          ck([OpenActive(a, s, key)->canonicalBytes() isEqual:expected]);
          ck([OpenActive(b, s, key)->canonicalBytes() isEqual:expected]);
          [randomFrames addObject:@{
            @"id" : name,
            @"scope" : v[@"scope"],
            @"plainBase64" : [expected base64EncodedStringWithOptions:0],
            @"frameBase64" : [a base64EncodedStringWithOptions:0]
          }];
        });
        if ([name isEqual:@"ios-empty"]) {
          empty = FDIC1::Decode(expected, s);
          emptyFrame = f;
          emptyScope = s;
        }
      }
      ck(empty != nil);
      for (NSDictionary *v in g[@"negatives"]) {
        auto s = scope(v[@"scope"]);
        NSData *f = b64(v[@"frameBase64"]);
        NSString *name = v[@"id"];
        if ([s.platform isEqual:@"android"]) {
          pass(
              [@"foreign-negative-scope-pre-key:" stringByAppendingString:name],
              [&] {
                int n = keyReads;
                rejects(@"E_INVALID_REQUEST",
                        [&] { OpenActive(f, s, sentinel); });
                ck(keyReads == n);
              });
          continue;
        }
        NSString *code = [name containsString:@"plus1"] ? @"E_INBOX_CAPACITY"
                                                        : @"E_INVALID_REQUEST";
        pass([@"authenticated-strict-payload:" stringByAppendingString:name],
             [&] { rejects(code, [&] { OpenActive(f, s, key); }); });
        if ([name containsString:@"plus1"])
          pass(@"max-plus-one-seal-pre-key", [&] {
            int n = keyReads;
            rejects(@"E_INBOX_CAPACITY", [&] {
              NSError *e = nil;
              NSData *plain = [FDIInboxCryptoKitV1
                  openActive:[f subdataWithRange:NSMakeRange(10, f.length - 10)]
                         key:key
                         aad:hex(v[@"aadHex"])
                       error:&e];
              ck(plain != nil && e == nil);
              SealActive(json(plain), s, sentinel);
            });
            ck(keyReads == n);
          });
      }
      for (NSUInteger i = 10; i < emptyFrame.length; i++)
        pass([NSString
                 stringWithFormat:@"AEAD-byte-tamper:%lu", (unsigned long)i],
             [&] {
               NSMutableData *m = [emptyFrame mutableCopy];
               ((uint8_t *)m.mutableBytes)[i] ^= 1;
               rejects(@"E_INBOX_AUTHENTICATION",
                       [&] { OpenActive(m, emptyScope, key); });
             });
      for (NSUInteger i = 0; i < 6; i++)
        pass([NSString
                 stringWithFormat:@"header-byte-pre-key:%lu", (unsigned long)i],
             [&] {
               NSMutableData *m = [emptyFrame mutableCopy];
               ((uint8_t *)m.mutableBytes)[i] ^= 1;
               int n = keyReads;
               rejects(@"E_INVALID_REQUEST",
                       [&] { OpenActive(m, emptyScope, sentinel); });
               ck(keyReads == n);
             });
      for (uint32_t n : {0U, 1U, 28U, 0x80000000U, 0xffffffffU, 524317U})
        pass([NSString
                 stringWithFormat:@"unsigned-declared-length-pre-key:%u", n],
             [&] {
               NSMutableData *m = [emptyFrame mutableCopy];
               uint8_t *p = (uint8_t *)m.mutableBytes;
               p[6] = n >> 24;
               p[7] = n >> 16;
               p[8] = n >> 8;
               p[9] = n;
               int calls = keyReads;
               rejects(@"E_INVALID_REQUEST",
                       [&] { OpenActive(m, emptyScope, sentinel); });
               ck(calls == keyReads);
             });
      for (NSUInteger n : {0UL, 1UL, 9UL, 10UL, 38UL})
        pass([NSString
                 stringWithFormat:@"truncated-pre-key:%lu", (unsigned long)n],
             [&] {
               int reads = keyReads;
               rejects(@"E_INVALID_REQUEST", [&] {
                 OpenActive([emptyFrame subdataWithRange:NSMakeRange(0, n)],
                            emptyScope, sentinel);
               });
               ck(reads == keyReads);
             });
      pass(@"trailing-frame-pre-key", [&] {
        NSMutableData *m = [emptyFrame mutableCopy];
        [m appendBytes:"x" length:1];
        int n = keyReads;
        rejects(@"E_INVALID_REQUEST",
                [&] { OpenActive(m, emptyScope, sentinel); });
        ck(keyReads == n);
      });
      pass(@"oversize-frame-pre-key", [&] {
        int n = keyReads;
        rejects(@"E_INBOX_CAPACITY", [&] {
          OpenActive([NSMutableData dataWithLength:MaxFrameBytes + 1],
                     emptyScope, sentinel);
        });
        ck(keyReads == n);
      });
      pass(@"non-data-frame-pre-key", [&] {
        int n = keyReads;
        rejects(@"E_INVALID_REQUEST", [&] {
          OpenActive((NSData *)NSNull.null, emptyScope, sentinel);
        });
        ck(keyReads == n);
      });
      pass(@"throwing-data-frame-opaque", [&] {
        rejects(@"E_INVALID_REQUEST",
                [&] { OpenActive(sentinel, emptyScope, key); });
      });
      for (NSString *which in
           @[ @"bad-app", @"bad-iid", @"foreign-platform", @"nil-app" ])
        pass([@"invalid-scope-pre-key:" stringByAppendingString:which], [&] {
          auto s = emptyScope;
          if ([which isEqual:@"bad-app"])
            s.appId = @"bad app";
          if ([which isEqual:@"bad-iid"])
            s.installation = @"BAD";
          if ([which isEqual:@"foreign-platform"])
            s.platform = @"android";
          if ([which isEqual:@"nil-app"])
            s.appId = nil;
          int n = keyReads;
          rejects(@"E_INVALID_REQUEST",
                  [&] { OpenActive(emptyFrame, s, sentinel); });
          rejects(@"E_INVALID_REQUEST",
                  [&] { SealActive(empty, s, sentinel); });
          ck(n == keyReads);
        });
      for (NSString *which in @[ @"app", @"iid" ])
        pass([@"valid-different-AAD:" stringByAppendingString:which], [&] {
          auto s = emptyScope;
          if ([which isEqual:@"app"])
            s.appId = @"different.app";
          else
            s.installation = @"22222222-2222-4222-8222-222222222222";
          rejects(@"E_INBOX_AUTHENTICATION",
                  [&] { OpenActive(emptyFrame, s, key); });
        });
      for (NSUInteger n : {0UL, 1UL, 16UL, 24UL, 31UL, 33UL, 64UL})
        pass([NSString stringWithFormat:@"key-must-be32:%lu", (unsigned long)n],
             [&] {
               NSData *bad = [NSMutableData dataWithLength:n];
               rejects(@"E_INBOX_AUTHENTICATION",
                       [&] { OpenActive(emptyFrame, emptyScope, bad); });
               rejects(@"E_INBOX_AUTHENTICATION",
                       [&] { SealActive(empty, emptyScope, bad); });
             });
      pass(@"wrong-32-byte-key-auth", [&] {
        rejects(@"E_INBOX_AUTHENTICATION", [&] {
          OpenActive(emptyFrame, emptyScope, [NSMutableData dataWithLength:32]);
        });
      });
      pass(@"key-nil-opaque", [&] {
        rejects(@"E_INBOX_AUTHENTICATION",
                [&] { OpenActive(emptyFrame, emptyScope, nil); });
      });
      pass(@"key-sentinel-actually-observed-and-opaque", [&] {
        int n = keyReads;
        rejects(@"E_INBOX_AUTHENTICATION",
                [&] { OpenActive(emptyFrame, emptyScope, sentinel); });
        ck(keyReads > n);
        n = keyReads;
        rejects(@"E_INBOX_AUTHENTICATION",
                [&] { SealActive(empty, emptyScope, sentinel); });
        ck(keyReads > n);
      });
      for (NSString *which in
           @[ @"nil", @"unknown", @"wrong-purpose", @"fraction", @"boolean" ])
        pass([@"bad-ledger-seal-pre-key:" stringByAppendingString:which], [&] {
          NSMutableDictionary *v = [empty mutableCopy];
          if ([which isEqual:@"unknown"])
            v[@"unknown"] = @1;
          if ([which isEqual:@"wrong-purpose"])
            v[@"purpose"] = @"native-deep-link-inbox-active-v1";
          if ([which isEqual:@"fraction"])
            v[@"timeFloor"] = @1.25;
          if ([which isEqual:@"boolean"])
            v[@"version"] = @YES;
          int n = keyReads;
          rejects(@"E_INVALID_REQUEST", [&] {
            SealActive([which isEqual:@"nil"] ? nil : v, emptyScope, sentinel);
          });
          ck(keyReads == n);
        });
      pass(@"defensive-frame-scope-ledger-bytes", [&] {
        NSMutableData *m = [emptyFrame mutableCopy];
        auto s = emptyScope;
        auto c = OpenActive(m, s, key);
        NSData *before = c->canonicalBytes();
        NSString *hash = c->frameHash();
        memset(m.mutableBytes, 0, m.length);
        s.appId = @"changed.app";
        NSMutableDictionary *returned = (NSMutableDictionary *)c->ledger();
        returned[@"appId"] = @"changed.app";
        NSMutableData *b = [c->canonicalBytes() mutableCopy];
        memset(b.mutableBytes, 0, b.length);
        ck([c->canonicalBytes() isEqual:before] &&
           [c->frameHash() isEqual:hash] &&
           [c->ledger()[@"appId"] isEqual:emptyScope.appId]);
      });
      pass(@"mutable-input-key-and-ledger-not-retained", [&] {
        NSMutableDictionary *v = [empty mutableCopy];
        NSMutableData *k = [key mutableCopy];
        NSData *f = SealActive(v, emptyScope, k);
        memset(k.mutableBytes, 0, k.length);
        v[@"purpose"] = @"changed";
        ck([OpenActive(f, emptyScope, key)->canonicalBytes()
            isEqual:FDIC1::Encode(empty, emptyScope)]);
      });
      pass(@"64-random-nonce-samples-no-repeat-not-randomness-proof", [&] {
        NSMutableSet *seen = [NSMutableSet new];
        for (int i = 0; i < 64; i++) {
          NSData *f = SealActive(empty, emptyScope, key);
          NSData *nonce = [f subdataWithRange:NSMakeRange(10, 12)];
          ck(![seen containsObject:nonce]);
          [seen addObject:nonce];
          ck([OpenActive(f, emptyScope, key)->canonicalBytes()
              isEqual:FDIC1::Encode(empty, emptyScope)]);
        }
      });
      ck([NSSet setWithArray:cases].count == cases.count);
      NSDictionary *result = @{
        @"passed" : @(cases.count),
        @"cases" : cases,
        @"randomFrames" : randomFrames,
        @"nativePlatform" : @"macOS CryptoKit",
        @"iOSKeychainExecuted" : @NO,
        @"deviceExecuted" : @NO,
        @"authorityGranted" : @NO,
        @"oldCompleteCodecUsed" : @YES
      };
      NSData *out =
          [NSJSONSerialization dataWithJSONObject:result
                                          options:NSJSONWritingPrettyPrinted
                                            error:nil];
      ck([out writeToFile:@(argv[2]) atomically:YES]);
      printf("%s\n",
             [[NSString alloc]
                 initWithData:[NSJSONSerialization dataWithJSONObject:@{
                   @"passed" : @(cases.count),
                   @"output" : @(argv[2])
                 }
                                                              options:0
                                                                error:nil]
                     encoding:NSUTF8StringEncoding]
                 .UTF8String);
      return 0;
    } @catch (NSException *e) {
      fprintf(stderr, "native harness failure %s case=%s\n", e.name.UTF8String,
              currentCase.UTF8String);
      return 1;
    }
  }
}
