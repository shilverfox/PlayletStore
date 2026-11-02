#pragma once
#import <Foundation/Foundation.h>
#import <CommonCrypto/CommonDigest.h>
#import "FoundationSessionLifecyclePolicyV3.h"
#include <cmath>
// Native-private complete retained payload codec. No persistence/authority/clock,
// key enrollment, capability or migration execution. Input is never defaulted.
static NSString *const FSC3Error = @"FoundationSessionPayloadCodecV3";
static void FSC3Fail() {
  @throw [NSException exceptionWithName:FSC3Error reason:@"E_INVALID_REQUEST" userInfo:nil];
}
static void FSC3Check(BOOL v) {
  if (!v)
    FSC3Fail();
}
static void FSC3Cap(BOOL v) {
  if (!v)
    @throw [NSException exceptionWithName:FSC3Error
                                   reason:@"E_IDENTITY_METADATA_CAPACITY"
                                 userInfo:nil];
}
static NSDictionary *FSC3Obj(id v) {
  FSC3Check([v isKindOfClass:NSDictionary.class]);
  return v;
}
static NSArray *FSC3Arr(id v) {
  FSC3Check([v isKindOfClass:NSArray.class]);
  return v;
}
static NSString *FSC3Text(id v) {
  FSC3Check([v isKindOfClass:NSString.class]);
  return v;
}
static BOOL FSC3Null(id v) {
  return v == NSNull.null;
}
static BOOL FSC3Bool(id v) {
  FSC3Check(v && CFGetTypeID((__bridge CFTypeRef)v) == CFBooleanGetTypeID());
  return [v boolValue];
}
static void FSC3Exact(id v, NSArray *fields) {
  FSC3Obj(v);
  FSC3Check([[NSSet setWithArray:[v allKeys]] isEqual:[NSSet setWithArray:fields]]);
}
static NSString *FSC3Match(id v, NSString *pattern) {
  NSString *s = FSC3Text(v);
  NSRange r = [s rangeOfString:pattern options:NSRegularExpressionSearch];
  FSC3Check(r.location == 0 && r.length == s.length);
  return s;
}
static NSString *FSC3Id(id v) {
  return FSC3Match(v, @"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$");
}
static NSString *FSC3Digest(id v) {
  return FSC3Match(v, @"^[a-f0-9]{64}$");
}
static NSString *FSC3Segment(id v) {
  return FSC3Match(v, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$");
}
static long long FSC3Integer(id v, long long minimum = 0) {
  FSC3Check([v isKindOfClass:NSNumber.class] &&
            CFGetTypeID((__bridge CFTypeRef)v) != CFBooleanGetTypeID());
  if ([v isKindOfClass:NSDecimalNumber.class]) {
    NSDecimal a = [v decimalValue],
              lo = [[NSDecimalNumber
                  decimalNumberWithString:[NSString stringWithFormat:@"%lld", minimum]]
                  decimalValue],
              hi = [[NSDecimalNumber decimalNumberWithString:@"9007199254740991"] decimalValue],
              rounded;
    FSC3Check(!NSDecimalIsNotANumber(&a));
    NSDecimalRound(&rounded, &a, 0, NSRoundDown);
    FSC3Check(NSDecimalCompare(&a, &rounded) == NSOrderedSame &&
              NSDecimalCompare(&a, &lo) != NSOrderedAscending &&
              NSDecimalCompare(&a, &hi) != NSOrderedDescending);
  } else {
    double n = [v doubleValue];
    FSC3Check(isfinite(n) && floor(n) == n && n >= minimum && n <= 9007199254740991.0);
  }
  return [v longLongValue];
}
static NSArray *FSC3Domains() {
  return @[ @"debug", @"image", @"storage", @"network" ];
}
static NSArray *FSC3Envs() {
  return @[ @"development", @"staging", @"production" ];
}
static NSString *FSC3Env(id v) {
  NSString *s = FSC3Text(v);
  FSC3Check([FSC3Envs() containsObject:s]);
  return s;
}
static void FSC3Version(id v, long long n) {
  FSC3Check(FSC3Integer(v) == n);
}
static NSData *FSC3JSON(id v) {
  NSError *e = nil;
  NSData *d = [NSJSONSerialization
      dataWithJSONObject:v
                 options:(NSJSONWritingSortedKeys | NSJSONWritingWithoutEscapingSlashes)
                   error:&e];
  FSC3Check(d != nil);
  return d;
}
static void FSC3Tree(id v, NSUInteger depth = 0) {
  FSC3Check(depth <= 64);
  if ([v isKindOfClass:NSDictionary.class]) {
    for (id k in v) {
      FSC3Text(k);
      FSC3Tree(k, depth + 1);
      FSC3Tree(v[k], depth + 1);
    }
  } else if ([v isKindOfClass:NSArray.class])
    for (id x in v)
      FSC3Tree(x, depth + 1);
  else if ([v isKindOfClass:NSString.class]) {
    NSString *s = v;
    for (NSUInteger i = 0; i < s.length; i++) {
      unichar c = [s characterAtIndex:i];
      if (CFStringIsSurrogateHighCharacter(c)) {
        FSC3Check(i + 1 < s.length && CFStringIsSurrogateLowCharacter([s characterAtIndex:++i]));
      } else
        FSC3Check(!CFStringIsSurrogateLowCharacter(c));
    }
  } else if ([v isKindOfClass:NSNumber.class]) {
    if (CFGetTypeID((__bridge CFTypeRef)v) != CFBooleanGetTypeID())
      FSC3Integer(v, -1);
  } else
    FSC3Check(FSC3Null(v));
}
static NSString *FSC3Hash(NSString *s) {
  NSData *d = [s dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
  FSC3Check(d != nil);
  uint8_t bytes[32];
  CC_SHA256(d.bytes, (CC_LONG)d.length, bytes);
  NSMutableString *out = [NSMutableString new];
  for (NSUInteger i = 0; i < 32; i++)
    [out appendFormat:@"%02x", bytes[i]];
  return out;
}
class FSC3Validator {
  NSString *app, *installation;

public:
  FSC3Validator(NSString *a, NSString *i) : app(FSC3Id(a)), installation(FSC3Id(i)) {
  }
  void fence(id raw) {
    NSDictionary *f = FSC3Obj(raw);
    FSC3Exact(
        f, @[ @"installation", @"bootId", @"realmId", @"environment", @"generation", @"revision" ]);
    FSC3Check([FSC3Id(f[@"installation"]) isEqual:installation]);
    FSC3Id(f[@"bootId"]);
    FSC3Id(f[@"realmId"]);
    FSC3Env(f[@"environment"]);
    FSC3Integer(f[@"generation"]);
    FSC3Integer(f[@"revision"]);
  }
  void identity(id raw) {
    NSDictionary *i = FSC3Obj(raw);
    FSC3Exact(i, @[ @"installation", @"appId", @"environment", @"accountId", @"generation" ]);
    FSC3Check([FSC3Id(i[@"installation"]) isEqual:installation] &&
              [FSC3Id(i[@"appId"]) isEqual:app]);
    FSC3Env(i[@"environment"]);
    if (!FSC3Null(i[@"accountId"]))
      FSC3Id(i[@"accountId"]);
    FSC3Integer(i[@"generation"]);
  }
  void publicState(id raw) {
    NSDictionary *s = FSC3Obj(raw);
    FSC3Exact(s, @[ @"fence", @"phase", @"accountId", @"expiresAt", @"cleanupPending" ]);
    fence(s[@"fence"]);
    NSString *p = FSC3Text(s[@"phase"]);
    FSC3Check([@[ @"anonymous", @"authenticated", @"transitioning", @"blocked" ] containsObject:p]);
    BOOL pending = FSC3Bool(s[@"cleanupPending"]);
    if ([p isEqual:@"authenticated"]) {
      FSC3Id(s[@"accountId"]);
      FSC3Integer(s[@"expiresAt"]);
      FSC3Check(!pending);
    } else {
      FSC3Check(FSC3Null(s[@"accountId"]) && FSC3Null(s[@"expiresAt"]));
      if ([p isEqual:@"anonymous"])
        FSC3Check(!pending);
    }
  }
  void credentials(id raw) {
    NSDictionary *c = FSC3Obj(raw);
    FSC3Exact(c, c[@"refreshToken"] ? @[ @"accessToken", @"expiresAt", @"refreshToken" ]
                                    : @[ @"accessToken", @"expiresAt" ]);
    for (NSString *k in @[ @"accessToken", @"refreshToken" ])
      if (c[k]) {
        NSString *t = FSC3Text(c[k]);
        FSC3Check(t.length >= 1 && t.length <= 16384);
        for (NSUInteger n = 0; n < t.length; n++) {
          unichar ch = [t characterAtIndex:n];
          FSC3Check(ch >= 0x21 && ch <= 0x7e);
        }
      }
    FSC3Integer(c[@"expiresAt"]);
  }
  void coverage(id raw) {
    NSDictionary *c = FSC3Obj(raw);
    FSC3Exact(c, @[ @"coverageId", @"startGeneration", @"retiredThrough" ]);
    FSC3Id(c[@"coverageId"]);
    long long start = FSC3Integer(c[@"startGeneration"]);
    FSC3Check(FSC3Integer(c[@"retiredThrough"], -1) >= start - 1);
  }
  void enrollment(id raw) {
    NSDictionary *e = FSC3Obj(raw);
    FSC3Exact(e, @[ @"coverageId", @"environment", @"startGeneration" ]);
    FSC3Id(e[@"coverageId"]);
    FSC3Env(e[@"environment"]);
    FSC3Integer(e[@"startGeneration"]);
  }
  void confirmations(id raw, BOOL complete) {
    NSDictionary *m = FSC3Obj(raw);
    FSC3Check(!complete ||
              [[NSSet setWithArray:m.allKeys] isEqual:[NSSet setWithArray:FSC3Domains()]]);
    NSMutableSet *ids = [NSMutableSet new];
    for (NSString *d in m) {
      FSC3Check([FSC3Domains() containsObject:d]);
      NSDictionary *c = FSC3Obj(m[d]);
      FSC3Exact(c, @[ @"coverageId", @"headRevision", @"basis" ]);
      FSC3Check(![ids containsObject:FSC3Id(c[@"coverageId"])]);
      [ids addObject:c[@"coverageId"]];
      FSC3Integer(c[@"headRevision"]);
      FSC3Check([@[ @"physical", @"covered-empty", @"retired-range" ] containsObject:c[@"basis"]]);
    }
  }
  void asset(id raw) {
    NSDictionary *a = FSC3Obj(raw);
    FSC3Exact(a, @[
      @"sourceVersion", @"sourceSessionCipherHash", @"sourceSetDigest", @"sourceCount",
      @"sourceFloors", @"formatVersion", @"purpose", @"installation", @"appId", @"domain",
      @"assetId", @"cipherHash"
    ]);
    FSC3Version(a[@"sourceVersion"], 2);
    FSC3Version(a[@"formatVersion"], 1);
    FSC3Check([a[@"purpose"] isEqual:@"network-legacy-negative-v3"] &&
              [a[@"domain"] isEqual:@"network"] &&
              [FSC3Id(a[@"installation"]) isEqual:installation] &&
              [FSC3Id(a[@"appId"]) isEqual:app]);
    FSC3Id(a[@"assetId"]);
    for (NSString *k in @[ @"sourceSessionCipherHash", @"sourceSetDigest", @"cipherHash" ])
      FSC3Digest(a[k]);
    FSC3Check(FSC3Integer(a[@"sourceCount"]) <= 12000);
    NSDictionary *f = FSC3Obj(a[@"sourceFloors"]);
    FSC3Exact(f, @[ @"platform", @"sessionProtected", @"sessionFileAnchor" ]);
    FSC3Check([f[@"platform"] isEqual:@"ios"]);
    if (!FSC3Null(f[@"sessionProtected"])) {
      NSDictionary *p = FSC3Obj(f[@"sessionProtected"]);
      FSC3Exact(p, @[ @"formatVersion", @"version", @"digest", @"transactionId" ]);
      FSC3Version(p[@"formatVersion"], 1);
      FSC3Check(FSC3Integer(p[@"version"]) > 0);
      FSC3Digest(p[@"digest"]);
      NSString *tx = FSC3Text(p[@"transactionId"]);
      FSC3Check(tx.length == 36 && [[NSUUID alloc] initWithUUIDString:tx] != nil &&
                [p[@"digest"] isEqual:a[@"sourceSessionCipherHash"]]);
    }
    NSDictionary *anchor = FSC3Obj(f[@"sessionFileAnchor"]);
    FSC3Exact(anchor, @[ @"payload", @"tag" ]);
    NSDictionary *p = FSC3Obj(anchor[@"payload"]);
    FSC3Exact(p, @[ @"formatVersion", @"installation", @"revision", @"digest", @"phase" ]);
    FSC3Version(p[@"formatVersion"], 2);
    FSC3Check([FSC3Id(p[@"installation"]) isEqual:installation] &&
              [p[@"phase"] isEqual:@"committed"] &&
              [FSC3Digest(p[@"digest"]) isEqual:a[@"sourceSessionCipherHash"]]);
    FSC3Integer(p[@"revision"]);
    NSString *tag = FSC3Text(anchor[@"tag"]);
    NSData *decoded = [[NSData alloc] initWithBase64EncodedString:tag options:0];
    FSC3Check(decoded.length == 32 && [[decoded base64EncodedStringWithOptions:0] isEqual:tag]);
  }
  NSString *path(id raw, NSUInteger limit = 256) {
    NSString *s = FSC3Text(raw);
    FSC3Check(s.length > 0 && s.length <= limit && ![s hasPrefix:@"/"] &&
              [s rangeOfString:@"\\"].location == NSNotFound &&
              [s rangeOfString:@"%"].location == NSNotFound);
    for (NSUInteger i = 0; i < s.length; i++) {
      unichar c = [s characterAtIndex:i];
      FSC3Check(c >= 32 && c != 127);
    }
    for (NSString *part in [s componentsSeparatedByString:@"/"])
      FSC3Check(part.length > 0 && ![part isEqual:@"."] && ![part isEqual:@".."]);
    return s;
  }
  NSString *nameSpace(NSDictionary *s) {
    NSString *expected =
        [NSString stringWithFormat:@"debug/%@/%@", FSC3Segment(s[@"debugSessionId"]),
                                   FSC3Segment(s[@"moduleId"])];
    FSC3Check([path(s[@"namespace"]) isEqual:expected]);
    return expected;
  }
  void handoff(id raw) {
    NSDictionary *h = FSC3Obj(raw);
    FSC3Exact(h, @[ @"link", @"digest", @"expiresAt" ]);
    NSString *l = FSC3Text(h[@"link"]);
    FSC3Check(l.length > 0 && l.length <= 16384 &&
              [l hasPrefix:@"foundation-debug://session?url="]);
    FSC3Check([l rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location ==
              NSNotFound);
    FSC3Check([FSC3Digest(h[@"digest"]) isEqual:FSC3Hash(l)]);
    FSC3Check(FSC3Integer(h[@"expiresAt"]) > 0);
  }
  void head(id raw, NSString *domain, NSDictionary *life, NSDictionary *state) {
    FSC3Check([FSC3Domains() containsObject:domain]);
    FSC3Cap(FSC3JSON(raw).length <= 1048576);
    NSDictionary *h = FSC3Obj(raw);
    FSC3Exact(h, @[
      @"formatVersion", @"domain", @"installation", @"appId", @"revision", @"environments", @"live",
      @"legacy", @"references"
    ]);
    FSC3Version(h[@"formatVersion"], 3);
    FSC3Check([h[@"domain"] isEqual:domain] && [FSC3Id(h[@"installation"]) isEqual:installation] &&
              [FSC3Id(h[@"appId"]) isEqual:app]);
    FSC3Integer(h[@"revision"]);
    NSDictionary *environments = FSC3Obj(h[@"environments"]);
    NSString *currentEnv = state[@"fence"][@"environment"];
    long long generation = FSC3Integer(state[@"fence"][@"generation"]);
    NSMutableSet *ids = [NSMutableSet new];
    for (NSString *e in environments) {
      FSC3Check([FSC3Envs() containsObject:e]);
      NSDictionary *c = FSC3Obj(environments[e]);
      coverage(c);
      FSC3Check(![ids containsObject:c[@"coverageId"]]);
      [ids addObject:c[@"coverageId"]];
      FSC3Check(FSC3Integer(c[@"startGeneration"]) <= generation &&
                FSC3Integer(c[@"retiredThrough"], -1) < generation &&
                FSC3Integer(c[@"retiredThrough"], -1) <=
                    FSC3Integer(life[@"producerClosedThrough"], -1));
    }
    NSDictionary *enroll = FSC3Obj(life[@"enrollment"]);
    if (enroll[domain]) {
      NSDictionary *e = FSC3Obj(enroll[domain]), *c = FSC3Obj(environments[currentEnv]);
      FSC3Check([e[@"coverageId"] isEqual:c[@"coverageId"]] &&
                [e[@"startGeneration"] isEqual:c[@"startGeneration"]] &&
                [e[@"environment"] isEqual:currentEnv]);
    }
    NSMutableSet *identities = [NSMutableSet new], *generations = [NSMutableSet new],
                 *namespaces = [NSMutableSet new], *stages = [NSMutableSet new],
                 *journals = [NSMutableSet new];
    NSMutableDictionary *owners = [NSMutableDictionary new];
    NSMutableArray *debugSources = [NSMutableArray new];
    for (NSString *kind in @[ @"live", @"legacy" ]) {
      NSArray *rows = FSC3Arr(h[kind]);
      FSC3Cap(rows.count <= 256);
      for (id rawRow in rows) {
        NSDictionary *r = FSC3Obj(rawRow);
        if ([kind isEqual:@"live"])
          FSC3Exact(r, @[ @"identity", @"status", @"payload" ]);
        else {
          FSC3Exact(r, @[ @"identity", @"status", @"payload", @"sourceVersion", @"sourceDigest" ]);
          FSC3Version(r[@"sourceVersion"], 2);
          FSC3Digest(r[@"sourceDigest"]);
        }
        NSDictionary *ident = FSC3Obj(r[@"identity"]);
        identity(ident);
        NSString *e = ident[@"environment"];
        long long g = FSC3Integer(ident[@"generation"]);
        FSC3Check(g <= generation);
        NSString *key = [NSString
            stringWithFormat:@"%@\n%@\n%@\n%@\n%lld", ident[@"installation"], ident[@"appId"], e,
                             FSC3Null(ident[@"accountId"]) ? @"" : ident[@"accountId"], g];
        NSString *gkey = [NSString stringWithFormat:@"%@:%lld", e, g];
        FSC3Check(![identities containsObject:key] && ![generations containsObject:gkey]);
        [identities addObject:key];
        [generations addObject:gkey];
        NSString *status = FSC3Text(r[@"status"]);
        FSC3Check([@[ @"prepared", @"retiring", @"completed" ] containsObject:status]);
        if ([kind isEqual:@"live"]) {
          NSDictionary *c = FSC3Obj(environments[e]);
          FSC3Check(g >= FSC3Integer(c[@"startGeneration"]) &&
                    g > FSC3Integer(c[@"retiredThrough"], -1));
        }
        NSDictionary *payload = FSC3Obj(r[@"payload"]);
        if ([domain isEqual:@"network"])
          FSC3Exact(payload, @[]);
        else if ([domain isEqual:@"image"]) {
          FSC3Exact(payload, @[ @"namespace", @"temporaryFiles" ]);
          NSString *ns = path(payload[@"namespace"], 4096);
          if (![status isEqual:@"completed"]) {
            FSC3Check(![namespaces containsObject:ns]);
            [namespaces addObject:ns];
          }
          NSArray *temporary = FSC3Arr(payload[@"temporaryFiles"]);
          FSC3Cap(temporary.count <= 256);
          NSMutableSet *own = [NSMutableSet new];
          for (id rawPath in temporary) {
            NSString *file = path(rawPath, 4096);
            FSC3Check([file hasPrefix:[ns stringByAppendingString:@"/"]] &&
                      ![own containsObject:file] && ![stages containsObject:file]);
            [own addObject:file];
            [stages addObject:file];
          }
          if ([status isEqual:@"completed"])
            FSC3Check(temporary.count == 0);
        } else if ([domain isEqual:@"storage"]) {
          FSC3Exact(payload, @[ @"accountEpoch", @"scopes", @"writes" ]);
          NSString *epoch = FSC3Id(payload[@"accountEpoch"]);
          if (![status isEqual:@"completed"]) {
            FSC3Check(![namespaces containsObject:epoch]);
            [namespaces addObject:epoch];
          }
          NSArray *scopes = FSC3Arr(payload[@"scopes"]), *writes = FSC3Arr(payload[@"writes"]);
          FSC3Cap(scopes.count <= 4096 && writes.count <= 64);
          NSMutableSet *modules = [NSMutableSet new], *paths = [NSMutableSet new],
                       *transactions = [NSMutableSet new], *writePaths = [NSMutableSet new];
          for (id rawScope in scopes) {
            NSDictionary *scope = FSC3Obj(rawScope);
            FSC3Exact(scope, @[ @"moduleId", @"path" ]);
            NSString *module = FSC3Id(scope[@"moduleId"]), *file = path(scope[@"path"], 4096);
            FSC3Match(module, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$");
            FSC3Check(![modules containsObject:module] && ![paths containsObject:file]);
            [modules addObject:module];
            [paths addObject:file];
          }
          for (id rawWrite in writes) {
            NSDictionary *write = FSC3Obj(rawWrite);
            FSC3Exact(write, @[ @"id", @"moduleId", @"temp", @"target", @"backup" ]);
            NSString *transaction = FSC3Id(write[@"id"]), *module = FSC3Id(write[@"moduleId"]),
                     *temp = path(write[@"temp"], 4096), *target = path(write[@"target"], 4096);
            FSC3Check(![transactions containsObject:transaction] &&
                      [modules containsObject:module] && [paths containsObject:target] &&
                      ![temp isEqual:target] && ![writePaths containsObject:temp] &&
                      ![writePaths containsObject:target]);
            [transactions addObject:transaction];
            [writePaths addObject:temp];
            [writePaths addObject:target];
            if (!FSC3Null(write[@"backup"])) {
              NSString *backup = path(write[@"backup"], 4096);
              FSC3Check(![writePaths containsObject:backup]);
              [writePaths addObject:backup];
            }
          }
          if ([status isEqual:@"completed"])
            FSC3Check(scopes.count == 0 && writes.count == 0);
        } else {
          FSC3Exact(payload, @[ @"sessions" ]);
          NSArray *sessions = FSC3Arr(payload[@"sessions"]);
          FSC3Cap(sessions.count <= 64);
          NSMutableSet *sids = [NSMutableSet new];
          for (id rawSession in sessions) {
            NSDictionary *s = FSC3Obj(rawSession);
            FSC3Exact(s, @[
              @"debugSessionId", @"moduleId", @"namespace", @"owner", @"creatorRealmId",
              @"executionRealmId", @"stages", @"repairs", @"handoff"
            ]);
            NSString *ns = nameSpace(s);
            [debugSources addObject:@{@"identity" : ident, @"session" : s}];
            FSC3Check(![sids containsObject:s[@"debugSessionId"]]);
            [sids addObject:s[@"debugSessionId"]];
            NSDictionary *owner = FSC3Obj(s[@"owner"]);
            FSC3Exact(owner, @[ @"moduleId", @"sessionId" ]);
            FSC3Id(owner[@"moduleId"]);
            FSC3Id(owner[@"sessionId"]);
            if (![status isEqual:@"completed"]) {
              FSC3Check(![namespaces containsObject:ns]);
              [namespaces addObject:ns];
              NSString *ownerKey =
                  [NSString stringWithFormat:@"%@\n%@", owner[@"moduleId"], owner[@"sessionId"]];
              FSC3Check(!owners[ownerKey] || [owners[ownerKey] isEqual:key]);
              owners[ownerKey] = key;
            }
            FSC3Id(s[@"creatorRealmId"]);
            if (!FSC3Null(s[@"executionRealmId"]))
              FSC3Id(s[@"executionRealmId"]);
            NSArray *ss = FSC3Arr(s[@"stages"]);
            FSC3Cap(ss.count <= 256);
            NSMutableSet *ownStages = [NSMutableSet new];
            for (id st in ss) {
              NSString *sp = path(st);
              FSC3Match(sp, @"^staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*$");
              FSC3Check(![ownStages containsObject:sp] && ![stages containsObject:sp]);
              [ownStages addObject:sp];
              [stages addObject:sp];
            }
            NSArray *repairs = FSC3Arr(s[@"repairs"]);
            FSC3Cap(repairs.count <= 256);
            for (id rawRepair in repairs) {
              NSDictionary *rp = FSC3Obj(rawRepair);
              FSC3Exact(rp, @[ @"journal", @"stage", @"target", @"quarantine" ]);
              NSString *journal = path(rp[@"journal"]);
              FSC3Match(journal, @"^journals/debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*\\.json$");
              FSC3Check(![journals containsObject:journal]);
              [journals addObject:journal];
              NSString *base = [[journal substringFromIndex:9] stringByDeletingPathExtension];
              NSString *target = path(rp[@"target"], 331),
                       *prefix = [NSString stringWithFormat:@"installed/%@/", ns];
              FSC3Check(
                  [ownStages containsObject:path(rp[@"stage"])] &&
                  [path(rp[@"quarantine"]) isEqual:[@"quarantine/" stringByAppendingString:base]] &&
                  [target hasPrefix:prefix]);
              FSC3Digest([target substringFromIndex:prefix.length]);
            }
            if (!FSC3Null(s[@"handoff"]))
              handoff(s[@"handoff"]);
          }
        }
      }
    }
    NSDictionary *ref = FSC3Obj(h[@"references"]);
    if ([domain isEqual:@"network"]) {
      FSC3Exact(ref, @[ @"legacyNegative" ]);
      if (!FSC3Null(ref[@"legacyNegative"]))
        asset(ref[@"legacyNegative"]);
    } else if ([domain isEqual:@"storage"])
      FSC3Exact(ref, @[]);
    else if ([domain isEqual:@"image"]) {
      FSC3Exact(ref, @[ @"selection" ]);
      if (!FSC3Null(ref[@"selection"])) {
        identity(ref[@"selection"]);
        BOOL found = NO;
        for (NSString *kind in @[ @"live", @"legacy" ])
          for (NSDictionary *row in FSC3Arr(h[kind]))
            if ([row[@"identity"] isEqual:ref[@"selection"]] &&
                ![row[@"status"] isEqual:@"completed"])
              found = YES;
        FSC3Check(found);
      }
    } else {
      FSC3Exact(ref, @[ @"handoffEscrow" ]);
      if (!FSC3Null(ref[@"handoffEscrow"])) {
        NSDictionary *es = FSC3Obj(ref[@"handoffEscrow"]);
        FSC3Exact(es, @[
          @"sourceIdentity", @"targetGeneration", @"restoreTicket", @"eligibleIdentity",
          @"debugSessionId", @"moduleId", @"namespace", @"link", @"digest", @"expiresAt"
        ]);
        identity(es[@"sourceIdentity"]);
        nameSpace(es);
        FSC3Id(es[@"restoreTicket"]);
        NSDictionary *source = es[@"sourceIdentity"];
        BOOL found = NO;
        for (NSDictionary *entry in debugSources) {
          NSDictionary *session = entry[@"session"];
          if ([entry[@"identity"] isEqual:source] &&
              [session[@"debugSessionId"] isEqual:es[@"debugSessionId"]] &&
              [session[@"moduleId"] isEqual:es[@"moduleId"]] &&
              [session[@"namespace"] isEqual:es[@"namespace"]])
            found = YES;
        }
        FSC3Check(found);
        long long target = FSC3Integer(es[@"targetGeneration"]);
        FSC3Check(target > FSC3Integer(source[@"generation"]) && target <= generation &&
                  [source[@"environment"] isEqual:currentEnv]);
        if (!FSC3Null(es[@"eligibleIdentity"])) {
          NSDictionary *eligible = FSC3Obj(es[@"eligibleIdentity"]);
          identity(eligible);
          FSC3Check(FSC3Integer(eligible[@"generation"]) == target);
          for (NSString *k in @[ @"installation", @"appId", @"environment", @"accountId" ])
            FSC3Check([source[k] isEqual:eligible[k]]);
        }
        handoff(
            @{@"link" : es[@"link"], @"digest" : es[@"digest"], @"expiresAt" : es[@"expiresAt"]});
      }
    }
  }
  NSString *result(id raw) {
    NSDictionary *r = FSC3Obj(raw);
    FSC3Version(r[@"protocolVersion"], 3);
    NSString *operation = FSC3Id(r[@"operationId"]), *status = FSC3Text(r[@"status"]);
    if ([@[ @"ready", @"blocked" ] containsObject:status]) {
      if ([status isEqual:@"ready"]) {
        FSC3Exact(
            r,
            @[ @"protocolVersion", @"operationId", @"fence", @"state", @"status", @"enrollment" ]);
        NSDictionary *m = FSC3Obj(r[@"enrollment"]);
        FSC3Check([[NSSet setWithArray:m.allKeys] isEqual:[NSSet setWithArray:FSC3Domains()]]);
        NSMutableSet *ids = [NSMutableSet new];
        for (NSString *d in m) {
          NSDictionary *e = FSC3Obj(m[d]);
          enrollment(e);
          FSC3Check(![ids containsObject:e[@"coverageId"]] &&
                    [e[@"environment"] isEqual:r[@"state"][@"fence"][@"environment"]] &&
                    FSC3Integer(e[@"startGeneration"]) <=
                        FSC3Integer(r[@"state"][@"fence"][@"generation"]));
          [ids addObject:e[@"coverageId"]];
        }
      } else {
        FSC3Exact(r, @[
          @"protocolVersion", @"operationId", @"fence", @"state", @"status", @"reason", @"domains"
        ]);
        FSC3Check([@[ @"migration-required", @"recovery-required", @"capacity" ]
            containsObject:r[@"reason"]]);
        NSArray *ds = FSC3Arr(r[@"domains"]);
        FSC3Check(ds.count >= 1 && ds.count <= 4 && [NSSet setWithArray:ds].count == ds.count);
        for (id d in ds)
          FSC3Check([FSC3Domains() containsObject:d]);
      }
      fence(r[@"fence"]);
      publicState(r[@"state"]);
      NSDictionary *request = r[@"fence"], *response = r[@"state"][@"fence"];
      for (NSString *k in
           @[ @"installation", @"bootId", @"realmId", @"environment", @"generation" ])
        FSC3Check([request[k] isEqual:response[k]]);
      FSC3Check(FSC3Integer(response[@"revision"]) >= FSC3Integer(request[@"revision"]));
    } else if ([status isEqual:@"prepared"]) {
      FSC3Exact(r, @[
        @"protocolVersion", @"operationId", @"identity", @"currentFence", @"transitionTicket",
        @"status"
      ]);
      identity(r[@"identity"]);
      fence(r[@"currentFence"]);
      FSC3Id(r[@"transitionTicket"]);
      FSC3Check([r[@"identity"][@"environment"] isEqual:r[@"currentFence"][@"environment"]] &&
                [r[@"identity"][@"generation"] isEqual:r[@"currentFence"][@"generation"]]);
    } else if ([status isEqual:@"acknowledged"]) {
      FSC3Exact(r, @[
        @"protocolVersion", @"operationId", @"previousIdentity", @"currentFence", @"cleanupTicket",
        @"status", @"state", @"confirmations"
      ]);
      identity(r[@"previousIdentity"]);
      fence(r[@"currentFence"]);
      FSC3Id(r[@"cleanupTicket"]);
      publicState(r[@"state"]);
      confirmations(r[@"confirmations"], YES);
      NSDictionary *previous = r[@"previousIdentity"], *f = r[@"currentFence"], *s = r[@"state"],
                   *sf = s[@"fence"];
      FSC3Check([previous[@"environment"] isEqual:f[@"environment"]] &&
                FSC3Integer(previous[@"generation"]) < FSC3Integer(f[@"generation"]) &&
                [s[@"phase"] isEqual:@"transitioning"] && !FSC3Bool(s[@"cleanupPending"]));
      for (NSString *k in
           @[ @"installation", @"bootId", @"realmId", @"environment", @"generation" ])
        FSC3Check([f[k] isEqual:sf[k]]);
      FSC3Check(FSC3Integer(sf[@"revision"]) > FSC3Integer(f[@"revision"]));
    } else
      FSC3Fail();
    return operation;
  }
  void migration(id raw, NSDictionary *network) {
    NSDictionary *m = FSC3Obj(raw);
    FSC3Exact(m, @[
      @"id", @"phase", @"sourceDigests", @"targetDigests", @"completedDomains",
      @"legacyNetworkAsset"
    ]);
    FSC3Id(m[@"id"]);
    FSC3Check([@[ @"preparing", @"publishing" ] containsObject:m[@"phase"]]);
    NSDictionary *src = FSC3Obj(m[@"sourceDigests"]), *dst = FSC3Obj(m[@"targetDigests"]);
    for (NSDictionary *map in @[ src, dst ])
      for (id d in map) {
        FSC3Check([FSC3Domains() containsObject:d]);
        FSC3Digest(map[d]);
      }
    NSArray *complete = FSC3Arr(m[@"completedDomains"]);
    FSC3Check(complete.count <= 4 && [NSSet setWithArray:complete].count == complete.count);
    for (id d in complete)
      FSC3Check([FSC3Domains() containsObject:d] && src[d] && dst[d]);
    if (!FSC3Null(m[@"legacyNetworkAsset"])) {
      asset(m[@"legacyNetworkAsset"]);
      FSC3Check([m[@"legacyNetworkAsset"] isEqual:network[@"references"][@"legacyNegative"]]);
    }
  }
  NSDictionary *validate(NSDictionary *v) {
    FSC3Tree(v);
    FSC3Exact(v, @[
      @"formatVersion", @"fence", @"phase", @"accountId", @"expiresAt", @"credentials", @"pending",
      @"refresh", @"receipts", @"order", @"lifecycle", @"debugHead", @"networkHead",
      @"lifecycleReceipts"
    ]);
    NSMutableDictionary *base = [v mutableCopy];
    [base removeObjectsForKeys:@[
      @"lifecycle", @"debugHead", @"networkHead", @"receipts", @"order", @"lifecycleReceipts"
    ]];
    NSDictionary *rs = @{
      @"receipts" : v[@"receipts"],
      @"order" : v[@"order"],
      @"lifecycleReceipts" : v[@"lifecycleReceipts"]
    };
    NSDictionary *sizes = @{
      @"base" : @(FSC3JSON(base).length),
      @"lifecycle" : @(FSC3JSON(v[@"lifecycle"]).length),
      @"debug" : @(FSC3JSON(v[@"debugHead"]).length),
      @"network" : @(FSC3JSON(v[@"networkHead"]).length),
      @"receipts" : @(FSC3JSON(rs).length),
      @"whole" : @(FSC3JSON(v).length)
    };
    FSC3Cap([sizes[@"base"] unsignedLongLongValue] <= 98304 &&
            [sizes[@"lifecycle"] unsignedLongLongValue] <= 65536 &&
            [sizes[@"debug"] unsignedLongLongValue] <= 393216 &&
            [sizes[@"network"] unsignedLongLongValue] <= 131072 &&
            [sizes[@"receipts"] unsignedLongLongValue] <= 196608 &&
            [sizes[@"whole"] unsignedLongLongValue] <= 901120);
    FSC3Version(v[@"formatVersion"], 3);
    id p = v[@"pending"];
    NSDictionary *state = @{
      @"fence" : v[@"fence"],
      @"phase" : v[@"phase"],
      @"accountId" : v[@"accountId"],
      @"expiresAt" : v[@"expiresAt"],
      @"cleanupPending" : @(!FSC3Null(p) && !FSC3Bool(FSC3Obj(p)[@"acked"]))
    };
    publicState(state);
    if ([v[@"phase"] isEqual:@"authenticated"]) {
      credentials(v[@"credentials"]);
      FSC3Check([v[@"credentials"][@"expiresAt"] isEqual:v[@"expiresAt"]] && FSC3Null(p));
    } else
      FSC3Check(FSC3Null(v[@"credentials"]));
    if (!FSC3Null(v[@"refresh"])) {
      NSDictionary *r = FSC3Obj(v[@"refresh"]);
      FSC3Exact(r, @[ @"ticket", @"deadline", @"bootId", @"realmId" ]);
      FSC3Id(r[@"ticket"]);
      FSC3Id(r[@"bootId"]);
      FSC3Id(r[@"realmId"]);
      FSC3Integer(r[@"deadline"]);
      FSC3Check(FSC3Null(p) && [v[@"phase"] isEqual:@"authenticated"]);
    }
    NSDictionary *life = FSC3Obj(v[@"lifecycle"]), *network = FSC3Obj(v[@"networkHead"]);
    if (!FSC3Null(life[@"migration"]))
      migration(life[@"migration"], network);
    NSMutableDictionary *projection = [life mutableCopy];
    projection[@"migration"] = NSNull.null;
    @try {
      FSLV3RetainedSnapshot(state, p, projection, app, installation, @{@"lifecycleBytes" : @65536});
    } @catch (NSException *e) {
      if ([e.reason isEqual:@"E_IDENTITY_METADATA_CAPACITY"])
        FSC3Cap(NO);
      FSC3Fail();
    }
    if (!FSC3Null(life[@"candidateAuthorization"]) &&
        [@[ @"logout", @"expire", @"revoke" ] containsObject:p[@"intent"]])
      FSC3Check(FSC3Null(life[@"candidateAuthorization"][@"identity"][@"accountId"]));
    head(v[@"debugHead"], @"debug", life, state);
    head(network, @"network", life, state);
    if (!FSC3Null(life[@"cleanupConfirmation"])) {
      NSDictionary *proofs = FSC3Obj(life[@"cleanupConfirmation"][@"domains"]),
                   *enroll = FSC3Obj(life[@"enrollment"]);
      for (NSString *d in proofs) {
        NSDictionary *proof = FSC3Obj(proofs[d]);
        FSC3Check(enroll[d] && [proof[@"coverageId"] isEqual:enroll[d][@"coverageId"]]);
        if ([d isEqual:@"debug"] || [d isEqual:@"network"])
          FSC3Check(
              FSC3Integer(proof[@"headRevision"]) <=
              FSC3Integer(v[[d isEqual:@"debug"] ? @"debugHead" : @"networkHead"][@"revision"]));
      }
    }
    NSMutableSet *seen = [NSMutableSet new];
    NSDictionary *legacy = FSC3Obj(v[@"receipts"]);
    NSArray *order = FSC3Arr(v[@"order"]);
    FSC3Check(order.count == legacy.count && [NSSet setWithArray:order].count == order.count &&
              [[NSSet setWithArray:order] isEqual:[NSSet setWithArray:legacy.allKeys]]);
    for (id operation in order) {
      FSC3Id(operation);
      NSDictionary *e = FSC3Obj(legacy[operation]);
      FSC3Exact(e, e[@"cleanupPrevious"] ? @[ @"requestHash", @"receipt", @"cleanupPrevious" ]
                                         : @[ @"requestHash", @"receipt" ]);
      if (e[@"cleanupPrevious"])
        publicState(e[@"cleanupPrevious"]);
      FSC3Digest(e[@"requestHash"]);
      NSDictionary *r = FSC3Obj(e[@"receipt"]);
      FSC3Exact(r, @[ @"operationId", @"status", @"code", @"state", @"ticket" ]);
      FSC3Check([r[@"operationId"] isEqual:operation] &&
                [@[ @"committed", @"rejected" ] containsObject:r[@"status"]] && [@[
                  @"OK", @"STALE_FENCE", @"STORAGE_UNAVAILABLE", @"CLEANUP_REQUIRED", @"EXPIRED",
                  @"CANCELLED"
                ] containsObject:r[@"code"]] &&
                ([r[@"status"] isEqual:@"committed"] == [r[@"code"] isEqual:@"OK"]));
      publicState(r[@"state"]);
      if (!FSC3Null(r[@"ticket"]))
        FSC3Id(r[@"ticket"]);
      [seen addObject:operation];
    }
    NSArray *receipts = FSC3Arr(v[@"lifecycleReceipts"]);
    for (id rawEntry in receipts) {
      NSDictionary *e = FSC3Obj(rawEntry);
      FSC3Exact(e, @[ @"operationId", @"requestCommitment", @"result" ]);
      NSString *operation = FSC3Id(e[@"operationId"]);
      FSC3Digest(e[@"requestCommitment"]);
      FSC3Check([operation isEqual:result(e[@"result"])] && ![seen containsObject:operation]);
      [seen addObject:operation];
    }
    FSC3Cap(seen.count <= 256);
    return sizes;
  }
};
// Strict UTF-8/JSON parser. Numbers are checked in decimal text BEFORE Foundation
// can round them. Duplicate keys include equivalent escaped spellings.
class FSC3Parser {
  NSString *s;
  NSUInteger p = 0;
  void ws() {
    while (p < s.length &&
           [@" \n\r\t" rangeOfString:[s substringWithRange:NSMakeRange(p, 1)]].location !=
               NSNotFound)
      p++;
  }
  unichar peek() {
    FSC3Check(p < s.length);
    return [s characterAtIndex:p];
  }
  void take(unichar c) {
    ws();
    FSC3Check(peek() == c);
    p++;
  }
  NSString *string() {
    take('"');
    NSMutableString *out = [NSMutableString new];
    unichar buffer[256];
    NSUInteger used = 0;
    auto flush = [&]() {
      if (used) {
        CFStringAppendCharacters((__bridge CFMutableStringRef)out, buffer, used);
        used = 0;
      }
    };
    auto append = [&](unichar unit) {
      buffer[used++] = unit;
      if (used == 256)
        flush();
    };
    while (p < s.length) {
      unichar c = [s characterAtIndex:p++];
      if (c == '"') {
        flush();
        FSC3Tree(out);
        return out;
      }
      FSC3Check(c >= 32);
      if (c != '\\') {
        append(c);
        continue;
      }
      FSC3Check(p < s.length);
      unichar e = [s characterAtIndex:p++];
      switch (e) {
      case '"':
      case '\\':
      case '/':
        append(e);
        break;
      case 'b':
        append('\b');
        break;
      case 'f':
        append('\f');
        break;
      case 'n':
        append('\n');
        break;
      case 'r':
        append('\r');
        break;
      case 't':
        append('\t');
        break;
      case 'u': {
        FSC3Check(p + 4 <= s.length);
        NSString *hex = [s substringWithRange:NSMakeRange(p, 4)];
        FSC3Match(hex, @"^[a-fA-F0-9]{4}$");
        unsigned n = 0;
        FSC3Check([[NSScanner scannerWithString:hex] scanHexInt:&n]);
        append((unichar)n);
        p += 4;
        break;
      }
      default:
        FSC3Fail();
      }
    }
    FSC3Fail();
    return nil;
  }
  NSNumber *number() {
    NSUInteger start = p;
    while (p < s.length &&
           [@"-+0123456789.eE" rangeOfString:[s substringWithRange:NSMakeRange(p, 1)]].location !=
               NSNotFound)
      p++;
    NSString *raw = [s substringWithRange:NSMakeRange(start, p - start)];
    FSC3Check(raw.length <= 1024);
    FSC3Match(raw, @"^-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?$");
    BOOL negative = [raw hasPrefix:@"-"];
    NSString *body = negative ? [raw substringFromIndex:1] : raw;
    NSRange er = [body rangeOfString:@"e" options:NSCaseInsensitiveSearch];
    NSString *mantissa = er.location == NSNotFound ? body : [body substringToIndex:er.location];
    NSString *exp = er.location == NSNotFound ? @"0" : [body substringFromIndex:er.location + 1];
    NSRange dot = [mantissa rangeOfString:@"."];
    long long fractional =
        dot.location == NSNotFound ? 0 : (long long)(mantissa.length - dot.location - 1);
    NSString *digits = [mantissa stringByReplacingOccurrencesOfString:@"." withString:@""];
    while (digits.length && [digits hasPrefix:@"0"])
      digits = [digits substringFromIndex:1];
    if (digits.length == 0)
      return @0;
    BOOL expNegative = [exp hasPrefix:@"-"];
    if ([exp hasPrefix:@"-"] || [exp hasPrefix:@"+"])
      exp = [exp substringFromIndex:1];
    while (exp.length && [exp hasPrefix:@"0"])
      exp = [exp substringFromIndex:1];
    FSC3Check(exp.length <= 6);
    long long exponent = [exp longLongValue] * (expNegative ? -1 : 1);
    long long scale = fractional - exponent;
    if (scale > 0) {
      FSC3Check((unsigned long long)scale < digits.length);
      NSString *tail = [digits substringFromIndex:digits.length - (NSUInteger)scale];
      FSC3Check([[tail stringByTrimmingCharactersInSet:[NSCharacterSet
                                                           characterSetWithCharactersInString:@"0"]]
                    length] == 0);
      digits = [digits substringToIndex:digits.length - (NSUInteger)scale];
    } else if (scale < 0) {
      FSC3Check((long long)digits.length - scale <= 16);
      digits = [digits stringByAppendingString:[@"" stringByPaddingToLength:(NSUInteger)-scale
                                                                 withString:@"0"
                                                            startingAtIndex:0]];
    }
    FSC3Check(digits.length <= 16);
    unsigned long long n = strtoull(digits.UTF8String, NULL, 10);
    FSC3Check(n <= 9007199254740991ULL && (!negative || n <= 1));
    return @(negative ? -(long long)n : (long long)n);
  }
  id value(NSUInteger depth) {
    FSC3Check(depth <= 64);
    ws();
    unichar c = peek();
    if (c == '{') {
      p++;
      NSMutableDictionary *o = [NSMutableDictionary new];
      ws();
      if (peek() == '}') {
        p++;
        return o;
      }
      while (YES) {
        NSString *k = string();
        FSC3Check(o[k] == nil);
        take(':');
        o[k] = value(depth + 1);
        ws();
        if (peek() == '}') {
          p++;
          return o;
        }
        take(',');
      }
    }
    if (c == '[') {
      p++;
      NSMutableArray *a = [NSMutableArray new];
      ws();
      if (peek() == ']') {
        p++;
        return a;
      }
      while (YES) {
        [a addObject:value(depth + 1)];
        ws();
        if (peek() == ']') {
          p++;
          return a;
        }
        take(',');
      }
    }
    if (c == '"')
      return string();
    for (NSString *literal in @[ @"true", @"false", @"null" ])
      if (c == [literal characterAtIndex:0]) {
        FSC3Check(p + literal.length <= s.length &&
                  [[s substringWithRange:NSMakeRange(p, literal.length)] isEqual:literal]);
        p += literal.length;
        return [literal isEqual:@"true"] ? @YES : [literal isEqual:@"false"] ? @NO : NSNull.null;
      }
    return number();
  }

public:
  FSC3Parser(NSString *text) : s(text) {
  }
  id parse() {
    id v = value(0);
    ws();
    FSC3Check(p == s.length);
    return v;
  }
};
static NSDictionary *FSC3Validate(NSDictionary *value, NSString *appId, NSString *installation) {
  @try {
    return FSC3Validator(appId, installation).validate(value);
  } @catch (NSException *e) {
    if ([e.name isEqual:FSC3Error])
      @throw;
    FSC3Fail();
    return nil;
  }
}
static NSData *FSC3Encode(NSDictionary *value, NSString *appId, NSString *installation) {
  FSC3Validate(value, appId, installation);
  return [FSC3JSON(value) copy];
}
static NSDictionary *FSC3Decode(NSData *bytes, NSString *appId, NSString *installation) {
  FSC3Check([bytes isKindOfClass:NSData.class]);
  FSC3Cap(bytes.length <= 901120);
  const uint8_t *raw = (const uint8_t *)bytes.bytes;
  FSC3Check(!(bytes.length >= 3 && raw[0] == 0xef && raw[1] == 0xbb && raw[2] == 0xbf));
  NSString *s = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
  FSC3Check(s != nil);
  NSDictionary *v = FSC3Obj(FSC3Parser(s).parse());
  FSC3Validate(v, appId, installation);
  return v;
}
