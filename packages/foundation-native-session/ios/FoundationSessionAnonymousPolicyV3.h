#pragma once
#import <Foundation/Foundation.h>
// Pure negative policy. Input has already passed the authenticated payload codec.
// No mutation, cleanup certificate, producer grant or caller-selected mode.
static void FoundationSessionRequireAnonymousSourceV3(NSDictionary *value) {
  NSDictionary *state =
      [value[@"state"] isKindOfClass:NSDictionary.class] ? value[@"state"] : value;
  id pending = value[@"pending"];
  NSDictionary *transition = [pending isKindOfClass:NSDictionary.class] ? pending : nil;
  id previous = transition[@"cleanupPrevious"];
  NSDictionary *life = value[@"lifecycle"];
  id auth = life[@"candidateAuthorization"];
  BOOL allowed =
      (state[@"accountId"] == nil || state[@"accountId"] == NSNull.null) &&
      (value[@"credentials"] == nil || value[@"credentials"] == NSNull.null) &&
      (previous == nil || previous == NSNull.null || previous[@"accountId"] == nil ||
       previous[@"accountId"] == NSNull.null) &&
      ![transition[@"kind"] isEqual:@"refresh"] &&
      (auth == nil || auth == NSNull.null || auth[@"identity"][@"accountId"] == NSNull.null);
  for (NSDictionary *candidate in life[@"candidates"])
    allowed = allowed && candidate[@"identity"][@"accountId"] == NSNull.null;
  if (!allowed)
    @throw [NSException exceptionWithName:@"FoundationSessionAuthenticationMode"
                                   reason:@"E_AUTHENTICATION_PROVIDER_REQUIRED"
                                 userInfo:nil];
}
