#import "FoundationSessionPayloadCodecV3.h"
#include "fixtures/parser-before-string-buffer-v3.h"
#include <initializer_list>
#include <stdio.h>
static unsigned cases = 0;
static id outcome(NSString *text, bool candidate) {
  @try {
    id v = candidate ? FSC3Parser(text).parse()
                     : FSC3ParserBeforeStringBuffer(text).parse();
    return @[ @"ok", v ];
  } @catch (NSException *e) {
    return @[ @"error", e.name, e.reason ?: (id)NSNull.null ];
  }
}
static void check(NSString *text) {
  id a = outcome(text, false), b = outcome(text, true);
  if (![a isEqual:b]) {
    fprintf(stderr, "mismatch at case %u\n", cases);
    exit(1);
  }
  cases++;
}
int main(int argc, char **argv) {
  @autoreleasepool {
    for (unsigned n = 0; n <= 65535; n++) {
      @autoreleasepool {
        check([NSString stringWithFormat:@"\"\\u%04x\"", n]);
        unichar units[] = {'"', (unichar)n, '"'};
        check([NSString stringWithCharacters:units length:3]);
      }
    }
    for (unsigned n = 0; n < 1024; n++) {
      @autoreleasepool {
        check([NSString stringWithFormat:@"\"\\u%04x\\u%04x\"", 0xd800 + n,
                                         0xdc00 + (n * 37) % 1024]);
        for (unsigned len : {254u, 255u, 256u, 257u, 511u, 512u}) {
          NSString *pad = [@"" stringByPaddingToLength:len
                                            withString:@"a"
                                       startingAtIndex:0];
          check([NSString
              stringWithFormat:@"\"%@\\u%04x\\u%04x\\n\\t\\\\\\\"\\/\"", pad,
                               0xd800 + n, 0xdc00 + (n * 37) % 1024]);
        }
      }
    }
    NSArray *invalid = @[
      @"",
      @"\"",
      @"\"abc",
      @"\"a\\",
      @"\"\\x\"",
      @"\"\\u\"",
      @"\"\\u000\"",
      @"\"\\u00g0\"",
      @"{\"a\":0,\"\\u0061\":1}",
      @"[0,]",
      @"{\"a\":0,}",
      @"[1]x",
      @"01",
      @"1.5",
      @"9007199254740992",
      @"-2",
      @"1e9999999",
      @"truex",
      @"[",
      @"{"
    ];
    for (NSString *text in invalid)
      check(text);
    for (unsigned depth = 0; depth < 68; depth++) {
      NSString *a = [@"" stringByPaddingToLength:depth
                                      withString:@"["
                                 startingAtIndex:0];
      NSString *b = [@"" stringByPaddingToLength:depth
                                      withString:@"]"
                                 startingAtIndex:0];
      check([NSString stringWithFormat:@"%@null%@", a, b]);
    }
    unsigned state = 0x12345678;
    for (unsigned round = 0; round < 4096; round++) {
      @autoreleasepool {
        NSMutableString *text = [NSMutableString stringWithString:@"\""];
        for (unsigned j = 0; j < round % 300; j++) {
          state = state * 1664525 + 1013904223;
          [text appendFormat:@"\\u%04x", state >> 16];
        }
        [text appendString:@"\""];
        check(text);
      }
    }
    NSString *large = [@"" stringByPaddingToLength:200000
                                        withString:@"abcdef中文😀"
                                   startingAtIndex:0];
    NSData *encoded = [NSJSONSerialization dataWithJSONObject:@[ large ]
                                                      options:0
                                                        error:nil];
    check([[NSString alloc] initWithData:encoded
                                encoding:NSUTF8StringEncoding]);
    if (argc != 2) {
      fprintf(stderr, "Shared fixture path required\n");
      return 2;
    }
    NSDictionary *fixture = [NSJSONSerialization
        JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])]
                   options:0
                     error:nil];
    FSC3Check(fixture != nil);
    for (NSDictionary *item in fixture[@"cases"]) {
      NSData *bytes = FSC3JSON(item[@"ios"]);
      check([[NSString alloc] initWithData:bytes
                                  encoding:NSUTF8StringEncoding]);
    }
    printf("{\"status\":\"PASS_EXACT_PARSER_OUTCOME_DIFFERENTIAL\",\"cases\":%"
           "u}\n",
           cases);
  }
}
