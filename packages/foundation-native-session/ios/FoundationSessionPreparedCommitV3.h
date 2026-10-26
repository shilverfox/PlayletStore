#pragma once
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>

// Include after the private FS* persistence helpers in a native Session TU.
// This is NOT installed in FoundationSession/FSLoad by this work package.
// Caller holds the existing Boot -> Session OS locks. No JS callbacks or paths.
static void FSPValidatePreparedSourceFloors(
    NSString *root, NSData *key, NSDictionary *sourceFloors,
    NSDictionary *plan) {
  FMCRequire(key.length==32);
  FMCExact(sourceFloors,@[@"platform",@"sessionProtected",@"sessionFileAnchor"]);
  FMCRequire([sourceFloors[@"platform"]isEqual:@"ios"]);
  FMCRequire([plan[@"domain"]isEqual:@"session"]&&
             [plan[@"appId"]isEqual:NSBundle.mainBundle.bundleIdentifier]&&
             [plan[@"installation"]isEqual:FSHash(key)]);
  NSArray *rows=plan[@"floors"];
  FMCRequire(rows.count==2&&[rows[0][@"name"]isEqual:@"session-protected"]&&
             [rows[1][@"name"]isEqual:@"session-file-anchor"]);
  NSString *installation=plan[@"installation"];
  id sourceProtected=sourceFloors[@"sessionProtected"];
  if(sourceProtected!=NSNull.null){
    FMCExact(sourceProtected,@[@"formatVersion",@"version",@"digest",@"transactionId"]);
    FMCRequire(FMCInteger(sourceProtected[@"formatVersion"])&&
               [sourceProtected[@"formatVersion"]isEqual:@1]&&
               [sourceProtected[@"transactionId"]isKindOfClass:NSString.class]&&
               [sourceProtected[@"transactionId"]length]==36&&
               [[NSUUID alloc]initWithUUIDString:sourceProtected[@"transactionId"]]!=nil);
    FMCRequire([FMCBinding(sourceProtected)isEqual:rows[0][@"before"]]);
  }else FMCRequire(rows[0][@"before"]==NSNull.null);
  NSDictionary *sourceAnchor=sourceFloors[@"sessionFileAnchor"];
  FSValidateAnchor(FSJSON(sourceAnchor),key,installation);
  FMCRequire([sourceAnchor[@"payload"][@"phase"]isEqual:@"committed"]);
  FMCRequire([@{@"version":sourceAnchor[@"payload"][@"revision"],
                @"digest":sourceAnchor[@"payload"][@"digest"]}isEqual:rows[1][@"before"]]);
  FMCRequire([sourceAnchor[@"payload"][@"digest"]isEqual:plan[@"beforeCipherHash"]]);
  if(sourceProtected!=NSNull.null)FMCRequire([sourceProtected[@"digest"]isEqual:plan[@"beforeCipherHash"]]);

  NSDictionary *afterProtected=@{@"formatVersion":@1,
    @"version":rows[0][@"after"][@"version"],
    @"digest":rows[0][@"after"][@"digest"],@"transactionId":plan[@"transactionId"]};
  NSDictionary *actualProtected=FSCommitFloor(installation);
  FMCRequire(FMCSame(actualProtected,sourceProtected)||[actualProtected isEqual:afterProtected]);
  NSString *anchorPath=[root stringByAppendingPathComponent:@"anchor.json"];
  NSData *anchorBytes=FSRead(anchorPath);FSValidateAnchor(anchorBytes,key,installation);
  NSDictionary *actualAnchor=FSParse(anchorBytes);
  NSDictionary *pendingAnchor=FSAnchor(key,installation,rows[1][@"after"][@"version"],rows[1][@"after"][@"digest"],@"pending");
  NSDictionary *committedAnchor=FSAnchor(key,installation,rows[1][@"after"][@"version"],rows[1][@"after"][@"digest"],@"committed");
  FMCRequire([actualAnchor isEqual:sourceAnchor]||[actualAnchor isEqual:pendingAnchor]||[actualAnchor isEqual:committedAnchor]);
  // An absent inner WAL may mean stable target replay, not an excuse to call
  // finalize. Pending anchor + active target without a WAL is not completed.
  NSData *active=FSKeychainRead(installation);
  NSString *journal=[root stringByAppendingPathComponent:@"metadata-prepare.enc"];
  if(active&&[FSHash(active)isEqual:plan[@"candidateHash"]]&&!FMCRead(journal,FMCJournalLimit))
    FMCRequire([actualAnchor isEqual:committedAnchor]&&[actualProtected isEqual:afterProtected]);
}

static FMCPreparedCommitResult FSPCommitPrepared(
    NSString *root, NSData *key, NSDictionary *expectedInnerPlan,
    NSDictionary *expectedFullSourceFloors,
    void (^validateDurablePreparedAuthority)(NSDictionary *,NSDictionary *)) {
  FMCRequire(validateDurablePreparedAuthority!=nil&&key.length==32);
  // Snapshot both arguments before running any caller code. The durable native
  // outer validator must compare BOTH complete values against its AEAD payload.
  NSDictionary *source=FMCParse(FMCJSON(expectedFullSourceFloors,FMCJournalLimit),FMCJournalLimit);
  FMCConfig c=FSCommitConfig(root,key,FSHash(key),NO);
  return FMCCommitPrepared(c,expectedInnerPlan,^(NSDictionary *plan){
    validateDurablePreparedAuthority(plan,FMCParse(FMCJSON(source,FMCJournalLimit),FMCJournalLimit));
    FSPValidatePreparedSourceFloors(root,key,source,plan);
  });
}
