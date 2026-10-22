#import <Foundation/Foundation.h>
#import <CommonCrypto/CommonDigest.h>
#import "FoundationDeepLinkIngressReducerV1.h"
#include <functional>
namespace C = FDIC1;
namespace R = FDIR1;
static void Must(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:@"IngressHarness" reason:@"assertion" userInfo:nil];
}
static C::Scope S() {
  return C::Scope(@"com.foundation.synthetic", @"11111111-1111-4111-8111-111111111111", @"ios");
}
static NSString *U(unsigned n) {
  return [NSString stringWithFormat:@"00000000-0000-4000-8000-%012x", n];
}
static NSString *Link = @"foundation-debug://session?url=https%3A%2F%2Fexample.com%2Fs%3Fx%3D";
static NSMutableDictionary *Clone(NSDictionary *v) { return (NSMutableDictionary *)C::Copy(v); }
static NSMutableDictionary *Ledger(NSUInteger count = 1, NSString *kind = @"pending") {
  NSMutableArray *rs = [NSMutableArray new], *es = [NSMutableArray new];
  for (NSUInteger i = 0; i < count; i++) {
    unsigned n = (unsigned)i + 1;
    NSDictionary *state =
        [kind isEqual:@"pending"]
            ? @{@"kind" : kind}
            : @{@"kind" : kind,
                @"at" : [kind isEqual:@"expired"] ? @200000 : @2000};
    [rs addObject:[@{
          @"deliveryToken" : U(n),
          @"ingressSeq" : @(n),
          @"receivedAt" : @(1000 + n),
          @"expiresAt" : @(101000 + n),
          @"captureBootId" : @"boot-1",
          @"source" : @{@"kind" : @"fresh-unbound"},
          @"episodeId" : U(1000 + n),
          @"link" : Link,
          @"state" : state
        } mutableCopy]];
    [es addObject:[@{
          @"episodeId" : U(1000 + n),
          @"deliveryToken" : U(n),
          @"ingressSeq" : @(n),
          @"expiresAt" : @(101000 + n)
        } mutableCopy]];
  }
  return Clone(@{
    @"formatVersion" : @1,
    @"purpose" : @"native-deep-link-ingress-v1",
    @"platform" : @"ios",
    @"appId" : @"com.foundation.synthetic",
    @"inboxInstallation" : S().installation,
    @"version" : @1,
    @"nextIngressSeq" : @(count + 1),
    @"timeFloor" : [kind isEqual:@"expired"] ? @200000 : @2000,
    @"records" : rs,
    @"episodes" : es
  });
}
static NSMutableDictionary *Row(NSDictionary *v, NSUInteger n = 0) { return v[@"records"][n]; }
static NSMutableDictionary *Ep(NSDictionary *v, NSUInteger n = 0) { return v[@"episodes"][n]; }
static NSDictionary *Identity() {
  return @{
    @"installation" : @"session-install",
    @"appId" : S().appId,
    @"environment" : @"development",
    @"accountId" : @"account-A",
    @"generation" : @7
  };
}
static NSDictionary *Source() { return @{@"kind" : @"identity", @"identity" : Identity()}; }
static NSDictionary *Pending() {
  return @{
    @"kind" : @"restore-pending",
    @"sourceIdentity" : Identity(),
    @"ticket" : @"ticket-1",
    @"targetGeneration" : @8,
    @"ownerBootId" : @"boot-1",
    @"ownerRealmId" : @"realm-1"
  };
}
static void Reject(std::function<void()> work, NSString *code = @"E_INVALID_REQUEST") {
  @try {
    work();
  } @catch (NSException *e) {
    Must([e.name isEqual:C::Error] && [e.reason isEqual:code] && e.userInfo == nil);
    return;
  }
  Must(NO);
}
static void Valid(NSDictionary *v) {
  NSData *before = C::UTF8(C::Canonical(v));
  NSData *bytes = C::Encode(v, S());
  Must([bytes isEqual:C::Encode(C::Decode(bytes, S()), S())] &&
       [before isEqual:C::UTF8(C::Canonical(v))]);
}
static NSMutableDictionary *Successor(NSDictionary *v) {
  NSMutableDictionary *n = Clone(v);
  n[@"version"] = @(C::UInt(v[@"version"]) + 1);
  return n;
}
static NSString *SHA(NSData *b) {
  uint8_t out[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(b.bytes, (CC_LONG)b.length, out);
  NSMutableString *s = [NSMutableString new];
  for (NSUInteger i = 0; i < sizeof(out); i++)
    [s appendFormat:@"%02x", out[i]];
  return s;
}
static R::Evidence Event(NSString *link = Link, NSString *episode = U(9000),
                         NSDictionary *source = @{@"kind" : @"fresh-unbound"}) {
  return R::Evidence::ConfirmedOpen(link, @"boot-1", episode, source);
}
static void Blocked(const R::Decision &d, R::Code code) {
  Must(d.kind() == R::Decision::Kind::Blocked && d.code() == code);
}
static R::Envelope Envelope(NSDictionary *v) {
  NSDictionary *r = Row(v);
  return R::Envelope::FromNativeAdapter(S(), r[@"deliveryToken"], C::UInt(r[@"ingressSeq"]),
                                        r[@"episodeId"], C::UInt(r[@"receivedAt"]),
                                        C::UInt(r[@"expiresAt"]));
}
int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc != 2)
      return 2;
    NSError *error = nil;
    NSDictionary *gold = [NSJSONSerialization
        JSONObjectWithData:[NSData dataWithContentsOfFile:[NSString stringWithUTF8String:argv[1]]]
                   options:0
                     error:&error];
    if (!gold || error)
      return 2;
    NSMutableArray *cases = [NSMutableArray new];
    BOOL failed = NO;
    auto test = [&](NSString *name, std::function<void()> work) {
      @try {
        work();
        [cases addObject:name];
      } @catch (NSException *e) {
        fprintf(stderr, "FAILED %s (%s)\n", name.UTF8String, e.name.UTF8String);
        failed = YES;
      }
    };
    for (NSDictionary *v in gold[@"vectors"]) {
      test([@"golden-schema-" stringByAppendingString:v[@"id"]], [&] {
        NSData *raw = [[NSData alloc] initWithBase64EncodedString:v[@"rawBase64"] options:0];
        if ([v[@"platform"] isEqual:@"ios"]) {
          NSData *encoded = C::Encode(C::Decode(raw, S()), S());
          Must([encoded isEqual:C::UTF8(v[@"canonicalUtf8"])] &&
               [SHA(encoded) isEqual:v[@"canonicalSha256"]]);
        } else {
          Reject([&] { C::Decode(raw, S()); });
        }
      });
    }
    for (NSDictionary *v in gold[@"urls"]) {
      test([@"golden-url-" stringByAppendingString:v[@"id"]], [&] {
        if ([v[@"accept"] boolValue])
          C::ValidatePrivateLink(v[@"link"]);
        else
          Reject([&] { C::ValidatePrivateLink(v[@"link"]); });
      });
    }
    NSString *empty = nil;
    for (NSDictionary *v in gold[@"vectors"])
      if ([v[@"id"] isEqual:@"ios-empty"])
        empty = v[@"canonicalUtf8"];
    Must(empty != nil);
    for (NSDictionary *v in gold[@"numeric"]) {
      test([@"golden-numeric-" stringByAppendingString:v[@"id"]], [&] {
        NSString *raw =
            [empty stringByReplacingOccurrencesOfString:@"\"timeFloor\":2000"
                                             withString:[@"\"timeFloor\":"
                                                            stringByAppendingString:v[@"lexeme"]]];
        if ([v[@"accept"] boolValue]) {
          NSString *expected = [empty
              stringByReplacingOccurrencesOfString:@"\"timeFloor\":2000"
                                        withString:[@"\"timeFloor\":" stringByAppendingString:
                                                                          v[@"canonicalDecimal"]]];
          Must([C::Encode(C::Decode(C::UTF8(raw), S()), S()) isEqual:C::UTF8(expected)]);
        } else
          Reject([&] { C::Decode(C::UTF8(raw), S()); });
      });
    }
    test(@"empty-valid", [&] { Valid(Ledger(0)); });
    test(@"32-pending-valid", [&] { Valid(Ledger(32)); });
    test(@"33-pending-rejected",
         [&] { Reject([&] { C::Validate(Ledger(33), S()); }, @"E_CAPACITY"); });
    test(@"128-terminal-valid", [&] { Valid(Ledger(128, @"retired")); });
    test(@"129-terminal-rejected",
         [&] { Reject([&] { C::Validate(Ledger(129, @"retired"), S()); }, @"E_CAPACITY"); });
    std::function<NSMutableDictionary *(NSMutableDictionary *)> access[] = {
        [](NSMutableDictionary *v) { return v; }, [](NSMutableDictionary *v) { return Row(v); },
        [](NSMutableDictionary *v) { return (NSMutableDictionary *)Row(v)[@"source"]; },
        [](NSMutableDictionary *v) { return (NSMutableDictionary *)Row(v)[@"state"]; },
        [](NSMutableDictionary *v) { return Ep(v); }};
    NSArray *names = @[ @"ledger", @"record", @"source", @"state", @"episode" ];
    for (NSUInteger i = 0; i < 5; i++) {
      test([names[i] stringByAppendingString:@"-unknown-key"], [&] {
        auto v = Ledger();
        access[i](v)[@"unknown"] = @"private-sentinel";
        Reject([&] { C::Validate(v, S()); });
      });
      for (NSString *k in [access[i](Ledger()) allKeys]) {
        test([NSString stringWithFormat:@"%@-missing-%@", names[i], k], [&] {
          auto v = Ledger();
          [access[i](v) removeObjectForKey:k];
          Reject([&] { C::Validate(v, S()); });
        });
      }
    }
    NSArray *badNumbers = @[
      @YES, @(-1), @(9007199254740992ULL),
      [NSDecimalNumber decimalNumberWithString:@"1.000000000000000000001"]
    ];
    for (NSString *key in @[ @"version", @"nextIngressSeq", @"timeFloor" ])
      for (NSUInteger index = 0; index < badNumbers.count; index++) {
        id bad = badNumbers[index];
        test([NSString stringWithFormat:@"numeric-%@-%lu", key, (unsigned long)index], [&] {
          auto v = Ledger();
          v[key] = bad;
          Reject([&] { C::Validate(v, S()); });
        });
      }

    test(@"native-NaN-infinity-reject", [&] {
      for (id n in @[ @(NAN), @(INFINITY), @(-INFINITY) ])
        [&] { Reject([&] { C::UInt(n); }); }();
    });
    test(@"scope-platform-mismatch", [&] {
      Reject([&] { C::Validate(Ledger(), C::Scope(S().appId, S().installation, @"android")); });
    });
    test(@"scope-app-mismatch", [&] {
      Reject([&] { C::Validate(Ledger(), C::Scope(@"com.foreign", S().installation, @"ios")); });
    });
    test(@"scope-installation-mismatch",
         [&] { Reject([&] { C::Validate(Ledger(), C::Scope(S().appId, U(55), @"ios")); }); });
    test(@"ios-extra-task-id-rejects", [&] {
      auto v = Ledger();
      Ep(v)[@"taskId"] = @0;
      Reject([&] { C::Validate(v, S()); });
    });
    for (NSString *k in @[ @"identity", @"restore-pending" ]) {
      test([k stringByAppendingString:@"-unknown-source-key"], [&] {
        auto v = Ledger();
        auto s = Clone([k isEqual:@"identity"] ? Source() : Pending());
        s[@"authority"] = @YES;
        Row(v)[@"source"] = s;
        Reject([&] { C::Validate(v, S()); });
      });
    }
    test(@"anonymous-zero-identity-is-only-structure", [&] {
      auto v = Ledger();
      auto s = Clone(Source());
      s[@"identity"][@"accountId"] = NSNull.null;
      s[@"identity"][@"generation"] = @0;
      Row(v)[@"source"] = s;
      Valid(v);
    });
    for (NSString *key in @[ @"appId", @"generation", @"accountId" ]) {
      test([@"identity-invalid-" stringByAppendingString:key], [&] {
        auto v = Ledger();
        auto s = Clone(Source());
        s[@"identity"][key] = [key isEqual:@"generation"]  ? @(9007199254740992ULL)
                              : [key isEqual:@"accountId"] ? @"user@example.com"
                                                           : @"com.foreign";
        Row(v)[@"source"] = s;
        Reject([&] { C::Validate(v, S()); });
      });
    }
    for (NSString *key in @[ @"targetGeneration", @"ownerBootId" ]) {
      test([@"restore-invalid-" stringByAppendingString:key], [&] {
        auto v = Ledger();
        auto s = Clone(Pending());
        s[key] = [key isEqual:@"targetGeneration"] ? @9 : @"wrong-boot";
        Row(v)[@"source"] = s;
        Reject([&] { C::Validate(v, S()); });
      });
    }
    test(@"restore-max-generation-overflow", [&] {
      auto v = Ledger();
      auto s = Clone(Pending());
      s[@"sourceIdentity"][@"generation"] = @(C::Max);
      s[@"targetGeneration"] = @(C::Max);
      Row(v)[@"source"] = s;
      Reject([&] { C::Validate(v, S()); });
    });
    for (NSString *k in @[ @"deliveryToken", @"episodeId", @"ingressSeq" ]) {
      test([@"duplicate-" stringByAppendingString:k], [&] {
        auto v = Ledger(2);
        Row(v, 1)[k] = Row(v)[k];
        Ep(v, 1)[k] = Ep(v)[k];
        Reject([&] { C::Validate(v, S()); });
      });
    }
    for (NSString *k in @[ @"deliveryToken", @"episodeId", @"ingressSeq", @"expiresAt" ]) {
      test([@"episode-mismatch-" stringByAppendingString:k], [&] {
        auto v = Ledger();
        Ep(v)[k] = ([k isEqual:@"deliveryToken"] || [k isEqual:@"episodeId"]) ? U(999) : @999;
        Reject([&] { C::Validate(v, S()); });
      });
    }
    test(@"sequence-unordered", [&] {
      auto v = Ledger(2);
      Row(v)[@"ingressSeq"] = @2;
      Row(v, 1)[@"ingressSeq"] = @1;
      Ep(v)[@"ingressSeq"] = @2;
      Ep(v, 1)[@"ingressSeq"] = @1;
      Reject([&] { C::Validate(v, S()); });
    });
    test(@"sequence-equals-next", [&] {
      auto v = Ledger();
      v[@"nextIngressSeq"] = @1;
      Reject([&] { C::Validate(v, S()); });
    });
    test(@"missing-record-to-episode", [&] {
      auto v = Ledger();
      [v[@"episodes"] removeAllObjects];
      Reject([&] { C::Validate(v, S()); });
    });
    test(@"missing-episode-to-record", [&] {
      auto v = Ledger();
      [v[@"records"] removeAllObjects];
      Reject([&] { C::Validate(v, S()); });
    });
    for (unsigned delta : {0U, 900000U, 900001U})
      test([NSString stringWithFormat:@"ttl-%u", delta], [&] {
        auto v = Ledger();
        auto expiry = @(C::UInt(Row(v)[@"receivedAt"]) + delta);
        Row(v)[@"expiresAt"] = expiry;
        Ep(v)[@"expiresAt"] = expiry;
        if (delta == 900000)
          Valid(v);
        else
          Reject([&] { C::Validate(v, S()); });
      });
    test(@"future-receipt-above-floor", [&] {
      auto v = Ledger();
      Row(v)[@"receivedAt"] = @2001;
      Reject([&] { C::Validate(v, S()); });
    });
    for (NSString *kind in @[ @"retired", @"rejected", @"expired" ]) {
      test([kind stringByAppendingString:@"-before-received"], [&] {
        auto v = Ledger(1, kind);
        Row(v)[@"state"][@"at"] = @1000;
        Reject([&] { C::Validate(v, S()); });
      });
      test([kind stringByAppendingString:@"-after-floor"], [&] {
        auto v = Ledger(1, kind);
        Row(v)[@"state"][@"at"] = @999999;
        Reject([&] { C::Validate(v, S()); });
      });
    }
    test(@"expired-before-expiry", [&] {
      auto v = Ledger(1, @"expired");
      Row(v)[@"state"][@"at"] = @2000;
      Reject([&] { C::Validate(v, S()); });
    });
    for (NSString *kind in @[ @"claimed", @"dispatched", @"execution-boundary", @"module-ready" ]) {
      test([@"unsupported-state-" stringByAppendingString:kind], [&] {
        auto v = Ledger();
        Row(v)[@"state"][@"kind"] = kind;
        Reject([&] { C::Validate(v, S()); });
      });
    }
    NSString *raw = C::Canonical(Ledger());
    NSArray *badRaw = @[
      [raw stringByAppendingString:@"{}"], [@"/*x*/" stringByAppendingString:raw],
      [raw stringByReplacingOccurrencesOfString:@"\"version\":1"
                                     withString:@"\"version\":1,\"ver\\u0073ion\":1"],
      [raw stringByReplacingOccurrencesOfString:@"\"kind\":\"pending\""
                                     withString:@"\"kind\":\"pending\",\"kind\":\"pending\""],
      [raw stringByReplacingOccurrencesOfString:@"boot-1" withString:@"\\ud800"],
      [@"\ufeff" stringByAppendingString:raw]
    ];
    for (NSUInteger i = 0; i < badRaw.count; i++)
      test([NSString stringWithFormat:@"strict-invalid-json-%lu", (unsigned long)i],
           [&] { Reject([&] { C::Decode(C::UTF8(badRaw[i]), S()); }); });
    test(@"invalid-UTF8-no-replacement", [&] {
      uint8_t bad[] = {0xc0, 0xaf};
      Reject([&] { C::Decode([NSData dataWithBytes:bad length:2], S()); });
    });
    test(@"direct-lone-surrogate", [&] {
      unichar bad = 0xd800;
      auto v = Ledger();
      Row(v)[@"link"] = [NSString stringWithCharacters:&bad length:1];
      Reject([&] { C::Validate(v, S()); });
    });
    test(@"depth-25-rejects-before-shape", [&] {
      NSString *s = [@"" stringByPaddingToLength:25 withString:@"[" startingAtIndex:0];
      s = [[s stringByAppendingString:@"0"]
          stringByAppendingString:[@"" stringByPaddingToLength:25
                                                    withString:@"]"
                                               startingAtIndex:0]];
      Reject([&] { C::Decode(C::UTF8(s), S()); });
    });
    test(@"raw-byte-budget-plus1-before-parse", [&] {
      Reject([&] { C::Decode([NSMutableData dataWithLength:C::MaxPlain + 1], S()); },
             @"E_CAPACITY");
    });
    test(@"canonical-control-primitive-fixed-rule", [&] {
      Must([C::Quote(@"\n\t\r\b\f\001") isEqual:@"\"\\u000a\\u0009\\u000d\\u0008\\u000c\\u0001\""]);
      Must([C::Quote(@"/中文✓") isEqual:@"\"/中文✓\""]);
    });
    test(@"link-16KiB-exact-and-plus1", [&] {
      NSString *exact = [Link
          stringByAppendingString:[@"" stringByPaddingToLength:C::MaxLink - C::UTF8(Link).length
                                                    withString:@"a"
                                               startingAtIndex:0]];
      C::ValidatePrivateLink(exact);
      Reject([&] { C::ValidatePrivateLink([exact stringByAppendingString:@"a"]); }, @"E_CAPACITY");
    });
    test(@"link-UTF8-not-character-budget", [&] {
      Reject(
          [&] {
            C::ValidatePrivateLink([Link stringByAppendingString:[@"" stringByPaddingToLength:5462
                                                                                   withString:@"中"
                                                                              startingAtIndex:0]]);
          },
          @"E_CAPACITY");
    });
    test(@"exact-512KiB-valid-plus1-reject", [&] {
      auto v = Ledger(32);
      NSUInteger remaining = C::MaxPlain - C::UTF8(C::Canonical(v)).length;
      for (NSMutableDictionary *r in v[@"records"]) {
        NSString *old = r[@"link"];
        NSUInteger add = MIN(remaining, C::MaxLink - C::UTF8(old).length);
        r[@"link"] = [old stringByAppendingString:[@"" stringByPaddingToLength:add
                                                                    withString:@"a"
                                                               startingAtIndex:0]];
        remaining -= add;
      }
      Must(remaining == 0 && C::Validate(v, S()).bytes == C::MaxPlain);
      Valid(v);
      for (NSMutableDictionary *r in v[@"records"])
        if (C::UTF8(r[@"link"]).length < C::MaxLink) {
          r[@"link"] = [r[@"link"] stringByAppendingString:@"a"];
          break;
        }
      Reject([&] { C::Validate(v, S()); }, @"E_CAPACITY");
    });
    test(@"successor-time-only", [&] {
      auto a = Ledger(), b = Successor(a);
      b[@"timeFloor"] = @2001;
      C::ValidateSuccessor(a, b, S());
    });
    test(@"successor-contiguous-append", [&] {
      auto a = Ledger(), b = Ledger(2);
      b[@"version"] = @2;
      Row(b, 1)[@"receivedAt"] = @2000;
      C::ValidateSuccessor(a, b, S());
    });
    for (NSString *key in @[ @"version", @"nextIngressSeq", @"timeFloor" ]) {
      test([@"successor-rollback-" stringByAppendingString:key], [&] {
        auto a = Ledger(), b = Successor(a);
        b[key] = [key isEqual:@"version"] ? @1 : [key isEqual:@"nextIngressSeq"] ? @1 : @1999;
        Reject([&] { C::ValidateSuccessor(a, b, S()); });
      });
    }
    test(@"successor-skipped-version", [&] {
      auto a = Ledger(), b = Successor(a);
      b[@"version"] = @3;
      Reject([&] { C::ValidateSuccessor(a, b, S()); });
    });
    test(@"successor-skipped-seq", [&] {
      auto a = Ledger(), b = Successor(a);
      b[@"nextIngressSeq"] = @3;
      Reject([&] { C::ValidateSuccessor(a, b, S()); });
    });
    test(@"successor-MAX-no-wrap", [&] {
      auto a = Ledger();
      a[@"version"] = @(C::Max);
      Reject([&] { C::ValidateSuccessor(a, a, S()); });
    });
    for (NSString *key in @[
           @"link", @"captureBootId", @"source", @"receivedAt", @"expiresAt", @"episodeId",
           @"ingressSeq"
         ]) {
      test([@"successor-immutable-" stringByAppendingString:key], [&] {
        auto a = Ledger(), b = Successor(a);
        if ([key isEqual:@"link"])
          Row(b)[key] = [Link stringByAppendingString:@"changed"];
        else if ([key isEqual:@"captureBootId"])
          Row(b)[key] = @"boot-2";
        else if ([key isEqual:@"source"])
          Row(b)[key] = Source();
        else if ([key isEqual:@"receivedAt"])
          Row(b)[key] = @1002;
        else if ([key isEqual:@"episodeId"]) {
          Row(b)[key] = U(333);
          Ep(b)[key] = U(333);
        } else if ([key isEqual:@"ingressSeq"]) {
          Row(b)[key] = @2;
          Ep(b)[key] = @2;
          b[@"nextIngressSeq"] = @3;
        } else {
          Row(b)[key] = @101002;
          Ep(b)[key] = @101002;
        }
        Reject([&] { C::ValidateSuccessor(a, b, S()); });
      });
    }
    for (NSString *kind in @[ @"retired", @"rejected", @"expired" ]) {
      test([@"successor-pending-to-" stringByAppendingString:kind], [&] {
        auto a = Ledger(), b = Successor(a);
        Row(b)[@"state"] = @{@"kind" : kind, @"at" : [kind isEqual:@"expired"] ? @200000 : @2000};
        if ([kind isEqual:@"expired"])
          b[@"timeFloor"] = @200000;
        C::ValidateSuccessor(a, b, S());
      });
    }
    test(@"terminal-not-revived", [&] {
      auto a = Ledger(1, @"retired"), b = Successor(a);
      Row(b)[@"state"] = @{@"kind" : @"pending"};
      Reject([&] { C::ValidateSuccessor(a, b, S()); });
    });
    test(@"terminal-outcome-fixed", [&] {
      auto a = Ledger(1, @"retired"), b = Successor(a);
      Row(b)[@"state"] = @{@"kind" : @"rejected", @"at" : @2000};
      Reject([&] { C::ValidateSuccessor(a, b, S()); });
    });
    test(@"terminal-time-fixed", [&] {
      auto a = Ledger(1, @"retired"), b = Successor(a);
      Row(b)[@"state"][@"at"] = @1999;
      Reject([&] { C::ValidateSuccessor(a, b, S()); });
    });
    for (NSString *kind in @[ @"pending", @"retired", @"expired" ]) {
      test([@"GC-" stringByAppendingString:kind], [&] {
        auto a = Ledger(1, kind), b = Ledger(0);
        b[@"version"] = @2;
        b[@"nextIngressSeq"] = @2;
        if ([kind isEqual:@"expired"] || [kind isEqual:@"pending"])
          b[@"timeFloor"] = @200000;
        if ([kind isEqual:@"expired"])
          C::ValidateSuccessor(a, b, S());
        else
          Reject([&] { C::ValidateSuccessor(a, b, S()); });
      });
    }
    test(@"GC-cannot-reuse-old-episode", [&] {
      auto a = Ledger(1, @"expired"), b = Successor(a);
      Row(b)[@"deliveryToken"] = U(99);
      Ep(b)[@"deliveryToken"] = U(99);
      Row(b)[@"ingressSeq"] = @2;
      Ep(b)[@"ingressSeq"] = @2;
      Row(b)[@"receivedAt"] = @200000;
      Row(b)[@"expiresAt"] = @200100;
      Ep(b)[@"expiresAt"] = @200100;
      Row(b)[@"state"] = @{@"kind" : @"pending"};
      b[@"nextIngressSeq"] = @3;
      Reject([&] { C::ValidateSuccessor(a, b, S()); });
    });
    test(@"confirmed-same-URL-gets-next-instruction-only", [&] {
      auto v = Ledger();
      NSData *before = C::Encode(v, S());
      auto d = R::Decide(v, S(), Event(), 2000);
      Must(d.kind() == R::Decision::Kind::CreateInstruction && d.seq() == 2 &&
           d.expectedVersion() == 1 && d.received() == 2000 && d.expiry() == 902000 &&
           [d.PrivateLink() isEqual:Link]);
      Must([before isEqual:C::Encode(v, S())]);
    });
    test(@"second-confirmed-same-URL-distinct-seq", [&] {
      auto v = Ledger(2);
      auto d = R::Decide(v, S(), Event(Link, U(9001)), 2000);
      Must(d.kind() == R::Decision::Kind::CreateInstruction && d.seq() == 3);
    });
    for (auto k : {R::Evidence::Kind::ProvisionalLaunch, R::Evidence::Kind::RNReloadSavedLaunch,
                   R::Evidence::Kind::KnownEpisodeWithoutHandle,
                   R::Evidence::Kind::UnauthenticatedReference})
      test([NSString stringWithFormat:@"ambiguous-variant-%d", (int)k], [&] {
        Blocked(R::Decide(Ledger(), S(), R::Evidence::Ambiguous(k), 2000),
                R::Code::AmbiguousRecreation);
      });
    test(@"reference-exact-no-token-or-seq-change", [&] {
      auto v = Ledger();
      NSData *old = C::Encode(v, S());
      auto d = R::Decide(v, S(), R::Evidence::RetainedReference(Envelope(v)), 2000);
      Must(d.kind() == R::Decision::Kind::RestoreReference &&
           [d.token() isEqual:Row(v)[@"deliveryToken"]] && [old isEqual:C::Encode(v, S())]);
      Reject([&] { d.PrivateLink(); });
    });
    for (NSString *field in
         @[ @"app", @"installation", @"token", @"seq", @"episode", @"received", @"expiry" ]) {
      test([@"reference-mismatch-" stringByAppendingString:field], [&] {
        auto v = Ledger();
        auto s = C::Scope([field isEqual:@"app"] ? @"com.foreign" : S().appId,
                          [field isEqual:@"installation"] ? U(55) : S().installation, @"ios");
        auto e = R::Envelope::FromNativeAdapter(
            s, [field isEqual:@"token"] ? U(55) : Row(v)[@"deliveryToken"],
            [field isEqual:@"seq"] ? 2 : 1,
            [field isEqual:@"episode"] ? U(55) : Row(v)[@"episodeId"],
            [field isEqual:@"received"] ? 1002 : 1001, [field isEqual:@"expiry"] ? 101002 : 101001);
        Blocked(R::Decide(v, S(), R::Evidence::RetainedReference(e), 2000),
                R::Code::UnknownEnvelope);
      });
    }
    test(@"envelope-wrong-platform-not-constructed", [&] {
      Reject([&] {
        R::Envelope::FromNativeAdapter(C::Scope(S().appId, S().installation, @"android"), U(1), 1,
                                       U(1001), 1001, 101001);
      });
    });
    test(@"reference-expired", [&] {
      auto v = Ledger();
      Blocked(R::Decide(v, S(), R::Evidence::RetainedReference(Envelope(v)), 101001),
              R::Code::Expired);
    });
    test(@"reference-terminal", [&] {
      auto v = Ledger(1, @"retired");
      Blocked(R::Decide(v, S(), R::Evidence::RetainedReference(Envelope(v)), 2000),
              R::Code::Terminal);
    });
    test(@"reference-pruned-no-recreate", [&] {
      auto v = Ledger();
      auto e = Envelope(v);
      auto empty = Ledger(0);
      empty[@"nextIngressSeq"] = @2;
      Blocked(R::Decide(empty, S(), R::Evidence::RetainedReference(e), 2000),
              R::Code::UnknownEnvelope);
    });
    test(@"reducer-clock-rollback",
         [&] { Blocked(R::Decide(Ledger(), S(), Event(), 1999), R::Code::ClockRollback); });
    test(@"reducer-pending-capacity",
         [&] { Blocked(R::Decide(Ledger(32), S(), Event(), 2000), R::Code::Capacity); });
    test(@"reducer-all-capacity", [&] {
      Blocked(R::Decide(Ledger(128, @"retired"), S(), Event(), 2000), R::Code::Capacity);
    });
    for (NSString *field in @[ @"version", @"nextIngressSeq", @"timeFloor" ]) {
      test([@"reducer-exhausted-" stringByAppendingString:field], [&] {
        auto v = Ledger();
        v[field] = @(C::Max);
        Blocked(R::Decide(v, S(), Event(), [field isEqual:@"timeFloor"] ? C::Max : 2000),
                R::Code::CounterExhausted);
      });
    }
    test(@"reducer-native-invalid-time",
         [&] { Blocked(R::Decide(Ledger(), S(), Event(), C::Max + 1), R::Code::Invalid); });
    test(@"reducer-duplicate-episode",
         [&] { Blocked(R::Decide(Ledger(), S(), Event(Link, U(1001)), 2000), R::Code::Invalid); });
    test(@"reducer-source-boot-mismatch", [&] {
      auto p = Clone(Pending());
      p[@"ownerBootId"] = @"other";
      Blocked(R::Decide(Ledger(), S(), Event(Link, U(9000), p), 2000), R::Code::Invalid);
    });
    test(@"reducer-invalid-URL-stable-error", [&] {
      Blocked(R::Decide(Ledger(), S(), Event(@"private-sentinel"), 2000), R::Code::Invalid);
    });
    test(@"source-input-return-isolation", [&] {
      auto source = Clone(Source());
      auto e = Event(Link, U(9000), source);
      auto d = R::Decide(Ledger(), S(), e, 2000);
      source[@"identity"][@"accountId"] = @"changed";
      auto copy = (NSMutableDictionary *)d.Source();
      copy[@"identity"][@"accountId"] = @"changed2";
      Must([d.Source()[@"identity"][@"accountId"] isEqual:@"account-A"]);
    });
    test(@"private-description-redacts", [&] {
      auto v = Ledger();
      auto e = Envelope(v);
      auto d = R::Decide(v, S(), Event(), 2000),
           r = R::Decide(v, S(), R::Evidence::RetainedReference(e), 2000);
      for (NSString *s in
           @[ e.Description(), d.Description(), r.Description(), Event().Description() ])
        Must([s rangeOfString:Link].location == NSNotFound &&
             [s rangeOfString:Row(v)[@"deliveryToken"]].location == NSNotFound);
    });

    test(@"lexer-1024-digit-zero-exponent-exact", [&] {
      NSString *n = [@"0e" stringByAppendingString:[@"" stringByPaddingToLength:1022
                                                                     withString:@"0"
                                                                startingAtIndex:0]];
      NSString *r = [empty
          stringByReplacingOccurrencesOfString:@"\"timeFloor\":2000"
                                    withString:[@"\"timeFloor\":" stringByAppendingString:n]];
      Must(C::UInt(C::Decode(C::UTF8(r), S())[@"timeFloor"]) == 0);
    });
    test(@"lexer-1025-digit-zero-exponent-reject", [&] {
      NSString *n = [@"0e" stringByAppendingString:[@"" stringByPaddingToLength:1023
                                                                     withString:@"0"
                                                                startingAtIndex:0]];
      Reject([&] { C::Decimal(n); });
    });
    test(@"parser-depth24-accept25-reject", [&] {
      auto nested = [](NSUInteger depth) {
        NSString *a = [@"" stringByPaddingToLength:depth withString:@"[" startingAtIndex:0],
                 *b = [@"" stringByPaddingToLength:depth withString:@"]" startingAtIndex:0];
        return [[a stringByAppendingString:@"0"] stringByAppendingString:b];
      };
      Must([C::Parser(nested(24)).parse() isKindOfClass:NSArray.class]);
      Reject([&] { C::Parser(nested(25)).parse(); });
    });
    test(@"uppercase-inbox-UUID-reject", [&] {
      Reject([&] {
        C::Validate(Ledger(), C::Scope(S().appId, @"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", @"ios"));
      });
    });
    test(@"unknown-source-union-reject", [&] {
      auto v = Ledger();
      Row(v)[@"source"] = @{@"kind" : @"trusted-by-js"};
      Reject([&] { C::Validate(v, S()); });
    });
    test(@"pending-does-not-accept-terminal-time", [&] {
      auto v = Ledger();
      Row(v)[@"state"][@"at"] = @2000;
      Reject([&] { C::Validate(v, S()); });
    });
    test(@"expired-pending-retained-without-auto-GC", [&] {
      auto v = Ledger();
      v[@"timeFloor"] = @200000;
      Valid(v);
      Must([Row(v)[@"state"][@"kind"] isEqual:@"pending"]);
    });
    test(@"successor-new-received-below-oldfloor", [&] {
      auto a = Ledger(), b = Ledger(2);
      b[@"version"] = @2;
      Reject([&] { C::ValidateSuccessor(a, b, S()); });
    });
    test(@"decode-output-isolated-from-caller", [&] {
      auto v = Ledger();
      auto bytes = C::Encode(v, S());
      auto decoded = (NSMutableDictionary *)C::Decode(bytes, S());
      Row(decoded)[@"source"][@"kind"] = @"changed";
      Must([Row(v)[@"source"][@"kind"] isEqual:@"fresh-unbound"] &&
           [bytes isEqual:C::Encode(v, S())]);
    });
    test(@"invalid-native-collection-keys-fixed-error", [&] {
      auto v = Ledger();
      v[(id) @1] = @"private-sentinel";
      Reject([&] { C::Validate(v, S()); });
    });
    test(@"form-query-key-BOM-not-silently-stripped", [&] {
      Reject([&] {
        C::ValidatePrivateLink(
            @"foundation-debug://session?%EF%BB%BFurl=https%3A%2F%2Fexample.com");
      });
    });
    test(@"form-target-BOM-not-silently-stripped", [&] {
      Reject([&] {
        C::ValidatePrivateLink(
            @"foundation-debug://session?url=%EF%BB%BFhttps%3A%2F%2Fexample.com");
      });
    });
    if (failed)
      return 1;
    NSData *result = [NSJSONSerialization dataWithJSONObject:@{
      @"passed" : @(cases.count),
      @"cases" : cases,
      @"runtime" : @"macOS-Foundation;not-iOS-runtime",
      @"syntheticScopeAndNativeEvidence" : @YES,
      @"ioOrMacOrFloorVerified" : @NO,
      @"providerRegistered" : @NO,
      @"sessionOrBusinessReady" : @NO
    }
                                                     options:NSJSONWritingSortedKeys
                                                       error:nil];
    fwrite(result.bytes, 1, result.length, stdout);
    return 0;
  }
}
