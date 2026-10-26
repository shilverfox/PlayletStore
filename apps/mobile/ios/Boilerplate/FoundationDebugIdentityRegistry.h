#pragma once
// Host-only ModuleStorage IO. Metadata and Session authority have a single library owner.
#import <FoundationNativeSession/FoundationDebugIdentityRegistry.h>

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
