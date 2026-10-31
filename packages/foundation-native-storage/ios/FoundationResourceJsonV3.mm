#import "FoundationResourceJsonV3.h"
#include <string>
#include <cmath>
#include <limits>

static void FRRequire(BOOL value, NSString *code = @"E_RESOURCE_JSON") {
  if (!value)
    @throw [NSException exceptionWithName:code reason:code userInfo:nil];
}
static std::string FRPlain(NSString *literal, NSUInteger budget) {
  std::string input(literal.UTF8String), digits;
  size_t at = 0;
  bool negative = false;
  if (input[at] == '-') {
    negative = true;
    at++;
  }
  int64_t fraction = 0;
  while (at < input.size() && input[at] != '.' && input[at] != 'e' && input[at] != 'E')
    digits += input[at++];
  if (at < input.size() && input[at] == '.') {
    at++;
    while (at < input.size() && input[at] != 'e' && input[at] != 'E') {
      digits += input[at++];
      fraction++;
    }
  }
  int64_t exponent = 0;
  if (at < input.size()) {
    at++;
    bool minus = false;
    if (input[at] == '-' || input[at] == '+')
      minus = input[at++] == '-';
    while (at < input.size()) {
      FRRequire(exponent <= 2000000, @"E_RESOURCE_JSON_BUDGET");
      exponent = exponent * 10 + (input[at++] - '0');
    }
    if (minus)
      exponent = -exponent;
  }
  auto first = digits.find_first_not_of('0');
  if (first == std::string::npos)
    return "0";
  digits.erase(0, first);
  int64_t scale = fraction - exponent;
  while (digits.size() > 1 && digits.back() == '0') {
    digits.pop_back();
    scale--;
  }
  FRRequire(scale >= -(int64_t)budget && scale <= (int64_t)budget && digits.size() <= budget,
            @"E_RESOURCE_JSON_BUDGET");
  std::string out;
  if (scale <= 0)
    out = digits + std::string((size_t)-scale, '0');
  else if ((size_t)scale >= digits.size())
    out = "0." + std::string((size_t)scale - digits.size(), '0') + digits;
  else
    out = digits.substr(0, digits.size() - scale) + "." + digits.substr(digits.size() - scale);
  if (negative)
    out = "-" + out;
  FRRequire(out.size() <= budget, @"E_RESOURCE_JSON_BUDGET");
  return out;
}
// Preserve the exact numeric token. NSNumber/double conversion before typed
// validation could turn 9007199254740991.0000000001 into an accepted integer.
@interface FRNumberV3 : NSNumber
@property(nonatomic, copy) NSString *literal;
@end
@implementation FRNumberV3
- (const char *)objCType {
  return @encode(double);
}
- (void)getValue:(void *)value {
  double n = self.doubleValue;
  memcpy(value, &n, sizeof(n));
}
- (double)doubleValue {
  return strtod(self.literal.UTF8String, nullptr);
}
- (float)floatValue {
  return (float)self.doubleValue;
}
- (long long)longLongValue {
  return (long long)self.doubleValue;
}
- (unsigned long long)unsignedLongLongValue {
  return (unsigned long long)self.doubleValue;
}
- (NSInteger)integerValue {
  return (NSInteger)self.doubleValue;
}
- (NSUInteger)unsignedIntegerValue {
  return (NSUInteger)self.doubleValue;
}
- (int)intValue {
  return (int)self.doubleValue;
}
- (BOOL)boolValue {
  return self.doubleValue != 0;
}
- (NSString *)stringValue {
  return self.literal;
}
- (NSString *)descriptionWithLocale:(id)locale {
  return self.literal;
}
- (NSString *)description {
  return self.literal;
}
- (id)copyWithZone:(NSZone *)zone {
  return self;
}
- (NSComparisonResult)compare:(NSNumber *)other {
  return [[NSDecimalNumber decimalNumberWithString:self.literal]
      compare:[NSDecimalNumber decimalNumberWithString:other.stringValue]];
}
- (BOOL)isEqualToNumber:(NSNumber *)other {
  return [self compare:other] == NSOrderedSame;
}
@end

class FRReaderV3 {
  NSString *text;
  NSUInteger position = 0, nodes = 0;
  unichar peek() {
    return position < text.length ? [text characterAtIndex:position] : 0;
  }
  void space() {
    while (position < text.length &&
           (peek() == ' ' || peek() == '\r' || peek() == '\n' || peek() == '\t'))
      position++;
  }
  void take(unichar value) {
    space();
    FRRequire(position < text.length && peek() == value);
    position++;
  }
  static bool digit(unichar c) {
    return c >= '0' && c <= '9';
  }
  id number() {
    NSUInteger start = position;
    if (peek() == '-')
      position++;
    if (peek() == '0')
      position++;
    else {
      FRRequire(peek() >= '1' && peek() <= '9');
      while (digit(peek()))
        position++;
    }
    if (peek() == '.') {
      position++;
      FRRequire(digit(peek()));
      while (digit(peek()))
        position++;
    }
    if (peek() == 'e' || peek() == 'E') {
      position++;
      if (peek() == '+' || peek() == '-')
        position++;
      FRRequire(digit(peek()));
      while (digit(peek()))
        position++;
    }
    FRRequire(position - start <= 128, @"E_RESOURCE_JSON_NUMBER");
    NSString *token = [text substringWithRange:NSMakeRange(start, position - start)];
    FRRequire(std::isfinite(strtod(token.UTF8String, nullptr)), @"E_RESOURCE_JSON_NUMBER");
    FRNumberV3 *result = [FRNumberV3 new];
    result.literal = token;
    return result;
  }
  NSString *string() {
    FRRequire(peek() == '"');
    position++;
    NSMutableString *out = [NSMutableString new];
    BOOL closed = NO;
    while (position < text.length) {
      unichar c = [text characterAtIndex:position++];
      if (c == '"') {
        closed = YES;
        break;
      }
      FRRequire(c >= 0x20, @"E_RESOURCE_JSON_STRING");
      if (c == '\\') {
        FRRequire(position < text.length);
        c = [text characterAtIndex:position++];
        switch (c) {
        case '"':
        case '\\':
        case '/':
          break;
        case 'b':
          c = '\b';
          break;
        case 'f':
          c = '\f';
          break;
        case 'n':
          c = '\n';
          break;
        case 'r':
          c = '\r';
          break;
        case 't':
          c = '\t';
          break;
        case 'u': {
          FRRequire(text.length - position >= 4);
          c = 0;
          for (unsigned i = 0; i < 4; i++) {
            unichar x = [text characterAtIndex:position++];
            int n = x >= '0' && x <= '9'   ? x - '0'
                    : x >= 'A' && x <= 'F' ? x - 'A' + 10
                    : x >= 'a' && x <= 'f' ? x - 'a' + 10
                                           : -1;
            FRRequire(n >= 0);
            c = (c << 4) | n;
          }
          break;
        }
        default:
          FRRequire(NO);
        }
      }
      [out appendFormat:@"%C", c];
    }
    FRRequire(closed);
    for (NSUInteger i = 0; i < out.length; i++) {
      unichar c = [out characterAtIndex:i];
      if (c >= 0xd800 && c <= 0xdbff) {
        FRRequire(++i < out.length);
        c = [out characterAtIndex:i];
        FRRequire(c >= 0xdc00 && c <= 0xdfff);
      } else
        FRRequire(!(c >= 0xdc00 && c <= 0xdfff));
    }
    return out;
  }
  id literal(NSString *word, id result) {
    FRRequire(text.length - position >= word.length &&
              [[text substringWithRange:NSMakeRange(position, word.length)] isEqual:word]);
    position += word.length;
    return result;
  }
  id value(NSUInteger depth) {
    FRRequire(depth <= 64 && ++nodes <= 131072, @"E_RESOURCE_JSON_COMPLEXITY");
    space();
    FRRequire(position < text.length);
    switch (peek()) {
    case '{': {
      position++;
      space();
      NSMutableDictionary *out = [NSMutableDictionary new];
      if (peek() == '}') {
        position++;
        return out;
      }
      while (true) {
        space();
        NSString *key = string();
        FRRequire(out[key] == nil, @"E_RESOURCE_JSON_DUPLICATE");
        take(':');
        out[key] = value(depth + 1);
        space();
        if (peek() == '}') {
          position++;
          return out;
        }
        take(',');
      }
    }
    case '[': {
      position++;
      space();
      NSMutableArray *out = [NSMutableArray new];
      if (peek() == ']') {
        position++;
        return out;
      }
      while (true) {
        [out addObject:value(depth + 1)];
        space();
        if (peek() == ']') {
          position++;
          return out;
        }
        take(',');
      }
    }
    case '"':
      return string();
    case 't':
      return literal(@"true", @YES);
    case 'f':
      return literal(@"false", @NO);
    case 'n':
      return literal(@"null", NSNull.null);
    default:
      return number();
    }
  }

public:
  FRReaderV3(NSString *source) : text(source) {
  }
  id read() {
    id result = value(0);
    space();
    FRRequire(position == text.length, @"E_RESOURCE_JSON_TRAILING");
    return result;
  }
};
id FoundationResourceParseJsonV3(NSData *data, NSUInteger limit) {
  FRRequire(data.length > 0 && data.length <= limit, @"E_RESOURCE_JSON_BUDGET");
  NSString *text = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  FRRequire(text != nil, @"E_RESOURCE_JSON_UTF8");
  return FRReaderV3(text).read();
}
static void FRAppend(NSMutableData *out, NSString *text, NSUInteger limit) {
  NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
  FRRequire(data != nil && out.length <= limit && data.length <= limit - out.length,
            @"E_RESOURCE_JSON_BUDGET");
  [out appendData:data];
}
static void FRWrite(id value, NSMutableData *out, NSUInteger limit, NSUInteger depth,
                    NSUInteger *nodes) {
  FRRequire(depth <= 64 && ++*nodes <= 131072, @"E_RESOURCE_JSON_COMPLEXITY");
  if (value == NSNull.null)
    FRAppend(out, @"null", limit);
  else if ([value isKindOfClass:NSDictionary.class]) {
    FRAppend(out, @"{", limit);
    BOOL first = YES;
    NSArray *keys = [[value allKeys] sortedArrayUsingComparator:^NSComparisonResult(id a, id b) {
      FRRequire([a isKindOfClass:NSString.class] && [b isKindOfClass:NSString.class]);
      NSUInteger length = MIN([a length], [b length]);
      for (NSUInteger i = 0; i < length; i++) {
        unichar left = [a characterAtIndex:i], right = [b characterAtIndex:i];
        if (left < right)
          return NSOrderedAscending;
        if (left > right)
          return NSOrderedDescending;
      }
      return [a length] < [b length]   ? NSOrderedAscending
             : [a length] > [b length] ? NSOrderedDescending
                                       : NSOrderedSame;
    }];
    for (id key in keys) {
      FRRequire([key isKindOfClass:NSString.class]);
      if (!first)
        FRAppend(out, @",", limit);
      first = NO;
      FRWrite(key, out, limit, depth + 1, nodes);
      FRAppend(out, @":", limit);
      FRWrite(value[key], out, limit, depth + 1, nodes);
    }
    FRAppend(out, @"}", limit);
  } else if ([value isKindOfClass:NSArray.class]) {
    FRAppend(out, @"[", limit);
    BOOL first = YES;
    for (id item in value) {
      if (!first)
        FRAppend(out, @",", limit);
      first = NO;
      FRWrite(item, out, limit, depth + 1, nodes);
    }
    FRAppend(out, @"]", limit);
  } else if ([value isKindOfClass:NSString.class]) {
    NSMutableString *quoted = [NSMutableString stringWithString:@"\""];
    for (NSUInteger i = 0; i < [value length]; i++) {
      unichar c = [value characterAtIndex:i];
      if (c >= 0xd800 && c <= 0xdbff) {
        FRRequire(i + 1 < [value length]);
        unichar low = [value characterAtIndex:++i];
        FRRequire(low >= 0xdc00 && low <= 0xdfff);
        [quoted appendFormat:@"%C%C", c, low];
        continue;
      }
      FRRequire(!(c >= 0xdc00 && c <= 0xdfff));
      switch (c) {
      case '\\':
        [quoted appendString:@"\\\\"];
        break;
      case '"':
        [quoted appendString:@"\\\""];
        break;
      case '\b':
        [quoted appendString:@"\\b"];
        break;
      case '\f':
        [quoted appendString:@"\\f"];
        break;
      case '\n':
        [quoted appendString:@"\\n"];
        break;
      case '\r':
        [quoted appendString:@"\\r"];
        break;
      case '\t':
        [quoted appendString:@"\\t"];
        break;
      default:
        if (c < 0x20)
          [quoted appendFormat:@"\\u%04x", (unsigned)c];
        else
          [quoted appendFormat:@"%C", c];
      }
    }
    [quoted appendString:@"\""];
    FRAppend(out, quoted, limit);
  } else if ([value isKindOfClass:NSNumber.class]) {
    if (CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID())
      FRAppend(out, [value boolValue] ? @"true" : @"false", limit);
    else {
      FRRequire(std::isfinite([value doubleValue]), @"E_RESOURCE_JSON_NUMBER");
      std::string plain = FRPlain([value stringValue], limit);
      FRAppend(out, [NSString stringWithUTF8String:plain.c_str()], limit);
    }
  } else
    FRRequire(NO, @"E_RESOURCE_JSON_TYPE");
}
NSData *FoundationResourceJsonBytesV3(id value, NSUInteger limit) {
  NSMutableData *out = [NSMutableData new];
  NSUInteger nodes = 0;
  FRWrite(value, out, limit, 0, &nodes);
  return out;
}
int64_t FoundationResourceUIntV3(id value, int64_t minimum) {
  FRRequire([value isKindOfClass:NSNumber.class] &&
                CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID(),
            @"E_RESOURCE_NUMBER");
  std::string plain = FRPlain([value stringValue], 1048576);
  FRRequire(plain.find('.') == std::string::npos && plain.size() <= 17, @"E_RESOURCE_NUMBER");
  char *end = nullptr;
  errno = 0;
  long long number = strtoll(plain.c_str(), &end, 10);
  FRRequire(errno == 0 && end && *end == 0 && number >= minimum && number <= 9007199254740991LL,
            @"E_RESOURCE_NUMBER");
  return number;
}
void FoundationResourceExactV3(id value, NSArray<NSString *> *keys) {
  FRRequire([value isKindOfClass:NSDictionary.class] &&
                [[NSSet setWithArray:[value allKeys]] isEqual:[NSSet setWithArray:keys]],
            @"E_RESOURCE_SCHEMA");
}
NSDictionary *FoundationResourceIdentityJsonV3(FoundationResourceIdentityV3 *v) {
  return @{
    @"installation" : v.installation,
    @"appId" : v.appId,
    @"environment" : v.environment,
    @"accountId" : v.accountId ?: NSNull.null,
    @"generation" : @(v.generation)
  };
}
FoundationResourceIdentityV3 *FoundationResourceIdentityFromJsonV3(NSDictionary *v) {
  FoundationResourceExactV3(
      v, @[ @"installation", @"appId", @"environment", @"accountId", @"generation" ]);
  return [[FoundationResourceIdentityV3 alloc]
      initWithInstallation:v[@"installation"]
                     appId:v[@"appId"]
               environment:v[@"environment"]
                 accountId:v[@"accountId"] == NSNull.null ? nil : v[@"accountId"]
                generation:FoundationResourceUIntV3(v[@"generation"], 0)];
}
FoundationResourceFenceV3 *FoundationResourceFenceFromJsonV3(NSDictionary *v) {
  FoundationResourceExactV3(
      v, @[ @"installation", @"bootId", @"realmId", @"environment", @"generation", @"revision" ]);
  return [[FoundationResourceFenceV3 alloc]
      initWithInstallation:v[@"installation"]
                    bootId:v[@"bootId"]
                   realmId:v[@"realmId"]
               environment:v[@"environment"]
                generation:FoundationResourceUIntV3(v[@"generation"], 0)
                  revision:FoundationResourceUIntV3(v[@"revision"], 0)];
}
