#pragma once
#import <Foundation/Foundation.h>
#include <arpa/inet.h>
#include <cmath>
#include <climits>
// Complete native-private ingress-only codec. No IO, clock, MAC/key/floor,
// Session authority, React registration, token minting or execution grant.
namespace FDIC1 {
static NSString *const Error = @"FoundationDeepLinkInboxCodecV1";
static const unsigned long long Max = 9007199254740991ULL, MaxTTL = 900000;
static const NSUInteger MaxPlain = 524288, MaxLink = 16384, MaxRecords = 128, MaxPending = 32;
static inline void Fail() {
  @throw [NSException exceptionWithName:Error reason:@"E_INVALID_REQUEST" userInfo:nil];
}
static inline void Check(BOOL ok) {
  if (!ok)
    Fail();
}
static inline void Cap(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:Error reason:@"E_CAPACITY" userInfo:nil];
}
static inline NSString *Text(id v) {
  Check([v isKindOfClass:NSString.class]);
  return v;
}
static inline NSDictionary *Obj(id v) {
  Check([v isKindOfClass:NSDictionary.class]);
  return v;
}
static inline NSArray *Arr(id v) {
  Check([v isKindOfClass:NSArray.class]);
  return v;
}
static inline void Exact(id v, NSArray *keys) {
  Obj(v);
  Check([[NSSet setWithArray:[v allKeys]] isEqual:[NSSet setWithArray:keys]]);
}
static inline NSString *Match(id v, NSString *pattern) {
  NSString *s = Text(v);
  NSRange r = [s rangeOfString:pattern options:NSRegularExpressionSearch];
  Check(r.location == 0 && r.length == s.length);
  return s;
}
static inline NSString *Id(id v) { return Match(v, @"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$"); }
static inline NSString *App(id v) { return Match(v, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$"); }
static inline NSString *UUID(id v) {
  return Match(v, @"^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$");
}
static inline NSData *UTF8(NSString *s) {
  Text(s);
  for (NSUInteger i = 0; i < s.length; i++) {
    unichar c = [s characterAtIndex:i];
    if (CFStringIsSurrogateHighCharacter(c)) {
      Check(i + 1 < s.length && CFStringIsSurrogateLowCharacter([s characterAtIndex:++i]));
    } else
      Check(!CFStringIsSurrogateLowCharacter(c));
  }
  NSData *b = [s dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
  Check(b != nil);
  return b;
}
// Exact decimal lexeme semantics matching bounded Java BigDecimal. Exponent and
// scale validity precede zero normalization; no enormous padding allocation.
static inline unsigned long long Decimal(NSString *raw) {
  Check(raw.length > 0 && raw.length <= 1024);
  Match(raw, @"^-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?$");
  BOOL negative = [raw hasPrefix:@"-"];
  NSString *body = negative ? [raw substringFromIndex:1] : raw;
  NSRange er = [body rangeOfString:@"e" options:NSCaseInsensitiveSearch];
  NSString *mant = er.location == NSNotFound ? body : [body substringToIndex:er.location];
  NSString *exp = er.location == NSNotFound ? @"0" : [body substringFromIndex:er.location + 1];
  BOOL en = [exp hasPrefix:@"-"];
  if ([exp hasPrefix:@"-"] || [exp hasPrefix:@"+"])
    exp = [exp substringFromIndex:1];
  while (exp.length > 1 && [exp hasPrefix:@"0"])
    exp = [exp substringFromIndex:1];
  Check(exp.length <= 10);
  unsigned long long magnitude = strtoull(exp.UTF8String, NULL, 10);
  Check(magnitude <= INT_MAX);
  long long exponent = (long long)magnitude * (en ? -1 : 1);
  NSRange dot = [mant rangeOfString:@"."];
  long long fraction = dot.location == NSNotFound ? 0 : (long long)(mant.length - dot.location - 1),
            scale = fraction - exponent;
  Check(scale >= INT_MIN && scale <= INT_MAX);
  NSString *digits = [mant stringByReplacingOccurrencesOfString:@"." withString:@""];
  while (digits.length && [digits hasPrefix:@"0"])
    digits = [digits substringFromIndex:1];
  if (!digits.length)
    return 0;
  Check(!negative);
  if (scale > 0) {
    Check((unsigned long long)scale < digits.length);
    NSString *tail = [digits substringFromIndex:digits.length - (NSUInteger)scale];
    Check([tail stringByTrimmingCharactersInSet:[NSCharacterSet
                                                    characterSetWithCharactersInString:@"0"]]
              .length == 0);
    digits = [digits substringToIndex:digits.length - (NSUInteger)scale];
  } else if (scale < 0) {
    Check((long long)digits.length - scale <= 16);
    digits = [digits stringByAppendingString:[@"" stringByPaddingToLength:(NSUInteger)-scale
                                                               withString:@"0"
                                                          startingAtIndex:0]];
  }
  Check(digits.length <= 16);
  unsigned long long n = strtoull(digits.UTF8String, NULL, 10);
  Check(n <= Max);
  return n;
}
static inline unsigned long long UInt(id v, unsigned long long minimum = 0) {
  Check([v isKindOfClass:NSNumber.class] &&
        CFGetTypeID((__bridge CFTypeRef)v) != CFBooleanGetTypeID());
  unsigned long long n = Decimal([v stringValue]);
  Check(n >= minimum);
  return n;
}
struct Scope {
  NSString *appId, *installation, *platform;
  Scope(NSString *a, NSString *i, NSString *p)
      : appId([a copy]), installation([i copy]), platform([p copy]) {};
};
static inline void ValidScope(const Scope &s) {
  App(s.appId);
  UUID(s.installation);
  Check([s.platform isEqual:@"ios"]);
}
static inline void NoControls(NSString *s) {
  UTF8(s);
  Check([s rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound);
}
static inline int Hex(unichar c) {
  if (c >= '0' && c <= '9')
    return c - '0';
  if (c >= 'a' && c <= 'f')
    return c - 'a' + 10;
  if (c >= 'A' && c <= 'F')
    return c - 'A' + 10;
  Fail();
  return -1;
}
static inline NSString *Percent(NSString *s) {
  NSMutableData *b = [NSMutableData new];
  for (NSUInteger i = 0; i < s.length;) {
    unichar c = [s characterAtIndex:i];
    if (c == '%') {
      Check(i + 2 < s.length);
      uint8_t v = (uint8_t)(Hex([s characterAtIndex:i + 1]) * 16 + Hex([s characterAtIndex:i + 2]));
      [b appendBytes:&v length:1];
      i += 3;
    } else if (c == '+') {
      uint8_t v = 32;
      [b appendBytes:&v length:1];
      i++;
    } else {
      NSUInteger n = CFStringIsSurrogateHighCharacter(c) ? 2 : 1;
      Check(i + n <= s.length);
      [b appendData:UTF8([s substringWithRange:NSMakeRange(i, n)])];
      i += n;
    }
  }
  // Foundation strips an initial UTF8 BOM. A form component must not lose this
  // Cf scalar and accidentally turn a different key/target into an accepted URL.
  const uint8_t *raw = (const uint8_t *)b.bytes;
  Check(!(b.length >= 3 && raw[0] == 0xef && raw[1] == 0xbb && raw[2] == 0xbf));
  NSString *r = [[NSString alloc] initWithData:b encoding:NSUTF8StringEncoding];
  Check(r != nil);
  UTF8(r);
  return r;
}
static inline BOOL Digits(NSString *s) {
  return s.length &&
         [s rangeOfCharacterFromSet:[[NSCharacterSet
                                        characterSetWithCharactersInString:@"0123456789"]
                                        invertedSet]]
                 .location == NSNotFound;
}
static inline BOOL IPv4(NSString *host) {
  NSArray *a = [host componentsSeparatedByString:@"."];
  if (a.count != 4)
    return NO;
  for (NSString *p in a) {
    if (!Digits(p) || p.length > 3 || (p.length > 1 && [p hasPrefix:@"0"]) || p.intValue > 255)
      return NO;
  }
  return YES;
}
static inline void Host(NSString *host) {
  if ([host hasPrefix:@"["]) {
    Check([host hasSuffix:@"]"]);
    NSString *v = [host substringWithRange:NSMakeRange(1, host.length - 2)];
    Check([v rangeOfString:@"%"].location == NSNotFound);
    if ([v rangeOfString:@"."].location != NSNotFound) {
      NSRange last = [v rangeOfString:@":" options:NSBackwardsSearch];
      Check(last.location != NSNotFound && IPv4([v substringFromIndex:last.location + 1]));
    }
    uint8_t addr[16];
    Check(inet_pton(AF_INET6, v.UTF8String, addr) == 1);
    return;
  }
  Check(host.length > 0);
  UTF8(host);
  for (NSUInteger i = 0; i < host.length; i++)
    Check([host characterAtIndex:i] < 128);
  if (IPv4(host))
    return;
  NSString *name = [host hasSuffix:@"."] ? [host substringToIndex:host.length - 1] : host;
  Check(name.length > 0);
  NSArray *labels = [name componentsSeparatedByString:@"."];
  for (NSString *label in labels) {
    Match(label, @"^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$");
    Check(![label.lowercaseString hasPrefix:@"xn--"]);
  }
  NSString *last = labels.lastObject;
  Check(!Digits(last) && ![last.lowercaseString hasPrefix:@"0x"]);
  if (labels.count > 1)
    Match([last substringToIndex:1], @"^[A-Za-z]$");
}
struct URI {
  NSString *scheme, *host, *path, *query;
  BOOL hasQuery;
};
// Raw strict hierarchical URI profile. Does not call Foundation URL repair,
// percent-normalize, perform DNS, or rewrite the stored original link.
static inline URI ParseURI(NSString *raw) {
  NoControls(raw);
  Check([raw rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location ==
        NSNotFound);
  for (NSUInteger i = 0; i < raw.length; i++) {
    unichar c = [raw characterAtIndex:i];
    Check([@"\"<>\\^`{}|" rangeOfString:[NSString stringWithCharacters:&c length:1]].location ==
          NSNotFound);
    if (c == '%') {
      Check(i + 2 < raw.length);
      Hex([raw characterAtIndex:i + 1]);
      Hex([raw characterAtIndex:i + 2]);
      i += 2;
    }
  }
  Check([raw rangeOfString:@"#"].location == NSNotFound);
  NSRange colon = [raw rangeOfString:@":"];
  Check(colon.location != NSNotFound);
  NSString *scheme = [raw substringToIndex:colon.location];
  Match(scheme, @"^[A-Za-z][A-Za-z0-9+.-]*$");
  NSString *rest = [raw substringFromIndex:colon.location + 1];
  Check([rest hasPrefix:@"//"]);
  rest = [rest substringFromIndex:2];
  NSRange end =
      [rest rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"/?"]];
  NSUInteger n = end.location == NSNotFound ? rest.length : end.location;
  NSString *authority = [rest substringToIndex:n];
  Check(authority.length > 0 && [authority rangeOfString:@"@"].location == NSNotFound);
  NSString *tail = [rest substringFromIndex:n];
  NSString *host = nil, *port = nil;
  if ([authority hasPrefix:@"["]) {
    NSRange close = [authority rangeOfString:@"]"];
    Check(close.location != NSNotFound);
    host = [authority substringToIndex:close.location + 1];
    NSString *suffix = [authority substringFromIndex:close.location + 1];
    Check(!suffix.length || [suffix hasPrefix:@":"]);
    if (suffix.length)
      port = [suffix substringFromIndex:1];
  } else {
    NSRange separator = [authority rangeOfString:@":"];
    host = separator.location == NSNotFound ? authority
                                            : [authority substringToIndex:separator.location];
    if (separator.location != NSNotFound)
      port = [authority substringFromIndex:separator.location + 1];
  }
  Host(host);
  if (port.length) {
    Check(Digits(port));
    while (port.length > 1 && [port hasPrefix:@"0"])
      port = [port substringFromIndex:1];
    Check(port.length <= 5 && port.intValue <= 65535);
  }
  NSRange query = [tail rangeOfString:@"?"];
  NSString *pathname = query.location == NSNotFound ? tail : [tail substringToIndex:query.location];
  Check([pathname rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"[]"]]
            .location == NSNotFound);
  return {scheme, host, pathname,
          query.location == NSNotFound ? nil : [tail substringFromIndex:query.location + 1],
          query.location != NSNotFound};
}
static inline void ValidatePrivateLink(NSString *link) {
  Text(link);
  Cap(link.length <= MaxLink);
  Cap(UTF8(link).length <= MaxLink);
  URI outer = ParseURI(link);
  Check([outer.scheme.lowercaseString isEqual:@"foundation-debug"] &&
        [outer.host isEqual:@"session"] && (!outer.path.length || [outer.path isEqual:@"/"]) &&
        outer.hasQuery);
  NSArray *parts = [outer.query componentsSeparatedByString:@"&"];
  Check(parts.count == 1);
  NSRange eq = [outer.query rangeOfString:@"="];
  Check(eq.location != NSNotFound &&
        [Percent([outer.query substringToIndex:eq.location]) isEqual:@"url"]);
  NSString *target = Percent([outer.query substringFromIndex:eq.location + 1]);
  NoControls(target);
  URI inner = ParseURI(target);
  Check([@[ @"http", @"https" ] containsObject:inner.scheme.lowercaseString]);
}
static inline unsigned long long Identity(NSDictionary *v, const Scope &s) {
  Exact(v, @[ @"installation", @"appId", @"environment", @"accountId", @"generation" ]);
  Id(v[@"installation"]);
  Check([App(v[@"appId"]) isEqual:s.appId] &&
        [@[ @"development", @"staging", @"production" ] containsObject:v[@"environment"]]);
  if (v[@"accountId"] != NSNull.null)
    Id(v[@"accountId"]);
  return UInt(v[@"generation"]);
}
static inline void Source(NSDictionary *v, const Scope &s, NSString *boot) {
  ValidScope(s);
  Id(boot);
  NSString *k = Text(v[@"kind"]);
  if ([k isEqual:@"fresh-unbound"])
    Exact(v, @[ @"kind" ]);
  else if ([k isEqual:@"identity"]) {
    Exact(v, @[ @"kind", @"identity" ]);
    Identity(Obj(v[@"identity"]), s);
  } else if ([k isEqual:@"restore-pending"]) {
    Exact(v, @[
      @"kind", @"sourceIdentity", @"ticket", @"targetGeneration", @"ownerBootId", @"ownerRealmId"
    ]);
    unsigned long long g = Identity(Obj(v[@"sourceIdentity"]), s);
    Check(g < Max && UInt(v[@"targetGeneration"], 1) == g + 1);
    Id(v[@"ticket"]);
    Check([Id(v[@"ownerBootId"]) isEqual:boot]);
    Id(v[@"ownerRealmId"]);
  } else
    Fail();
}
static inline unsigned long long Record(NSDictionary *v, const Scope &s, unsigned long long floor) {
  Exact(v, @[
    @"deliveryToken", @"ingressSeq", @"receivedAt", @"expiresAt", @"captureBootId", @"source",
    @"episodeId", @"link", @"state"
  ]);
  UUID(v[@"deliveryToken"]);
  UUID(v[@"episodeId"]);
  unsigned long long seq = UInt(v[@"ingressSeq"], 1), received = UInt(v[@"receivedAt"]),
                     expiry = UInt(v[@"expiresAt"], 1);
  Check(received <= floor && expiry > received && expiry - received <= MaxTTL);
  Source(Obj(v[@"source"]), s, Id(v[@"captureBootId"]));
  ValidatePrivateLink(Text(v[@"link"]));
  NSDictionary *state = Obj(v[@"state"]);
  NSString *kind = Text(state[@"kind"]);
  if ([kind isEqual:@"pending"])
    Exact(state, @[ @"kind" ]);
  else {
    Check([@[ @"expired", @"retired", @"rejected" ] containsObject:kind]);
    Exact(state, @[ @"kind", @"at" ]);
    unsigned long long at = UInt(state[@"at"]);
    Check(at >= received && at <= floor);
    if ([kind isEqual:@"expired"])
      Check(at >= expiry);
  }
  return seq;
}
static inline NSString *Quote(NSString *s) {
  UTF8(s);
  NSMutableString *out = [NSMutableString stringWithString:@"\""];
  for (NSUInteger i = 0; i < s.length; i++) {
    unichar c = [s characterAtIndex:i];
    if (c == '"')
      [out appendString:@"\\\""];
    else if (c == '\\')
      [out appendString:@"\\\\"];
    else if (c < 32)
      [out appendFormat:@"\\u%04x", c];
    else
      [out appendFormat:@"%C", c];
  }
  [out appendString:@"\""];
  return out;
}
static inline NSString *Canonical(id v, NSUInteger depth = 0) {
  Check(depth <= 24);
  if ([v isKindOfClass:NSDictionary.class]) {
    NSMutableArray *a = [NSMutableArray new];
    for (id k in [[v allKeys] sortedArrayUsingSelector:@selector(compare:)]) {
      Text(k);
      [a addObject:[NSString stringWithFormat:@"%@:%@", Quote(k), Canonical(v[k], depth + 1)]];
    }
    return [NSString stringWithFormat:@"{%@}", [a componentsJoinedByString:@","]];
  }
  if ([v isKindOfClass:NSArray.class]) {
    NSMutableArray *a = [NSMutableArray new];
    for (id x in v)
      [a addObject:Canonical(x, depth + 1)];
    return [NSString stringWithFormat:@"[%@]", [a componentsJoinedByString:@","]];
  }
  if ([v isKindOfClass:NSString.class])
    return Quote(v);
  if (v == NSNull.null)
    return @"null";
  if ([v isKindOfClass:NSNumber.class]) {
    if (CFGetTypeID((__bridge CFTypeRef)v) == CFBooleanGetTypeID())
      return [v boolValue] ? @"true" : @"false";
    return [NSString stringWithFormat:@"%llu", UInt(v)];
  }
  Fail();
  return nil;
}
struct Sizes {
  NSUInteger bytes, records, pending;
};
static inline Sizes Validate(NSDictionary *v, const Scope &s) {
  ValidScope(s);
  Exact(v, @[
    @"formatVersion", @"purpose", @"platform", @"appId", @"inboxInstallation", @"version",
    @"nextIngressSeq", @"timeFloor", @"records", @"episodes"
  ]);
  Check(UInt(v[@"formatVersion"]) == 1 && [v[@"purpose"] isEqual:@"native-deep-link-ingress-v1"] &&
        [v[@"platform"] isEqual:s.platform] && [App(v[@"appId"]) isEqual:s.appId] &&
        [UUID(v[@"inboxInstallation"]) isEqual:s.installation]);
  UInt(v[@"version"], 1);
  unsigned long long next = UInt(v[@"nextIngressSeq"], 1), floor = UInt(v[@"timeFloor"]);
  NSArray *records = Arr(v[@"records"]), *episodes = Arr(v[@"episodes"]);
  Cap(records.count <= MaxRecords && episodes.count <= MaxRecords);
  Check(records.count == episodes.count);
  NSMutableSet *tokens = [NSMutableSet new], *ids = [NSMutableSet new];
  NSMutableDictionary *byEpisode = [NSMutableDictionary new];
  unsigned long long previous = 0;
  NSUInteger pending = 0;
  for (id raw in records) {
    NSDictionary *r = Obj(raw);
    unsigned long long seq = Record(r, s, floor);
    Check(seq > previous && seq < next);
    previous = seq;
    Check(![tokens containsObject:r[@"deliveryToken"]] && ![ids containsObject:r[@"episodeId"]]);
    [tokens addObject:r[@"deliveryToken"]];
    [ids addObject:r[@"episodeId"]];
    byEpisode[r[@"episodeId"]] = r;
    if ([r[@"state"][@"kind"] isEqual:@"pending"])
      pending++;
  }
  Cap(pending <= MaxPending);
  NSMutableSet *seen = [NSMutableSet new];
  for (id raw in episodes) {
    NSDictionary *e = Obj(raw);
    Exact(e, @[ @"episodeId", @"deliveryToken", @"ingressSeq", @"expiresAt" ]);
    NSString *eid = UUID(e[@"episodeId"]);
    Check(![seen containsObject:eid]);
    [seen addObject:eid];
    NSDictionary *r = byEpisode[eid];
    Check(r && [UUID(e[@"deliveryToken"]) isEqual:r[@"deliveryToken"]] &&
          UInt(e[@"ingressSeq"], 1) == UInt(r[@"ingressSeq"], 1) &&
          UInt(e[@"expiresAt"], 1) == UInt(r[@"expiresAt"], 1));
  }
  NSUInteger bytes = UTF8(Canonical(v)).length;
  Cap(bytes <= MaxPlain);
  return {bytes, records.count, pending};
}
class Parser {
  NSString *s;
  NSUInteger p = 0;
  void ws() {
    while (p < s.length &&
           [@" \n\r\t" rangeOfString:[s substringWithRange:NSMakeRange(p, 1)]].location !=
               NSNotFound)
      p++;
  }
  unichar peek() {
    Check(p < s.length);
    return [s characterAtIndex:p];
  }
  void take(unichar c) {
    ws();
    Check(peek() == c);
    p++;
  }
  NSString *string() {
    take('"');
    NSMutableString *o = [NSMutableString new];
    while (p < s.length) {
      unichar c = [s characterAtIndex:p++];
      if (c == '"') {
        UTF8(o);
        return o;
      }
      Check(c >= 32);
      if (c != '\\') {
        [o appendFormat:@"%C", c];
        continue;
      }
      Check(p < s.length);
      unichar e = [s characterAtIndex:p++];
      switch (e) {
      case '"':
      case '\\':
      case '/':
        [o appendFormat:@"%C", e];
        break;
      case 'b':
        [o appendString:@"\b"];
        break;
      case 'f':
        [o appendString:@"\f"];
        break;
      case 'n':
        [o appendString:@"\n"];
        break;
      case 'r':
        [o appendString:@"\r"];
        break;
      case 't':
        [o appendString:@"\t"];
        break;
      case 'u': {
        Check(p + 4 <= s.length);
        unichar n = 0;
        for (int j = 0; j < 4; j++)
          n = (unichar)(n * 16 + Hex([s characterAtIndex:p++]));
        [o appendFormat:@"%C", n];
        break;
      }
      default:
        Fail();
      }
    }
    Fail();
    return nil;
  }
  id value(NSUInteger depth) {
    Check(depth <= 24);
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
        Check(o[k] == nil);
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
    for (NSString *lit in @[ @"true", @"false", @"null" ])
      if (c == [lit characterAtIndex:0]) {
        Check(p + lit.length <= s.length &&
              [[s substringWithRange:NSMakeRange(p, lit.length)] isEqual:lit]);
        p += lit.length;
        return [lit isEqual:@"true"] ? @YES : [lit isEqual:@"false"] ? @NO : NSNull.null;
      }
    NSUInteger start = p;
    while (p < s.length &&
           [@",]} \n\r\t" rangeOfString:[s substringWithRange:NSMakeRange(p, 1)]].location ==
               NSNotFound)
      p++;
    return @(Decimal([s substringWithRange:NSMakeRange(start, p - start)]));
  }

public:
  Parser(NSString *text) : s(text) {}
  id parse() {
    id v = value(0);
    ws();
    Check(p == s.length);
    return v;
  }
};
static inline NSDictionary *Copy(NSDictionary *v) { return Obj(Parser(Canonical(v)).parse()); }
static inline NSDictionary *Decode(NSData *raw, const Scope &s) {
  Check([raw isKindOfClass:NSData.class]);
  Cap(raw.length <= MaxPlain);
  const uint8_t *b = (const uint8_t *)raw.bytes;
  Check(!(raw.length >= 3 && b[0] == 0xef && b[1] == 0xbb && b[2] == 0xbf));
  NSString *text = [[NSString alloc] initWithData:raw encoding:NSUTF8StringEncoding];
  Check(text != nil);
  NSDictionary *v = Obj(Parser(text).parse());
  Validate(v, s);
  return Copy(v);
}
static inline NSData *Encode(NSDictionary *v, const Scope &s) {
  Validate(v, s);
  return [UTF8(Canonical(v)) copy];
}
static inline Sizes ValidateSuccessor(NSDictionary *before, NSDictionary *after, const Scope &s) {
  Validate(before, s);
  Sizes size = Validate(after, s);
  unsigned long long version = UInt(before[@"version"], 1),
                     oldNext = UInt(before[@"nextIngressSeq"], 1),
                     newNext = UInt(after[@"nextIngressSeq"], 1),
                     oldTime = UInt(before[@"timeFloor"]), newTime = UInt(after[@"timeFloor"]);
  Check(version < Max && UInt(after[@"version"], 1) == version + 1 && newNext >= oldNext &&
        newTime >= oldTime && newNext - oldNext <= MaxRecords);
  NSMutableDictionary *oldRows = [NSMutableDictionary new], *newRows = [NSMutableDictionary new],
                      *oldEpisodes = [NSMutableDictionary new],
                      *newEpisodes = [NSMutableDictionary new];
  for (NSDictionary *r in before[@"records"])
    oldRows[r[@"deliveryToken"]] = r;
  for (NSDictionary *r in after[@"records"])
    newRows[r[@"deliveryToken"]] = r;
  for (NSDictionary *e in before[@"episodes"])
    oldEpisodes[e[@"episodeId"]] = e;
  for (NSDictionary *e in after[@"episodes"])
    newEpisodes[e[@"episodeId"]] = e;
  for (NSString *token in oldRows) {
    NSDictionary *old = oldRows[token], *current = newRows[token], *state = old[@"state"];
    if (!current) {
      Check(![state[@"kind"] isEqual:@"pending"] && UInt(old[@"expiresAt"]) <= newTime);
    } else {
      NSMutableDictionary *a = [Copy(old) mutableCopy], *b = [Copy(current) mutableCopy];
      [a removeObjectForKey:@"state"];
      [b removeObjectForKey:@"state"];
      Check([Canonical(a) isEqual:Canonical(b)] &&
            [Canonical(oldEpisodes[old[@"episodeId"]])
                isEqual:Canonical(newEpisodes[current[@"episodeId"]])]);
      if (![state[@"kind"] isEqual:@"pending"])
        Check([Canonical(state) isEqual:Canonical(current[@"state"])]);
    }
  }
  NSMutableArray *fresh = [NSMutableArray new];
  for (NSDictionary *r in after[@"records"])
    if (!oldRows[r[@"deliveryToken"]])
      [fresh addObject:r];
  Check(fresh.count == newNext - oldNext);
  for (NSUInteger i = 0; i < fresh.count; i++) {
    NSDictionary *r = fresh[i];
    Check(UInt(r[@"ingressSeq"]) == oldNext + i && UInt(r[@"receivedAt"]) >= oldTime &&
          [r[@"state"][@"kind"] isEqual:@"pending"] && !oldEpisodes[r[@"episodeId"]]);
  }
  return size;
}
} // namespace FDIC1
