#pragma once
#import <Foundation/Foundation.h>
#import <CommonCrypto/CommonDigest.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <math.h>

// Shared by the production Session transaction and executable host/FS tests.
// This header never opens a second identity ledger or stores a plaintext link.
static inline void FDCheck(BOOL ok, NSString *code) {
  if (!ok) @throw [NSException exceptionWithName:@"FoundationDebugIdentity" reason:code userInfo:nil];
}
static inline BOOL FDId(id v) {
  return [v isKindOfClass:NSString.class] && [v length] > 0 && [v length] <= 256 &&
    [v rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound;
}
static inline BOOL FDInt(id v) {
  return [v isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)v) != CFBooleanGetTypeID() &&
    isfinite([v doubleValue]) && [v doubleValue] >= 0 && [v doubleValue] <= 9007199254740991.0 && floor([v doubleValue]) == [v doubleValue];
}
static inline BOOL FDMatch(id v, NSString *pattern) {
  if(![v isKindOfClass:NSString.class])return NO;
  NSRange found=[v rangeOfString:pattern options:NSRegularExpressionSearch];return found.location==0&&found.length==[v length];
}
static inline void FDExact(id v, NSArray *keys) {
  FDCheck([v isKindOfClass:NSDictionary.class] && [[NSSet setWithArray:[v allKeys]] isEqual:[NSSet setWithArray:keys]], @"E_INVALID_REQUEST");
}
static inline NSData *FDJSON(id v) {
  NSData *data = [NSJSONSerialization dataWithJSONObject:v options:(NSJSONWritingSortedKeys|NSJSONWritingFragmentsAllowed) error:nil];
  FDCheck(data != nil, @"E_INVALID_REQUEST"); return data;
}
static inline id FDCopy(id v) { return [NSJSONSerialization JSONObjectWithData:FDJSON(v) options:(NSJSONReadingMutableContainers|NSJSONReadingFragmentsAllowed) error:nil]; }
static inline NSString *FDHash(NSData *data) {
  uint8_t bytes[CC_SHA256_DIGEST_LENGTH]; CC_SHA256(data.bytes, (CC_LONG)data.length, bytes);
  NSMutableString *s = [NSMutableString new]; for (NSUInteger i=0;i<sizeof(bytes);i++) [s appendFormat:@"%02x",bytes[i]]; return s;
}
static inline void FDIdentity(id v) {
  FDExact(v,@[@"installation",@"appId",@"environment",@"accountId",@"generation"]);
  for (NSString *k in @[@"installation",@"appId",@"environment"]) FDCheck(FDId(v[k]),@"E_INVALID_REQUEST");
  FDCheck((v[@"accountId"]==NSNull.null || FDId(v[@"accountId"])) && FDInt(v[@"generation"]) &&
    [@[@"development",@"staging",@"production"] containsObject:v[@"environment"]],@"E_INVALID_REQUEST");
}
static inline NSDictionary *FDStateIdentity(NSDictionary *s, NSString *app) {
  return @{@"installation":s[@"fence"][@"installation"],@"appId":app,@"environment":s[@"fence"][@"environment"],@"accountId":s[@"accountId"],@"generation":s[@"fence"][@"generation"]};
}
static inline void FDOwner(id v) { FDExact(v,@[@"moduleId",@"sessionId"]); FDCheck(FDId(v[@"moduleId"])&&FDId(v[@"sessionId"]),@"E_INVALID_REQUEST"); }
static inline BOOL FDPortable(id v) { return FDMatch(v,@"^[A-Za-z0-9_][A-Za-z0-9._-]*$"); }
static inline void FDNamespace(NSDictionary *s) {
  FDCheck(FDMatch(s[@"debugSessionId"],@"^[A-Za-z0-9][A-Za-z0-9._-]*$") && [s[@"debugSessionId"] length]<=256 && FDMatch(s[@"moduleId"],@"^[A-Za-z0-9][A-Za-z0-9._-]*$") && [s[@"moduleId"] length]<=256 && [s[@"namespace"] isKindOfClass:NSString.class] && [s[@"namespace"] length]<=256 &&
    [s[@"namespace"] isEqual:[NSString stringWithFormat:@"debug/%@/%@",s[@"debugSessionId"],s[@"moduleId"]]],@"E_DEBUG_OWNER");
}
static inline void FDStage(id s) { FDCheck(FDMatch(s,@"^staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*$")&&[s length]<=256,@"E_DEBUG_OWNER"); }
static inline void FDRepair(NSDictionary *r, NSDictionary *s) {
  FDExact(r,@[@"journal",@"stage",@"target",@"quarantine"]); FDStage(r[@"stage"]);
  NSString *prefix=@"journals/debug-v2-";
  FDCheck(FDMatch(r[@"journal"],@"^journals/debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*\\.json$") &&
    [s[@"stages"] containsObject:r[@"stage"]],@"E_DEBUG_OWNER");
  NSString *unique=[r[@"journal"] substringWithRange:NSMakeRange(prefix.length,[r[@"journal"] length]-prefix.length-5)];FDCheck([r[@"journal"] length]<=256&&[r[@"quarantine"] isKindOfClass:NSString.class]&&[r[@"quarantine"] length]<=256,@"E_DEBUG_OWNER");
  FDCheck([r[@"quarantine"] isEqual:[@"quarantine/debug-v2-" stringByAppendingString:unique]],@"E_DEBUG_OWNER");
  NSString *targetPrefix=[NSString stringWithFormat:@"installed/%@/",s[@"namespace"]];
  FDCheck([r[@"target"] isKindOfClass:NSString.class] && [r[@"target"] hasPrefix:targetPrefix] && FDMatch([r[@"target"] substringFromIndex:targetPrefix.length],@"^[a-f0-9]{64}$"),@"E_DEBUG_OWNER");
}
static inline void FDHandoff(id h) {
  FDExact(h,@[@"link",@"digest",@"expiresAt"]);
  FDCheck([h[@"link"] isKindOfClass:NSString.class] && [h[@"link"] length]>0 && [h[@"link"] length]<=16384 && [h[@"link"] hasPrefix:@"foundation-debug://session?url="] && [h[@"link"] rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location==NSNotFound && FDInt(h[@"expiresAt"]) && [h[@"expiresAt"] unsignedLongLongValue]>0 &&
    [h[@"digest"] isEqual:FDHash([h[@"link"] dataUsingEncoding:NSUTF8StringEncoding])],@"E_INVALID_REQUEST");
}
static inline NSMutableDictionary *FDRecord(NSDictionary *registry, NSDictionary *identity) {
  for (NSMutableDictionary *r in registry[@"records"]) if ([r[@"identity"] isEqual:identity]) return r; return nil;
}
static inline void FDValidateRegistry(id registry) {
  if (registry==NSNull.null) return;
  FDExact(registry,@[@"schemaVersion",@"records",@"handoffEscrow"]);
  FDCheck(FDInt(registry[@"schemaVersion"])&&[registry[@"schemaVersion"] isEqual:@2]&&[registry[@"records"] isKindOfClass:NSArray.class]&&[registry[@"records"] count]<=256,@"E_DEBUG_CAPACITY");
  NSMutableSet *identities=[NSMutableSet new],*paths=[NSMutableSet new],*namespaces=[NSMutableSet new],*owners=[NSMutableSet new];
  for (NSDictionary *r in registry[@"records"]) {
    FDExact(r,@[@"identity",@"status",@"sessions"]); FDIdentity(r[@"identity"]);
    NSString *key=FDHash(FDJSON(r[@"identity"])); FDCheck(![identities containsObject:key],@"E_DEBUG_OWNER"); [identities addObject:key];
    FDCheck([@[@"prepared",@"retiring",@"completed"] containsObject:r[@"status"]]&&[r[@"sessions"] isKindOfClass:NSArray.class]&&[r[@"sessions"] count]<=64,@"E_DEBUG_CAPACITY");
    NSMutableSet *sessionIds=[NSMutableSet new],*recordOwners=[NSMutableSet new];
    for (NSDictionary *s in r[@"sessions"]) {
      FDExact(s,@[@"debugSessionId",@"moduleId",@"namespace",@"owner",@"creatorRealmId",@"executionRealmId",@"stages",@"repairs",@"handoff"]); FDNamespace(s); FDOwner(s[@"owner"]);
      FDCheck(FDId(s[@"creatorRealmId"])&&(s[@"executionRealmId"]==NSNull.null||FDId(s[@"executionRealmId"])),@"E_INVALID_REQUEST");
      FDCheck(![sessionIds containsObject:s[@"debugSessionId"]],@"E_DEBUG_OWNER"); [sessionIds addObject:s[@"debugSessionId"]];
      if (![r[@"status"] isEqual:@"completed"]) {
        FDCheck(![namespaces containsObject:s[@"namespace"]],@"E_DEBUG_OWNER"); [namespaces addObject:s[@"namespace"]];
        NSString *owner=FDHash(FDJSON(s[@"owner"])); FDCheck(![owners containsObject:owner],@"E_DEBUG_OWNER"); [recordOwners addObject:owner];
      }
      FDCheck([s[@"stages"] isKindOfClass:NSArray.class]&&[s[@"stages"] count]<=256&&[s[@"repairs"] isKindOfClass:NSArray.class]&&[s[@"repairs"] count]<=256,@"E_DEBUG_CAPACITY");
      for (NSString *stage in s[@"stages"]) { FDStage(stage); FDCheck(![paths containsObject:stage],@"E_DEBUG_OWNER"); [paths addObject:stage]; }
      for (NSDictionary *repair in s[@"repairs"]) { FDRepair(repair,s); for(NSString *p in @[@"journal",@"quarantine"]) { FDCheck(![paths containsObject:repair[p]],@"E_DEBUG_OWNER"); [paths addObject:repair[p]]; } }
      if(s[@"handoff"]!=NSNull.null) FDHandoff(s[@"handoff"]);
    }
    [owners unionSet:recordOwners];
  }
  id e=registry[@"handoffEscrow"];
  if(e!=NSNull.null) {
    FDExact(e,@[@"sourceIdentity",@"targetGeneration",@"restoreTicket",@"eligibleIdentity",@"debugSessionId",@"moduleId",@"namespace",@"link",@"digest",@"expiresAt"]);
    FDIdentity(e[@"sourceIdentity"]); FDCheck(FDInt(e[@"targetGeneration"])&&FDId(e[@"restoreTicket"]),@"E_INVALID_REQUEST");
    if(e[@"eligibleIdentity"]!=NSNull.null) FDIdentity(e[@"eligibleIdentity"]); FDNamespace(e);
    FDHandoff(@{@"link":e[@"link"],@"digest":e[@"digest"],@"expiresAt":e[@"expiresAt"]});
    NSDictionary *source=FDRecord(registry,e[@"sourceIdentity"]); BOOL found=NO;
    for(NSDictionary *s in source[@"sessions"]) if([s[@"debugSessionId"] isEqual:e[@"debugSessionId"]]&&[s[@"moduleId"] isEqual:e[@"moduleId"]]&&[s[@"namespace"] isEqual:e[@"namespace"]])found=YES;
    FDCheck(found,@"E_DEBUG_OWNER");
  }
}
static inline void FDRegistryDomain(NSDictionary *state, NSString *app) {
  id registry=state[@"debugRegistry"]; if(!registry||registry==NSNull.null)return;
  NSDictionary *expected=FDStateIdentity(state,app);
  for(NSDictionary *r in registry[@"records"])for(NSString *k in @[@"installation",@"appId",@"environment"])FDCheck([r[@"identity"][k] isEqual:expected[k]],@"E_DEBUG_IDENTITY_UNAVAILABLE");
  id e=registry[@"handoffEscrow"];if(e!=NSNull.null){
    FDCheck([e[@"targetGeneration"] unsignedLongLongValue]>[e[@"sourceIdentity"][@"generation"] unsignedLongLongValue],@"E_DEBUG_IDENTITY_UNAVAILABLE");
    id eligible=e[@"eligibleIdentity"];if(eligible!=NSNull.null){
      FDCheck([eligible[@"generation"] isEqual:e[@"targetGeneration"]],@"E_DEBUG_IDENTITY_UNAVAILABLE");
      for(NSString *k in @[@"installation",@"appId",@"environment",@"accountId"])FDCheck([eligible[k] isEqual:e[@"sourceIdentity"][k]],@"E_DEBUG_IDENTITY_UNAVAILABLE");
    }
  }
}
static inline NSMutableDictionary *FDAddRecord(NSMutableDictionary *registry, NSDictionary *identity) {
  FDCheck([registry[@"records"] count]<256,@"E_DEBUG_CAPACITY");
  NSMutableDictionary *r=[@{@"identity":FDCopy(identity),@"status":@"prepared",@"sessions":[NSMutableArray new]} mutableCopy]; [registry[@"records"] addObject:r]; return r;
}
static inline void FDFullFence(NSDictionary *state, NSDictionary *input) {
  FDExact(input[@"fence"],@[@"installation",@"bootId",@"realmId",@"environment",@"generation",@"revision"]);
  for(NSString *k in @[@"installation",@"bootId",@"realmId",@"environment"])FDCheck(FDId(input[@"fence"][k]),@"E_INVALID_REQUEST");
  FDCheck(FDInt(input[@"fence"][@"generation"])&&FDInt(input[@"fence"][@"revision"]),@"E_INVALID_REQUEST");
  FDCheck([input[@"fence"] isEqual:state[@"fence"]],@"E_STALE_FENCE");
}
static inline void FDCurrent(NSDictionary *state, NSDictionary *input, NSString *app, unsigned long long now, BOOL candidate) {
  FDIdentity(input[@"identity"]);FDFullFence(state,input);
  NSDictionary *identity=input[@"identity"],*current=FDStateIdentity(state,app);
  for(NSString *k in @[@"installation",@"appId",@"environment",@"generation"])FDCheck([identity[k] isEqual:current[k]],@"E_STALE_FENCE");
  BOOL active=[@[@"anonymous",@"authenticated"] containsObject:state[@"phase"]]&&state[@"pending"]==NSNull.null;
  if(active) FDCheck([identity[@"accountId"] isEqual:current[@"accountId"]]&&(![state[@"phase"] isEqual:@"authenticated"]||[state[@"expiresAt"] unsignedLongLongValue]>now),@"E_STALE_FENCE");
  else FDCheck(candidate&&[state[@"phase"] isEqual:@"transitioning"]&&state[@"pending"]!=NSNull.null&&[state[@"pending"][@"acked"] boolValue],@"E_STALE_FENCE");
}
static inline NSMutableDictionary *FDOwned(NSMutableDictionary *record, NSDictionary *input) {
  FDNamespace(input);
  for(NSMutableDictionary *s in record[@"sessions"]) if([s[@"debugSessionId"] isEqual:input[@"debugSessionId"]]) {
    FDCheck([s[@"moduleId"] isEqual:input[@"moduleId"]]&&[s[@"namespace"] isEqual:input[@"namespace"]],@"E_DEBUG_OWNER"); return s;
  }
  FDCheck(NO,@"E_DEBUG_OWNER"); return nil;
}
static inline NSMutableDictionary *FDBind(NSMutableDictionary *registry, NSMutableDictionary *record, NSDictionary *input, NSString *realm) {
  FDNamespace(input); FDOwner(input[@"owner"]);
  for(NSMutableDictionary *s in record[@"sessions"]) if([s[@"debugSessionId"] isEqual:input[@"debugSessionId"]]) {
    FDCheck([s[@"moduleId"] isEqual:input[@"moduleId"]]&&[s[@"namespace"] isEqual:input[@"namespace"]]&&[s[@"owner"] isEqual:input[@"owner"]]&&[s[@"creatorRealmId"] isEqual:realm],@"E_DEBUG_OWNER");return s;
  }
  for(NSDictionary *r in registry[@"records"]) for(NSDictionary *s in r[@"sessions"]) {
    if([s[@"namespace"] isEqual:input[@"namespace"]]) FDCheck([r[@"status"] isEqual:@"completed"]&&![s[@"creatorRealmId"] isEqual:realm]&&![s[@"executionRealmId"] isEqual:realm],@"E_DEBUG_OWNER");
    if(r!=record&&![r[@"status"] isEqual:@"completed"])FDCheck(![s[@"owner"] isEqual:input[@"owner"]],@"E_DEBUG_OWNER");
  }
  FDCheck([record[@"sessions"] count]<64,@"E_DEBUG_CAPACITY");
  NSMutableDictionary *s=[@{@"debugSessionId":input[@"debugSessionId"],@"moduleId":input[@"moduleId"],@"namespace":input[@"namespace"],@"owner":FDCopy(input[@"owner"]),@"creatorRealmId":realm,@"executionRealmId":NSNull.null,@"stages":[NSMutableArray new],@"repairs":[NSMutableArray new],@"handoff":NSNull.null}mutableCopy];[record[@"sessions"] addObject:s];return s;
}
static inline NSDictionary *FDIdentityReceipt(NSDictionary *identity, NSString *status) { return @{@"protocolVersion":@2,@"identity":identity,@"status":status}; }
static inline NSMutableDictionary *FDSessionReceipt(NSDictionary *input, NSString *status) {
  return [@{@"protocolVersion":@2,@"identity":input[@"identity"],@"debugSessionId":input[@"debugSessionId"],@"namespace":input[@"namespace"],@"status":status}mutableCopy];
}
static inline NSArray *FDRequestKeys(NSString *op) {
  if([@[@"beginIdentityCleanup",@"completeIdentityCleanup"] containsObject:op])return @[@"protocolVersion",@"identity"];
  NSMutableArray *keys=[@[@"protocolVersion",@"identity",@"fence"] mutableCopy];
  if(![@[@"prepareIdentity",@"consumeIdentityHandoff"] containsObject:op])[keys addObjectsFromArray:@[@"debugSessionId",@"moduleId",@"namespace"]];
  if([@[@"registerIdentitySession",@"registerIdentityHandoff",@"consumeIdentityHandoff",@"clearIdentityHandoff"] containsObject:op])[keys addObject:@"owner"];
  if([op isEqual:@"registerIdentityStage"])[keys addObject:@"stage"];
  if([op isEqual:@"registerIdentityRepair"])[keys addObjectsFromArray:@[@"journal",@"stage",@"target",@"quarantine"]];
  if([op isEqual:@"registerIdentityHandoff"])[keys addObjectsFromArray:@[@"link",@"digest",@"expiresAt"]];if([op isEqual:@"clearIdentityHandoff"])[keys addObject:@"digest"];return keys;
}
// Inventory must be proved under the module lock before bootstrap. All callers mutate a private loaded copy.
static inline NSDictionary *FDApply(NSMutableDictionary *state, NSString *op, NSDictionary *input, NSString *app, unsigned long long now, BOOL internal, BOOL cleanInventory) {
  FDExact(input,FDRequestKeys(op)); FDCheck(FDInt(input[@"protocolVersion"])&&[input[@"protocolVersion"] isEqual:@2],@"E_INVALID_REQUEST");FDIdentity(input[@"identity"]);
  FDCheck([input[@"identity"][@"appId"] isEqual:app]&&[input[@"identity"][@"installation"] isEqual:state[@"fence"][@"installation"]]&&[input[@"identity"][@"environment"] isEqual:state[@"fence"][@"environment"]],@"E_STALE_FENCE");
  BOOL cleanup=[op isEqual:@"beginIdentityCleanup"];
  BOOL clear=[op isEqual:@"clearIdentityHandoff"];if(clear)FDFullFence(state,input);else if(!cleanup)FDCurrent(state,input,app,now,[op isEqual:@"prepareIdentity"]);
  id registry=state[@"debugRegistry"] ?: NSNull.null; BOOL fresh=registry==NSNull.null;
  if(fresh) {
    FDCheck(cleanInventory&&([op isEqual:@"prepareIdentity"]||cleanup),@"E_DEBUG_MIGRATION_REQUIRED");
    registry=[@{@"schemaVersion":@2,@"records":[NSMutableArray new],@"handoffEscrow":NSNull.null}mutableCopy];state[@"debugRegistry"]=registry;
  }
  FDValidateRegistry(registry); NSMutableDictionary *record=FDRecord(registry,input[@"identity"]);
  if(clear) {
    FDCheck(internal,@"E_DEBUG_IDENTITY_UNAVAILABLE");FDCheck(record!=nil,@"E_DEBUG_OWNER");NSMutableDictionary *session=FDOwned(record,input);FDOwner(input[@"owner"]);
    FDCheck([session[@"owner"] isEqual:input[@"owner"]]&&FDMatch(input[@"digest"],@"^[a-f0-9]{64}$"),@"E_DEBUG_OWNER");
    if([record[@"status"] isEqual:@"completed"])return FDSessionReceipt(input,@"cleared");
    FDCurrent(state,input,app,now,NO);FDCheck([record[@"status"] isEqual:@"prepared"],@"E_DEBUG_IDENTITY_RETIRED");FDCheck([session[@"creatorRealmId"] isEqual:state[@"fence"][@"realmId"]],@"E_DEBUG_OWNER");
    id h=session[@"handoff"];FDCheck(h==NSNull.null||[h[@"digest"] isEqual:input[@"digest"]],@"E_DEBUG_OWNER");session[@"handoff"]=NSNull.null;return FDSessionReceipt(input,@"cleared");
  }
  if(cleanup) {
    if(record&&[@[@"retiring",@"completed"] containsObject:record[@"status"]])return FDIdentityReceipt(input[@"identity"],@"pending");
    id pending=state[@"pending"];
    FDCheck(pending!=NSNull.null&&[input[@"identity"] isEqual:FDStateIdentity(pending[@"cleanupPrevious"],app)],@"E_DEBUG_OWNER");
    if(!record) {
      FDCheck(fresh&&[input[@"identity"][@"accountId"] isEqual:NSNull.null]&&[input[@"identity"][@"generation"] isEqual:@0]&&[pending[@"cleanupPrevious"][@"phase"] isEqual:@"anonymous"],@"E_DEBUG_MIGRATION_REQUIRED");
      record=FDAddRecord(registry,input[@"identity"]);
    }
    record[@"status"]=@"retiring";return FDIdentityReceipt(input[@"identity"],@"pending");
  }
  if([op isEqual:@"prepareIdentity"]) {
    FDCheck(!record||[record[@"status"] isEqual:@"prepared"],@"E_DEBUG_IDENTITY_RETIRED"); if(!record)record=FDAddRecord(registry,input[@"identity"]);
    if([state[@"phase"] isEqual:@"transitioning"]&&registry[@"handoffEscrow"]!=NSNull.null) {
      NSMutableDictionary *e=registry[@"handoffEscrow"];NSDictionary *p=state[@"pending"],*i=input[@"identity"],*source=e[@"sourceIdentity"];
      BOOL eligible=[p[@"intent"] isEqual:@"restore"]&&[p[@"ticket"] isEqual:e[@"restoreTicket"]]&&[i[@"generation"] isEqual:e[@"targetGeneration"]]&&[e[@"expiresAt"] unsignedLongLongValue]>now;
      for(NSString *k in @[@"installation",@"appId",@"environment",@"accountId"])eligible=eligible&&[source[k] isEqual:i[k]];
      if(eligible)e[@"eligibleIdentity"]=FDCopy(i);else registry[@"handoffEscrow"]=NSNull.null;
    }
    return FDIdentityReceipt(input[@"identity"],@"prepared");
  }
  FDCheck(internal,@"E_DEBUG_IDENTITY_UNAVAILABLE");FDCheck(record&&[record[@"status"] isEqual:@"prepared"],record?@"E_DEBUG_IDENTITY_RETIRED":@"E_DEBUG_OWNER");
  NSString *realm=state[@"fence"][@"realmId"];
  if([op isEqual:@"consumeIdentityHandoff"]) {
    FDOwner(input[@"owner"]);id e=registry[@"handoffEscrow"];
    if(e==NSNull.null||![e[@"eligibleIdentity"] isEqual:input[@"identity"]]||[e[@"expiresAt"] unsignedLongLongValue]<=now){registry[@"handoffEscrow"]=NSNull.null;return @{@"protocolVersion":@2,@"identity":input[@"identity"],@"status":@"empty",@"handoff":NSNull.null};}
    NSMutableDictionary *bind=[input mutableCopy];for(NSString *k in @[@"debugSessionId",@"moduleId",@"namespace"])bind[k]=e[k];FDBind(registry,record,bind,realm);
    NSDictionary *handoff=@{@"debugSessionId":e[@"debugSessionId"],@"moduleId":e[@"moduleId"],@"namespace":e[@"namespace"],@"link":e[@"link"],@"digest":e[@"digest"],@"expiresAt":e[@"expiresAt"]};registry[@"handoffEscrow"]=NSNull.null;
    return @{@"protocolVersion":@2,@"identity":input[@"identity"],@"status":@"consumed",@"handoff":handoff};
  }
  NSMutableDictionary *s;
  if([@[@"registerIdentitySession",@"registerIdentityHandoff"] containsObject:op])s=FDBind(registry,record,input,realm);else s=FDOwned(record,input);
  FDCheck([s[@"creatorRealmId"] isEqual:realm],@"E_DEBUG_OWNER");
  NSMutableDictionary *receipt=FDSessionReceipt(input,[op isEqual:@"markIdentityExecuting"]?@"executing":@"registered");
  if([op isEqual:@"registerIdentityStage"]) {
    FDStage(input[@"stage"]);if(![s[@"stages"] containsObject:input[@"stage"]]){FDCheck([s[@"stages"] count]<256,@"E_DEBUG_CAPACITY");[s[@"stages"] addObject:input[@"stage"]];}receipt[@"stage"]=input[@"stage"];
  } else if([op isEqual:@"registerIdentityRepair"]) {
    NSMutableDictionary *repair=[NSMutableDictionary new];for(NSString *k in @[@"journal",@"stage",@"target",@"quarantine"])repair[k]=input[k];FDRepair(repair,s);
    if(![s[@"repairs"] containsObject:repair]){FDCheck([s[@"repairs"] count]<256,@"E_DEBUG_CAPACITY");[s[@"repairs"] addObject:repair];}[receipt addEntriesFromDictionary:repair];
  } else if([op isEqual:@"markIdentityExecuting"]) {
    for(NSDictionary *r in registry[@"records"])for(NSDictionary *other in r[@"sessions"])if(other!=s)FDCheck(![other[@"executionRealmId"] isEqual:realm],@"E_RESTART_REQUIRED");s[@"executionRealmId"]=realm;
  } else if([op isEqual:@"registerIdentityHandoff"]) {
    NSDictionary *h=@{@"link":input[@"link"],@"digest":input[@"digest"],@"expiresAt":input[@"expiresAt"]};FDHandoff(h);FDCheck([h[@"expiresAt"] unsignedLongLongValue]>now,@"E_INVALID_REQUEST");
    for(NSDictionary *r in registry[@"records"])for(NSDictionary *other in r[@"sessions"])if(other!=s)FDCheck(other[@"handoff"]==NSNull.null,@"E_DEBUG_OWNER");
    FDCheck(s[@"handoff"]==NSNull.null||[s[@"handoff"] isEqual:h],@"E_DEBUG_OWNER");s[@"handoff"]=FDCopy(h);
  } else FDCheck([op isEqual:@"registerIdentitySession"],@"E_INVALID_REQUEST");
  FDValidateRegistry(registry);return receipt;
}
// Runs after Session's own bump, inside the SAME encrypted save transaction.
static inline void FDTransition(NSMutableDictionary *state, NSString *kind, NSString *code, NSDictionary *input, NSDictionary *previous, unsigned long long now, NSString *app) {
  id registry=state[@"debugRegistry"];if(!registry||registry==NSNull.null)return;
  if([kind isEqual:@"begin"]&&[code isEqual:@"OK"]) {
    id oldEscrow=registry[@"handoffEscrow"];registry[@"handoffEscrow"]=NSNull.null;
    NSDictionary *pending=state[@"pending"],*source=FDStateIdentity(pending[@"cleanupPrevious"],app);NSDictionary *record=FDRecord(registry,source);
    NSMutableArray *available=[NSMutableArray new];for(NSMutableDictionary *s in record[@"sessions"])if(s[@"handoff"]!=NSNull.null){if([s[@"handoff"][@"expiresAt"] unsignedLongLongValue]>now)[available addObject:@{@"session":s,@"handoff":s[@"handoff"]}];s[@"handoff"]=NSNull.null;}
    if(oldEscrow==NSNull.null&&[pending[@"intent"] isEqual:@"restore"]&&available.count==1) {
      NSDictionary *s=available[0][@"session"],*h=available[0][@"handoff"];
      registry[@"handoffEscrow"]=[@{@"sourceIdentity":source,@"targetGeneration":state[@"fence"][@"generation"],@"restoreTicket":pending[@"ticket"],@"eligibleIdentity":NSNull.null,@"debugSessionId":s[@"debugSessionId"],@"moduleId":s[@"moduleId"],@"namespace":s[@"namespace"],@"link":h[@"link"],@"digest":h[@"digest"],@"expiresAt":h[@"expiresAt"]}mutableCopy];
    }
  } else if([kind isEqual:@"fail"]&&[code isEqual:@"OK"]) {
    registry[@"handoffEscrow"]=NSNull.null;for(NSMutableDictionary *r in registry[@"records"])for(NSMutableDictionary *s in r[@"sessions"])s[@"handoff"]=NSNull.null;
  } else if([kind isEqual:@"commit"]) {
    id e=registry[@"handoffEscrow"];
    BOOL sameTicket=e!=NSNull.null&&[input[@"ticket"] isEqual:e[@"restoreTicket"]]&&[input[@"fence"] isEqual:previous[@"fence"]];
    if(sameTicket&&(![code isEqual:@"OK"]||![e[@"eligibleIdentity"] isEqual:FDStateIdentity(state,app)]||[e[@"expiresAt"] unsignedLongLongValue]<=now))registry[@"handoffEscrow"]=NSNull.null;
  }
}
static inline NSDictionary *FDPlan(NSDictionary *state, NSDictionary *input, NSString *app) {
  FDExact(input,@[@"protocolVersion",@"identity"]);FDCheck(FDInt(input[@"protocolVersion"])&&[input[@"protocolVersion"] isEqual:@2],@"E_INVALID_REQUEST");FDIdentity(input[@"identity"]);
  FDCheck([input[@"identity"][@"appId"] isEqual:app]&&[input[@"identity"][@"installation"] isEqual:state[@"fence"][@"installation"]]&&[input[@"identity"][@"environment"] isEqual:state[@"fence"][@"environment"]],@"E_STALE_FENCE");
  FDCheck(state[@"debugRegistry"]!=NSNull.null,@"E_DEBUG_MIGRATION_REQUIRED");NSDictionary *r=FDRecord(state[@"debugRegistry"],input[@"identity"]);FDCheck(r&&[@[@"retiring",@"completed"] containsObject:r[@"status"]],@"E_DEBUG_OWNER");
  NSString *realm=state[@"fence"][@"realmId"],*status=r[@"status"];
  if(![status isEqual:@"completed"])for(NSDictionary *s in r[@"sessions"])if([s[@"executionRealmId"] isEqual:realm])status=@"restart-required";
  return @{@"record":FDCopy(r),@"realm":realm,@"status":status,@"digest":FDHash(FDJSON(r))};
}
static inline NSDictionary *FDFinish(NSMutableDictionary *state, NSDictionary *input, NSDictionary *plan, NSString *app) {
  NSDictionary *current=FDPlan(state,input,app);
  if([current[@"status"] isEqual:@"completed"])return FDIdentityReceipt(input[@"identity"],@"completed");
  FDCheck([current[@"realm"] isEqual:plan[@"realm"]]&&[current[@"digest"] isEqual:plan[@"digest"]],@"E_STALE_FENCE");
  if([current[@"status"] isEqual:@"restart-required"])return FDIdentityReceipt(input[@"identity"],@"restart-required");
  FDRecord(state[@"debugRegistry"],input[@"identity"])[@"status"]=@"completed";return FDIdentityReceipt(input[@"identity"],@"completed");
}

// The module lock is deliberately acquired BEFORE (or outside) Session gates.
static inline NSString *FDPath(NSString *root, NSString *relative) {
  struct stat st;FDCheck(lstat(root.fileSystemRepresentation,&st)==0&&S_ISDIR(st.st_mode),@"E_DEBUG_MIGRATION_REQUIRED");
  FDCheck([relative isKindOfClass:NSString.class]&&relative.length>0,@"E_DEBUG_MIGRATION_REQUIRED");
  NSString *path=root;for(NSString *part in [relative componentsSeparatedByString:@"/"]) {FDCheck(FDPortable(part),@"E_DEBUG_MIGRATION_REQUIRED");path=[path stringByAppendingPathComponent:part];if(lstat(path.fileSystemRepresentation,&st)==0)FDCheck(S_ISDIR(st.st_mode)||S_ISREG(st.st_mode),@"E_DEBUG_MIGRATION_REQUIRED");else FDCheck(errno==ENOENT,@"E_DEBUG_IDENTITY_UNAVAILABLE");}return path;
}
static inline void FDTree(NSString *root, NSString *relative) {
  NSString *path=FDPath(root,relative);struct stat st;if(lstat(path.fileSystemRepresentation,&st)!=0){FDCheck(errno==ENOENT,@"E_DEBUG_IDENTITY_UNAVAILABLE");return;}
  if(S_ISDIR(st.st_mode)){NSError *error=nil;NSArray *children=[NSFileManager.defaultManager contentsOfDirectoryAtPath:path error:&error];FDCheck(children!=nil,@"E_DEBUG_IDENTITY_UNAVAILABLE");for(NSString *child in children)FDTree(root,[relative stringByAppendingPathComponent:child]);}
}
static inline NSArray *FDChildren(NSString *root, NSString *relative) {
  NSString *path=FDPath(root,relative);struct stat st;if(lstat(path.fileSystemRepresentation,&st)!=0){FDCheck(errno==ENOENT,@"E_DEBUG_IDENTITY_UNAVAILABLE");return @[];}FDCheck(S_ISDIR(st.st_mode),@"E_DEBUG_MIGRATION_REQUIRED");NSArray *a=[NSFileManager.defaultManager contentsOfDirectoryAtPath:path error:nil];FDCheck(a!=nil,@"E_DEBUG_IDENTITY_UNAVAILABLE");return a;
}
static inline void FDInventory(NSString *root, id registry) {
  NSMutableSet *namespaces=[NSMutableSet new],*stages=[NSMutableSet new],*quarantines=[NSMutableSet new];NSMutableDictionary *repairs=[NSMutableDictionary new];
  if(registry&&registry!=NSNull.null)for(NSDictionary *r in registry[@"records"])if(![r[@"status"] isEqual:@"completed"])for(NSDictionary *s in r[@"sessions"]) {
    [namespaces addObject:s[@"namespace"]];[stages addObjectsFromArray:s[@"stages"]];for(NSDictionary *repair in s[@"repairs"]){[quarantines addObject:repair[@"quarantine"]];repairs[repair[@"journal"]]=repair;}
  }
  for(NSString *area in @[@"installed",@"pointers"]) {
    NSString *debug=[area stringByAppendingPathComponent:@"debug"];
    for(NSString *session in FDChildren(root,debug)) {
      NSString *dir=[debug stringByAppendingPathComponent:session];NSArray *modules=FDChildren(root,dir);FDCheck(modules.count>0,@"E_DEBUG_MIGRATION_REQUIRED");
      for(NSString *module in modules){NSString *namespacePath=[NSString stringWithFormat:@"debug/%@/%@",session,module];FDCheck([namespaces containsObject:namespacePath],@"E_DEBUG_MIGRATION_REQUIRED");FDTree(root,[area stringByAppendingPathComponent:namespacePath]);}
    }
  }
  for(NSString *area in @[@"staging",@"quarantine"])for(NSString *name in FDChildren(root,area)) {
    BOOL debug=[name hasPrefix:[area isEqual:@"staging"]?@"modules-debug-":@"debug-"];if(!debug)continue;
    NSString *relative=[area stringByAppendingPathComponent:name];FDCheck([[area isEqual:@"staging"]?stages:quarantines containsObject:relative],@"E_DEBUG_MIGRATION_REQUIRED");FDTree(root,relative);
  }
  for(NSString *name in FDChildren(root,@"journals")) {
    NSString *relative=[@"journals" stringByAppendingPathComponent:name];FDTree(root,relative);NSString *path=FDPath(root,relative);struct stat st;FDCheck(lstat(path.fileSystemRepresentation,&st)==0&&S_ISREG(st.st_mode)&&st.st_size<=1048576,@"E_DEBUG_MIGRATION_REQUIRED");
    NSData *data=[NSData dataWithContentsOfFile:path];id journal=data?[NSJSONSerialization JSONObjectWithData:data options:0 error:nil]:nil;
    @try { FDExact(journal,@[@"schemaVersion",@"stage",@"target",@"quarantine",@"phase"]);FDCheck(FDInt(journal[@"schemaVersion"])&&[journal[@"schemaVersion"] isEqual:@1]&&[@[@"prepared",@"isolated",@"committed"] containsObject:journal[@"phase"]],@"E_DEBUG_MIGRATION_REQUIRED");
      FDCheck([name.pathExtension isEqual:@"json"]&&FDPortable(name),@"E_DEBUG_MIGRATION_REQUIRED");
      for(NSString *k in @[@"stage",@"target",@"quarantine"])FDPath(root,journal[k]);
      FDCheck([journal[@"stage"] hasPrefix:@"staging/modules-"]&&[journal[@"stage"] componentsSeparatedByString:@"/"].count==2&&
        [journal[@"target"] hasPrefix:@"installed/"]&&[journal[@"target"] componentsSeparatedByString:@"/"].count>=3&&
        FDMatch([journal[@"target"] lastPathComponent],@"^[a-f0-9]{64}$")&&
        [journal[@"quarantine"] isEqual:[@"quarantine" stringByAppendingPathComponent:name.stringByDeletingPathExtension]],@"E_DEBUG_MIGRATION_REQUIRED");
    } @catch(NSException *e) {FDCheck(NO,@"E_DEBUG_MIGRATION_REQUIRED");}
    BOOL debug=[name hasPrefix:@"debug-"]||[journal[@"stage"] hasPrefix:@"staging/modules-debug-"]||([journal[@"target"] isEqual:@"installed/debug"]||[journal[@"target"] hasPrefix:@"installed/debug/"])||[journal[@"quarantine"] hasPrefix:@"quarantine/debug-"];
    if(debug){NSDictionary *registered=repairs[relative];FDCheck(registered!=nil,@"E_DEBUG_MIGRATION_REQUIRED");for(NSString *k in @[@"stage",@"target",@"quarantine"])FDCheck([registered[k] isEqual:journal[k]],@"E_DEBUG_MIGRATION_REQUIRED");}
  }
}
static inline void FDSyncParent(NSString *root, NSString *relative) {
  NSString *parent=relative.stringByDeletingLastPathComponent;
  while(parent.length){NSString *path=FDPath(root,parent);struct stat st;if(lstat(path.fileSystemRepresentation,&st)==0){FDCheck(S_ISDIR(st.st_mode),@"E_DEBUG_MIGRATION_REQUIRED");int fd=open(path.fileSystemRepresentation,O_RDONLY|O_DIRECTORY|O_NOFOLLOW);FDCheck(fd>=0,@"E_DEBUG_IDENTITY_UNAVAILABLE");int result=fsync(fd);close(fd);FDCheck(result==0,@"E_DEBUG_IDENTITY_UNAVAILABLE");return;}parent=parent.stringByDeletingLastPathComponent;}
  int fd=open(root.fileSystemRepresentation,O_RDONLY|O_DIRECTORY|O_NOFOLLOW);FDCheck(fd>=0,@"E_DEBUG_IDENTITY_UNAVAILABLE");int result=fsync(fd);close(fd);FDCheck(result==0,@"E_DEBUG_IDENTITY_UNAVAILABLE");
}
static inline void FDDeletePlan(NSString *root, NSDictionary *plan) {
  FDCheck([plan[@"status"] isEqual:@"retiring"],@"E_DEBUG_OWNER");NSMutableSet *paths=[NSMutableSet new];
  for(NSDictionary *s in plan[@"record"][@"sessions"]) {for(NSString *area in @[@"installed",@"pointers"])[paths addObject:[area stringByAppendingPathComponent:s[@"namespace"]]];[paths addObjectsFromArray:s[@"stages"]];for(NSDictionary *r in s[@"repairs"]){[paths addObject:r[@"journal"]];[paths addObject:r[@"quarantine"]];}}
  // Check the complete plan before any deletion. A failing write leaves the durable record retiring.
  for(NSString *p in paths)FDTree(root,p);
  for(NSString *p in paths){NSString *path=FDPath(root,p);struct stat st;if(lstat(path.fileSystemRepresentation,&st)==0)FDCheck([NSFileManager.defaultManager removeItemAtPath:path error:nil],@"E_DEBUG_IDENTITY_UNAVAILABLE");else FDCheck(errno==ENOENT,@"E_DEBUG_IDENTITY_UNAVAILABLE");FDSyncParent(root,p);}
  // Remove only now-empty grouping parents created by these exact namespaces.
  for(NSDictionary *s in plan[@"record"][@"sessions"])for(NSString *area in @[@"installed",@"pointers"]){NSString *p=[[area stringByAppendingPathComponent:s[@"namespace"]] stringByDeletingLastPathComponent];NSString *path=FDPath(root,p);if(rmdir(path.fileSystemRepresentation)==0)FDSyncParent(root,p);else FDCheck(errno==ENOENT||errno==ENOTEMPTY,@"E_DEBUG_IDENTITY_UNAVAILABLE");}
}
static inline NSString *FDModuleRoot(void) {
  NSString *root=[NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,NSUserDomainMask,YES).firstObject stringByAppendingPathComponent:@"foundation"];struct stat st;
  if(lstat(root.fileSystemRepresentation,&st)==0)FDCheck(S_ISDIR(st.st_mode),@"E_DEBUG_MIGRATION_REQUIRED");else{FDCheck(errno==ENOENT,@"E_DEBUG_IDENTITY_UNAVAILABLE");FDCheck([NSFileManager.defaultManager createDirectoryAtPath:root withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions:@0700} error:nil],@"E_DEBUG_IDENTITY_UNAVAILABLE");}return root;
}
static inline id FDWithModuleLock(NSString *root, id (^work)(void)) {
  NSString *locks=FDPath(root,@"locks");struct stat st;if(lstat(locks.fileSystemRepresentation,&st)!=0){FDCheck(errno==ENOENT&&mkdir(locks.fileSystemRepresentation,0700)==0,@"E_DEBUG_IDENTITY_UNAVAILABLE");}else FDCheck(S_ISDIR(st.st_mode),@"E_DEBUG_MIGRATION_REQUIRED");
  NSString *path=FDPath(root,@"locks/foundation-modules.lock");int fd=open(path.fileSystemRepresentation,O_CREAT|O_RDWR|O_NOFOLLOW,0600);FDCheck(fd>=0,@"E_DEBUG_IDENTITY_UNAVAILABLE");
  @try{FDCheck(fstat(fd,&st)==0&&S_ISREG(st.st_mode),@"E_DEBUG_IDENTITY_UNAVAILABLE");double end=NSProcessInfo.processInfo.systemUptime+3;
    while(flock(fd,LOCK_EX|LOCK_NB)!=0){FDCheck((errno==EWOULDBLOCK||errno==EAGAIN||errno==EINTR)&&NSProcessInfo.processInfo.systemUptime<end,@"E_DEBUG_IDENTITY_UNAVAILABLE");usleep(10000);}return work();
  }@finally{flock(fd,LOCK_UN);close(fd);}
}
// A plan read before waiting for the module lock is never authority to delete/cancel.
// Every complete path must finalize its Session receipt INSIDE this work block,
// preventing a waiting old cleanup from crossing completed -> namespace/owner rebind.
static inline id FDWithCurrentCleanupPlan(NSString *root, NSDictionary *(^readPlan)(void), BOOL allowExecuting, id (^work)(NSDictionary *plan)) {
  return FDWithModuleLock(root,^id {
    NSDictionary *plan=readPlan();
    if([plan[@"status"] isEqual:@"completed"]||(!allowExecuting&&[plan[@"status"] isEqual:@"restart-required"]))return FDIdentityReceipt(plan[@"record"][@"identity"],plan[@"status"]);
    return work(plan);
  });
}
// Capture opaque task OBJECTS at retirement, never defer an owner/request-id lookup.
// An identical owner string/request id may legitimately belong to a later identity.
static inline NSArray *FDCaptureOwnerObjects(NSArray *objects, NSArray *owners, NSDictionary *(^ownerOf)(id object)) {
  NSMutableArray *captured=[NSMutableArray new];for(id object in objects)if([owners containsObject:ownerOf(object)])[captured addObject:object];return captured;
}
static inline BOOL FDRemoveExactObject(NSMutableDictionary *objects, NSString *key, id captured) {
  if(objects[key]!=captured)return NO;[objects removeObjectForKey:key];return YES;
}
// Implemented in FoundationSession.mm. Private plan/owners never cross the RN bridge.
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugCommand(NSString *op, NSDictionary *input, BOOL internal, id (^capture)(NSArray *owners));
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugPlan(NSDictionary *input);
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugFinish(NSDictionary *input, NSDictionary *plan);

FOUNDATION_EXPORT BOOL FoundationSessionDebugWithOwners(NSDictionary *input, void (^work)(NSArray *owners));
