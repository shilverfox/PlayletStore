#pragma once
#import <Foundation/Foundation.h>
static inline NSDictionary *FoundationAppStoreAuthorize(id raw, NSString *actualAppId, NSDictionary *scope, NSArray *targets, NSString **errorCode) {
  *errorCode = @"E_INVALID_ARGUMENT";
  NSSet *scopeKeys = [NSSet setWithArray:@[@"appId", @"binaryAppId", @"environment", @"platform", @"channel"]];
  NSSet *keys = [scopeKeys setByAddingObjectsFromSet:[NSSet setWithArray:@[@"protocolVersion", @"targetId", @"uri"]]];
  if (![raw isKindOfClass:NSDictionary.class]) return nil;
  NSDictionary *input = raw;
  if (![[NSSet setWithArray:input.allKeys] isEqual:keys]) return nil;
  id protocol = input[@"protocolVersion"];
  if (![protocol isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)protocol) == CFBooleanGetTypeID() || ![protocol isEqual:@1]) return nil;
  for (NSString *key in keys) {
    if ([key isEqual:@"protocolVersion"]) continue;
    id value = input[key];
    if (![value isKindOfClass:NSString.class] || [value length] == 0 || [value length] > 256 || [value rangeOfCharacterFromSet:[NSCharacterSet controlCharacterSet]].location != NSNotFound) return nil;
  }
  if (targets.count == 0) { *errorCode = @"E_UNSUPPORTED"; return nil; }
  *errorCode = @"E_TARGET_REJECTED";
  if (targets.count > 64 || ![[NSSet setWithArray:scope.allKeys] isEqual:scopeKeys] || ![scope[@"platform"] isEqual:@"ios"] || ![scope[@"binaryAppId"] isEqual:actualAppId]) return nil;
  for (NSString *key in scopeKeys) if (![input[key] isEqual:scope[key]]) return nil;
  NSDictionary *selected = nil;
  for (NSDictionary *target in targets) if ([target[@"targetId"] isEqual:input[@"targetId"]]) { if (selected) return nil; selected = target; }
  if (!selected) return nil;
  for (NSString *key in scopeKeys) if (![input[key] isEqual:selected[key]]) return nil;
  if (![input[@"uri"] isEqual:selected[@"uri"]]) return nil;
  NSURLComponents *uri = [NSURLComponents componentsWithString:selected[@"uri"]];
  if (![uri.scheme isEqual:@"https"] || uri.host.length == 0 || uri.user || uri.password || uri.fragment) return nil;
  if ([selected[@"distribution"] isEqual:@"internal"]) { if (uri.query) return nil; }
  else if ([selected[@"distribution"] isEqual:@"public"]) {
    NSString *text = selected[@"uri"];
    NSRegularExpression *pattern = [NSRegularExpression regularExpressionWithPattern:@"^https://itunes\\.apple\\.com/app/id[1-9][0-9]{0,19}$" options:0 error:nil];
    if ([pattern numberOfMatchesInString:text options:0 range:NSMakeRange(0,text.length)] != 1) return nil;
  } else return nil;
  *errorCode = nil;
  return selected;
}
