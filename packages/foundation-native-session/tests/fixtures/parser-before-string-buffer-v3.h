// Frozen parser from 18bf35a, class name only renamed.
// Differential control only; production includes remain authoritative.
class FSC3ParserBeforeStringBuffer {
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
    while (p < s.length) {
      unichar c = [s characterAtIndex:p++];
      if (c == '"') {
        FSC3Tree(out);
        return out;
      }
      FSC3Check(c >= 32);
      if (c != '\\') {
        [out appendFormat:@"%C", c];
        continue;
      }
      FSC3Check(p < s.length);
      unichar e = [s characterAtIndex:p++];
      switch (e) {
      case '"':
      case '\\':
      case '/':
        [out appendFormat:@"%C", e];
        break;
      case 'b':
        [out appendString:@"\b"];
        break;
      case 'f':
        [out appendString:@"\f"];
        break;
      case 'n':
        [out appendString:@"\n"];
        break;
      case 'r':
        [out appendString:@"\r"];
        break;
      case 't':
        [out appendString:@"\t"];
        break;
      case 'u': {
        FSC3Check(p + 4 <= s.length);
        NSString *hex = [s substringWithRange:NSMakeRange(p, 4)];
        FSC3Match(hex, @"^[a-fA-F0-9]{4}$");
        unsigned n = 0;
        FSC3Check([[NSScanner scannerWithString:hex] scanHexInt:&n]);
        [out appendFormat:@"%C", (unichar)n];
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
  FSC3ParserBeforeStringBuffer(NSString *text) : s(text) {
  }
  id parse() {
    id v = value(0);
    ws();
    FSC3Check(p == s.length);
    return v;
  }
};
