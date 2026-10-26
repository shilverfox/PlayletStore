#pragma once
#import <Foundation/Foundation.h>

// Pure transport scheme policy shared by request/download/upload and remote
// image validation. Callers still validate URL structure, host, credentials,
// fragments, ownership and bounds before creating a task.
static inline BOOL FoundationTransportAllowsSchemeHost(NSString *scheme, NSString *host) {
  if ([scheme isEqualToString:@"https"]) return YES;
#if defined(FOUNDATION_PRODUCTION)
  return NO;
#else
  // Preserve the legacy internal Debug/Release loopback exception exactly.
  return [scheme isEqualToString:@"http"] &&
    ([host isEqualToString:@"localhost"] || [host isEqualToString:@"127.0.0.1"]);
#endif
}
