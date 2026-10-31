#pragma once
#import <Foundation/Foundation.h>
#import "ResourceSessionAuthorityV3.h"
NS_ASSUME_NONNULL_BEGIN
/// Strict native wire3 JSON. Parsing precedes any Foundation JSON conversion:
/// duplicate keys, malformed Unicode and inexact UInt conversion are rejected.
FOUNDATION_EXPORT id FoundationResourceParseJsonV3(NSData *data, NSUInteger limit);
FOUNDATION_EXPORT NSData *FoundationResourceJsonBytesV3(id value, NSUInteger limit);
FOUNDATION_EXPORT int64_t FoundationResourceUIntV3(id value, int64_t minimum);
FOUNDATION_EXPORT void FoundationResourceExactV3(id value, NSArray<NSString *> *keys);
FOUNDATION_EXPORT FoundationResourceIdentityV3 *
FoundationResourceIdentityFromJsonV3(NSDictionary *value);
FOUNDATION_EXPORT FoundationResourceFenceV3 *FoundationResourceFenceFromJsonV3(NSDictionary *value);
FOUNDATION_EXPORT NSDictionary *
FoundationResourceIdentityJsonV3(FoundationResourceIdentityV3 *identity);
NS_ASSUME_NONNULL_END
