#import "FoundationDeepLinkInboxJournalV1.h"
#define main ExistingHeadRunnerMain
#include "DeepLinkInboxHeadIOSRunner.mm"
#undef main
static std::shared_ptr<FDIJ3::Journal> Journal(Fixture &f,std::shared_ptr<FDIF1::TestConfig> config={}) {
  return FDIJ3::Journal::Synthetic(f.home,App,f.model.copyPort(),f.model.addPort(),f.model.randomPort(),f.model.deletePort(),config);
}
static FDIJ3::ErrorCode JournalReject(const std::function<void()> &f) {
  try {f();}catch(const FDIJ3::Error &e){return e.code();}
  Need(false);return FDIJ3::ErrorCode::Blocked;
}
static NSDictionary *Successor(Fixture &f) {
  NSMutableDictionary *l=[f.load()->ledger() mutableCopy];l[@"version"]=@([l[@"version"] unsignedLongLongValue]+1);return l;
}
static void JournalCases() {
  Case(@"journal-commit-two-cold-successors-and-observation-copy",[]{Fixture f(@"journal-commit");for(uint64_t n=2;n<=3;n++){auto j=Journal(f);auto done=j->commitSuccessor(Successor(f));Need(done->status()==FDIJ3::Status::Committed&&done->version()==n&&f.model.rows.count==8);Need(f.read(@"inbox.prepare.enc")==nil&&f.read(@".inbox-state.part")==nil&&f.read(@".inbox-prepare.part")==nil);Need([done->frameHash() isEqual:FDIB2::Hash(f.read(@"inbox.enc"))]);Need([done->canonicalBytes() isEqual:f.load()->canonicalBytes()]);NSMutableData *altered=[done->canonicalBytes() mutableCopy];((uint8_t *)altered.mutableBytes)[0]=0;Need(((const uint8_t *)done->canonicalBytes().bytes)[0]=='{');}Need(Journal(f)->recoverExisting()->status()==FDIJ3::Status::Stable);});
  Case(@"journal-invalid-successor-local-rejection-no-effects",[]{Fixture f(@"journal-invalid");auto rows=f.model.copyRows();auto tree=Tree(f.home);Need(JournalReject([&]{Journal(f)->commitSuccessor(f.load()->ledger());})==FDIJ3::ErrorCode::InvalidRequest);Need([tree isEqual:Tree(f.home)]&&[rows isEqual:f.model.copyRows()]);});
  Case(@"journal-preflight-total-incoming-space-minus-one-no-effects",[]{Fixture f(@"journal-space");auto candidate=Successor(f);auto canonical=FDIC1::Encode(candidate,f.scope());uint64_t incoming=FDIPC3::FixedBytes+App.length+f.read(@"inbox.enc").length+2*(canonical.length+38)+38;auto config=std::make_shared<FDIF1::TestConfig>();config->availableOverride=incoming+FDIF1::Headroom-1;auto rows=f.model.copyRows();auto tree=Tree(f.home);Need(JournalReject([&]{Journal(f,config)->commitSuccessor(candidate);})==FDIJ3::ErrorCode::Capacity);Need([tree isEqual:Tree(f.home)]&&[rows isEqual:f.model.copyRows()]);});
  for(NSUInteger length:{0U,17U,300U})Case([NSString stringWithFormat:@"journal-unprepared-temp-%lu-exact-discard-default-refuses",(unsigned long)length],[=]{Fixture f([NSString stringWithFormat:@"journal-unprepared-%lu",(unsigned long)length]);f.write(@".inbox-prepare.part",[NSMutableData dataWithLength:length]);auto rows=f.model.copyRows();Reject([&]{f.load();});auto done=Journal(f)->recoverExisting();Need(done->status()==FDIJ3::Status::DiscardedUnprepared&&done->version()==1&&[rows isEqual:f.model.copyRows()]&&f.read(@".inbox-prepare.part")==nil);});
  Case(@"journal-formal-before-WAL-recovers-original-candidate",[]{Fixture f(@"journal-before-wal");auto after=f.candidate();f.wal(after);Need(JournalReject([&]{Journal(f)->commitSuccessor(nil);})==FDIJ3::ErrorCode::RecoveryRequired);Need(Journal(f)->recoverExisting()->status()==FDIJ3::Status::Committed);Need([after isEqual:f.read(@"inbox.enc")]&&f.model.rows.count==8);});
  for(NSUInteger length:{0U,17U,300U})Case([NSString stringWithFormat:@"journal-pair-wrong-temp-%lu-only-recovery-cleans",(unsigned long)length],[=]{Fixture f([NSString stringWithFormat:@"journal-pair-temp-%lu",(unsigned long)length]);auto after=f.candidate();f.wal(after);f.advance();f.write(@".inbox-state.part",[NSMutableData dataWithLength:length]);Reject([&]{f.advance();});auto done=Journal(f)->recoverExisting();Need(done->status()==FDIJ3::Status::Committed&&[after isEqual:f.read(@"inbox.enc")]&&f.model.rows.count==8);});
  Case(@"journal-before-head-wrong-temp-preserved-unknown",[]{Fixture f(@"journal-before-temp");f.wal(f.candidate());f.write(@".inbox-state.part",[NSData data]);auto tree=Tree(f.home);auto rows=f.model.copyRows();Need(JournalReject([&]{Journal(f)->recoverExisting();})==FDIJ3::ErrorCode::Unknown);Need([tree isEqual:Tree(f.home)]&&[rows isEqual:f.model.copyRows()]);});
  Case(@"journal-auth-failed-formalW-observed-unknown-preserved",[]{Fixture f(@"journal-bad-wal");NSMutableData *w=[f.prepare(f.candidate()) mutableCopy];((uint8_t *)w.mutableBytes)[w.length-1]^=1;f.write(@"inbox.prepare.enc",w);auto tree=Tree(f.home);auto rows=f.model.copyRows();Need(JournalReject([&]{Journal(f)->recoverExisting();})==FDIJ3::ErrorCode::Unknown);Need([tree isEqual:Tree(f.home)]&&[rows isEqual:f.model.copyRows()]);});
  Case(@"journal-file-effect-error-unknown-and-unprepared-recovery",[]{Fixture f(@"journal-write-error");auto c=std::make_shared<FDIF1::TestConfig>();c->shortWriteChunk=17;c->writeErrorAfterBytes=17;c->writeError=EIO;Need(JournalReject([&]{Journal(f,c)->commitSuccessor(Successor(f));})==FDIJ3::ErrorCode::Unknown);Need(f.read(@".inbox-prepare.part").length==17&&f.model.rows.count==8);Need(Journal(f)->recoverExisting()->status()==FDIJ3::Status::DiscardedUnprepared);});
  Case(@"journal-key-add-error-unknown-exact-WAL-preserved",[]{Fixture f(@"journal-add-error");auto candidate=Successor(f);f.model.failAdd=errSecAuthFailed;Need(JournalReject([&]{Journal(f)->commitSuccessor(candidate);})==FDIJ3::ErrorCode::Unknown);auto w=f.read(@"inbox.prepare.enc");Need(w!=nil&&f.model.rows.count==8);auto intended=FDIPE3::OpenPrepared(w,f.scope(),f.aes())->candidateFrame();f.model.failAdd=errSecSuccess;Need(Journal(f)->recoverExisting()->status()==FDIJ3::Status::Committed&&[intended isEqual:f.read(@"inbox.enc")]);});
}
static int CloseOwnedFD(NSString *path) {
  int count=0;
  for(int fd=3;fd<1024;fd++){char found[PATH_MAX];if(fcntl(fd,F_GETPATH,found)==0&&strcmp(found,path.fileSystemRepresentation)==0){Need(close(fd)==0);count++;}}
  return count;
}
static void ErrorCases() {
  for(bool pending:{false,true})for(bool outer:{false,true}) {
    NSString *name=[NSString stringWithFormat:@"real-final-fd-close-failure-pending%d-outer%d-unknown",pending,outer];
    Case(name,[=]{Fixture f(name);if(pending)f.wal(f.candidate());int checkpoints=0;auto baseline=std::make_shared<FDIF1::TestConfig>();baseline->phase=[&](FDIF1::TestPhase ph){if(ph==FDIF1::TestPhase::Checkpoint)checkpoints++;};
      if(pending)Need(JournalReject([&]{Journal(f,baseline)->commitSuccessor(nil);})==FDIJ3::ErrorCode::RecoveryRequired);
      else Need(Journal(f,baseline)->recoverExisting()->status()==FDIJ3::Status::Stable);
      Need(checkpoints>2);int n=0,closed=0;auto fault=std::make_shared<FDIF1::TestConfig>();
      fault->phase=[&](FDIF1::TestPhase ph){if(ph==FDIF1::TestPhase::Checkpoint&&++n==checkpoints)closed=CloseOwnedFD(outer?[Boot(f.home) stringByAppendingPathComponent:@"bootstrap.lock"]:f.file(@"inbox.lock"));};
      auto rows=f.model.copyRows();auto tree=Tree(f.home);
      Need(JournalReject([&]{if(pending)Journal(f,fault)->commitSuccessor(nil);else Journal(f,fault)->recoverExisting();})==FDIJ3::ErrorCode::Unknown);
      fprintf(stderr,"ACTUAL_CLOSE_FAILURE pending=%d outer=%d checkpoints=%d closed=%d\n",pending,outer,checkpoints,closed);
      Need(closed==1&&[rows isEqual:f.model.copyRows()]&&[tree isEqual:Tree(f.home)]);
    });
  }
  for(bool active:{false,true})Case(active?@"active-publish-rename-effect-error-exact-rollforward":@"prepare-publish-rename-effect-error-exact-rollforward",[=]{Fixture f(active?@"active-rename-error":@"prepare-rename-error");bool changed=false;auto config=std::make_shared<FDIF1::TestConfig>();config->phase=[&](FDIF1::TestPhase ph){if(ph==FDIF1::TestPhase::AfterRename&&(!active||f.model.rows.count==9)){changed=true;@throw [NSException exceptionWithName:@"INJECTED" reason:@"private-cut" userInfo:nil];}};auto candidate=Successor(f);Need(JournalReject([&]{Journal(f,config)->commitSuccessor(candidate);})==FDIJ3::ErrorCode::Unknown);Need(changed&&f.read(@"inbox.prepare.enc")!=nil);auto expected=FDIPE3::OpenPrepared(f.read(@"inbox.prepare.enc"),f.scope(),f.aes())->candidateFrame();Need(Journal(f)->recoverExisting()->status()==FDIJ3::Status::Committed&&[expected isEqual:f.read(@"inbox.enc")]);});
  Case(@"post-key-delete-model-effect-error-preserves-WAL-exact-recovery",[]{Fixture f(@"post-key-delete");bool changed=false;f.model.phase=[&](NSString *p){if([p isEqual:@"key.delete.after"]){changed=true;@throw [NSException exceptionWithName:@"INJECTED" reason:@"private-cut" userInfo:nil];}};auto candidate=Successor(f);Need(JournalReject([&]{Journal(f)->commitSuccessor(candidate);})==FDIJ3::ErrorCode::Unknown);Need(changed&&f.model.rows.count==8&&f.read(@"inbox.prepare.enc")!=nil);f.model.phase={};auto expected=f.read(@"inbox.enc");Need(Journal(f)->recoverExisting()->status()==FDIJ3::Status::Committed&&[expected isEqual:f.read(@"inbox.enc")]);});
  Case(@"post-clear-WAL-effect-error-is-unknown-next-read-stable",[]{Fixture f(@"post-clear");bool changed=false;auto config=std::make_shared<FDIF1::TestConfig>();config->phase=[&](FDIF1::TestPhase p){if(p==FDIF1::TestPhase::AfterUnlink&&f.read(@"inbox.prepare.enc")==nil){changed=true;@throw [NSException exceptionWithName:@"INJECTED" reason:@"private-cut" userInfo:nil];}};auto candidate=Successor(f);Need(JournalReject([&]{Journal(f,config)->commitSuccessor(candidate);})==FDIJ3::ErrorCode::Unknown);Need(changed&&f.model.rows.count==8&&f.read(@"inbox.prepare.enc")==nil);auto done=Journal(f)->recoverExisting();Need(done->status()==FDIJ3::Status::Stable&&done->version()==2);});
  Case(@"active-temp-new-inode-same-bytes-before-unlink-unknown-retained",[]{Fixture f(@"temp-inode-drift");auto after=f.candidate();f.wal(after);f.advance();f.write(@".inbox-state.part",[NSMutableData dataWithLength:17]);auto rows=f.model.copyRows();bool changed=false;auto config=std::make_shared<FDIF1::TestConfig>();config->phase=[&](FDIF1::TestPhase p){if(!changed&&p==FDIF1::TestPhase::BeforeUnlink){changed=true;auto b=f.read(@".inbox-state.part");f.remove(@".inbox-state.part");f.write(@".inbox-state.part",b);}};Need(JournalReject([&]{Journal(f,config)->recoverExisting();})==FDIJ3::ErrorCode::Unknown);Need(changed&&[rows isEqual:f.model.copyRows()]&&f.read(@"inbox.prepare.enc")!=nil&&f.read(@".inbox-state.part").length==17&&![after isEqual:f.read(@"inbox.enc")]);});
}
static NSString *selfBinary;
// Test-only cross-process plist codec. This never represents OS serialization.
static void SaveRows(NSString *path,const Model &m) {
  NSString *marker=@"FOUNDATION_HOST_DEFAULT_ACL_V1";
  NSMutableArray *rows=[NSMutableArray array];
  for(NSDictionary *r in m.copyRows()) {
    Need([r isKindOfClass:NSDictionary.class] && r[marker]==nil);
    NSMutableDictionary *encoded=[r mutableCopy];
    id acl=r[(__bridge id)kSecAttrAccessControl];
    if(acl) {
      CFErrorRef error=nullptr;
      id expected=CFBridgingRelease(SecAccessControlCreateWithFlags(
          kCFAllocatorDefault,kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
          (SecAccessControlCreateFlags)0,&error));
      bool valid=expected && !error && CFGetTypeID((__bridge CFTypeRef)acl)==SecAccessControlGetTypeID() && CFEqual((__bridge CFTypeRef)acl,(__bridge CFTypeRef)expected);
      if(error) CFRelease(error);
      Need(valid);
      [encoded removeObjectForKey:(__bridge id)kSecAttrAccessControl];
      encoded[marker]=@YES;
    }
    [rows addObject:encoded];
  }
  NSData *data=[NSPropertyListSerialization dataWithPropertyList:rows format:NSPropertyListBinaryFormat_v1_0 options:0 error:nil];Need(data&&[data writeToFile:path atomically:YES]);
}
static void LoadRows(NSString *path,Model &m) {
  NSString *marker=@"FOUNDATION_HOST_DEFAULT_ACL_V1";
  id rows=[NSPropertyListSerialization propertyListWithData:[NSData dataWithContentsOfFile:path] options:NSPropertyListImmutable format:nullptr error:nil];
  Need([rows isKindOfClass:NSArray.class]);
  NSMutableArray *decoded=[NSMutableArray array];
  for(NSDictionary *r in rows) {
    Need([r isKindOfClass:NSDictionary.class] && r[(__bridge id)kSecAttrAccessControl]==nil);
    NSMutableDictionary *row=[r mutableCopy];
    id flag=r[marker];
    if(flag) {
      Need(CFGetTypeID((__bridge CFTypeRef)flag)==CFBooleanGetTypeID() && CFBooleanGetValue((CFBooleanRef)flag));
      CFErrorRef error=nullptr;
      id acl=CFBridgingRelease(SecAccessControlCreateWithFlags(
          kCFAllocatorDefault,kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
          (SecAccessControlCreateFlags)0,&error));
      bool valid=acl && !error;
      if(error) CFRelease(error);
      Need(valid);
      [row removeObjectForKey:marker];
      row[(__bridge id)kSecAttrAccessControl]=acl;
    }
    [decoded addObject:row];
  }
  [m.rows setArray:decoded];
}
static int KillWorker(int argc,char **argv) {
  Need(argc==7);NSString *home=[NSString stringWithUTF8String:argv[2]],*rowPath=[NSString stringWithUTF8String:argv[3]],*target=[NSString stringWithUTF8String:argv[4]],*ready=[NSString stringWithUTF8String:argv[6]];NSUInteger size=(NSUInteger)strtoull(argv[5],nullptr,10);Model model(App);LoadRows(rowPath,model);
  model.phase=[&](NSString *phase){if([@[@"key.add.after",@"key.delete.after"] containsObject:phase])SaveRows(rowPath,model);};
  auto config=std::make_shared<FDIF1::TestConfig>();config->shortWriteChunk=17;
  config->phase=[&](FDIF1::TestPhase phase){if(phase!=FDIF1::TestPhase::Write)return;NSString *p=[Inbox(home) stringByAppendingPathComponent:target];struct stat s;if(lstat(p.fileSystemRepresentation,&s)!=0||(NSUInteger)s.st_size!=size)return;Need(S_ISREG(s.st_mode)&&s.st_nlink==1&&s.st_mode==(S_IFREG|0600));NSDictionary *event=@{@"pid":@(getpid()),@"target":target,@"actualBytes":@(s.st_size),@"headRows":@(model.rows.count),@"signalPlan":@"parent-only-SIGKILL-after-own-child-stop",@"realKeychain":@NO};NSData *b=[NSJSONSerialization dataWithJSONObject:event options:NSJSONWritingPrettyPrinted error:nil];Need([b writeToFile:ready atomically:NO]);Need(raise(SIGSTOP)==0);Need(false);};
  NSMutableDictionary *ledger=[model.loader(home)->loadExisting()->ledger() mutableCopy];ledger[@"version"]=@2;
  FDIJ3::Journal::Synthetic(home,App,model.copyPort(),model.addPort(),model.randomPort(),model.deletePort(),config)->commitSuccessor(ledger);return 9;
}
static void KillCases() {
  for(bool active:{false,true})for(NSUInteger bytes:{0U,17U}) {
    NSString *name=[NSString stringWithFormat:@"actual-process-SIGKILL-%@-temp-%lu-recovery",active?@"active":@"prepare",(unsigned long)bytes];
    Case(name,[=]{Fixture f(name);NSString *rowPath=[f.home stringByAppendingPathComponent:@"synthetic-public-model.plist"],*ready=[f.home stringByAppendingPathComponent:@"kill-ready.json"],*target=active?@".inbox-state.part":@".inbox-prepare.part";SaveRows(rowPath,f.model);std::string number=std::to_string(bytes);
      char *args[]={(char *)selfBinary.fileSystemRepresentation,(char *)"--kill-worker",(char *)f.home.fileSystemRepresentation,(char *)rowPath.fileSystemRepresentation,(char *)target.UTF8String,(char *)number.c_str(),(char *)ready.fileSystemRepresentation,nullptr};pid_t child=-1;Need(posix_spawn(&child,selfBinary.fileSystemRepresentation,nullptr,nullptr,args,environ)==0&&child>0);int status=0;bool stopped=false;auto start=std::chrono::steady_clock::now();
      while(std::chrono::steady_clock::now()-start<std::chrono::seconds(20)){pid_t r=waitpid(child,&status,WUNTRACED|WNOHANG);if(r==child){stopped=WIFSTOPPED(status)&&WSTOPSIG(status)==SIGSTOP;break;}Need(r==0);std::this_thread::sleep_for(std::chrono::milliseconds(20));}
      // Only this explicit owned child is signalled; no shared SDK/device process.
      Need(kill(child,SIGKILL)==0);Need(waitpid(child,&status,0)==child);Need(stopped&&WIFSIGNALED(status)&&WTERMSIG(status)==SIGKILL);
      NSDictionary *event=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:ready] options:0 error:nil];Need([event[@"pid"] intValue]==child&&[event[@"actualBytes"] unsignedLongLongValue]==bytes&&[event[@"target"] isEqual:target]);
      LoadRows(rowPath,f.model);Need(f.read(target).length==bytes&&f.model.rows.count==(active?9:8));NSData *expected=nil;if(active)expected=FDIPE3::OpenPrepared(f.read(@"inbox.prepare.enc"),f.scope(),f.aes())->candidateFrame();auto done=Journal(f)->recoverExisting();Need(done->status()==(active?FDIJ3::Status::Committed:FDIJ3::Status::DiscardedUnprepared));Need(done->version()==(active?2:1)&&f.model.rows.count==8&&f.read(target)==nil);if(active)Need([expected isEqual:f.read(@"inbox.enc")]);
      fprintf(stderr,"ACTUAL_KILL child=%d signal=%d target=%s actualBytes=%lu syntheticKeychain=1 recovered=1\n",child,SIGKILL,target.UTF8String,(unsigned long)bytes);
    });
  }
}
static void MaximumCase(NSDictionary *headGolden) {
  Case(@"journal-real-maximum-two-full-ledgers-total-space-and-actual-peaks",[=]{
    NSString *home=Home(@"journal-maximum"),*app=[@"" stringByPaddingToLength:256 withString:@"a" startingAtIndex:0];Model model(app);model.bootstrap(home)->initializeOrResume();model.head(home)->seedInitialOrResume();FDIC1::Scope scope(app,model.provider()->observeExisting().inboxInstallation(),@"ios");
    auto make=[&](std::shared_ptr<FDIF1::TestConfig> config){return FDIJ3::Journal::Synthetic(home,app,model.copyPort(),model.addPort(),model.randomPort(),model.deletePort(),config);};
    for(NSUInteger i=0;i<2;i++) {
      NSMutableDictionary *ledger=[headGolden[@"maximum"][i] mutableCopy];ledger[@"inboxInstallation"]=scope.installation;Need(FDIC1::Encode(ledger,scope).length==524288);
      auto config=std::make_shared<FDIF1::TestConfig>();
      uint64_t preparedPeak=0,candidatePeak=0;
      config->phase=[&](FDIF1::TestPhase phase){if(phase!=FDIF1::TestPhase::FileSync)return;uint64_t total=0;for(NSString *leaf in @[@"inbox.enc",@"inbox.prepare.enc",@".inbox-state.part",@".inbox-prepare.part",@"installation.id"]){struct stat s;NSString *p=[Inbox(home) stringByAppendingPathComponent:leaf];if(lstat(p.fileSystemRepresentation,&s)==0)total+=(uint64_t)s.st_size;}if([[NSFileManager defaultManager] fileExistsAtPath:[Inbox(home) stringByAppendingPathComponent:@".inbox-prepare.part"]])preparedPeak=std::max(preparedPeak,total);if([[NSFileManager defaultManager] fileExistsAtPath:[Inbox(home) stringByAppendingPathComponent:@".inbox-state.part"]])candidatePeak=std::max(candidatePeak,total);};
      if(i==1){auto tree=Tree(home);auto rows=model.copyRows();config->availableOverride=1638975;Need(JournalReject([&]{make(config)->commitSuccessor(ledger);})==FDIJ3::ErrorCode::Capacity);Need([tree isEqual:Tree(home)]&&[rows isEqual:model.copyRows()]);config->availableOverride=1638976;}
      auto done=make(config)->commitSuccessor(ledger);Need(done->canonicalBytes().length==524288&&done->version()==i+2&&done->status()==FDIJ3::Status::Committed&&model.rows.count==8);
      NSData *active=[NSData dataWithContentsOfFile:[Inbox(home) stringByAppendingPathComponent:@"inbox.enc"]];Need(active.length==524326&&[done->frameHash() isEqual:FDIB2::Hash(active)]);
      if(i==1){Need(preparedPeak==1573476&&candidatePeak==2097802);fprintf(stderr,"ACTUAL_MAXIMUM preparePeak=%llu candidatePeak=%llu requiredAvailable=1638976\n",(unsigned long long)preparedPeak,(unsigned long long)candidatePeak);}
    }
  });
}
static void MatrixCases(NSDictionary *golden) {
  Need([golden[@"cases"] count]==576);
  NSUInteger index=0;
  for(NSDictionary *s in golden[@"cases"]) {
    NSString *name=[NSString stringWithFormat:@"recovery-matrix-%03lu-%@-%@-%@-%@-%@",(unsigned long)index++,s[@"head"],s[@"active"],s[@"wal"],s[@"prepareTemp"],s[@"activeTemp"]];
    Case(name,[=]{
      Fixture f(name);NSData *before=f.read(@"inbox.enc"),*after=f.candidate();
      NSString *head=s[@"head"],*active=s[@"active"],*wal=s[@"wal"],*pt=s[@"prepareTemp"],*at=s[@"activeTemp"],*expected=s[@"expected"];
      f.wal(after);
      if([@[@"pair",@"after"] containsObject:head])f.advance();
      if([head isEqual:@"after"]){f.write(@"inbox.enc",after,true);f.collect();}
      if([head isEqual:@"wrong"])RowFor(f,@"head")[(__bridge id)kSecAttrAccount]=[NSString stringWithFormat:@"%@.head.%@.99.%@.%@",FDIO2::Base(App),f.scope().installation,FDIB2::Hash(before),TX];
      if([head isEqual:@"third"]) {
        f.advance();NSMutableDictionary *r=[RowFor(f,@"head") mutableCopy];
        r[(__bridge id)kSecAttrAccount]=[NSString stringWithFormat:@"%@.head.%@.3.%@.%@",FDIO2::Base(App),f.scope().installation,FDIB2::Hash(before),TX];[f.model.rows addObject:r];
      }
      if([head isEqual:@"missing"])[f.model.rows removeObject:RowFor(f,@"head")];
      if([active isEqual:@"before"])f.write(@"inbox.enc",before,true);
      else if([active isEqual:@"after"])f.write(@"inbox.enc",after,true);
      else if([active isEqual:@"wrong"])f.write(@"inbox.enc",[NSData dataWithBytes:"unrelated" length:9],true);
      else f.remove(@"inbox.enc");
      if([wal isEqual:@"absent"])f.remove(@"inbox.prepare.enc");
      else if([wal isEqual:@"invalid"])f.write(@"inbox.prepare.enc",[NSData dataWithBytes:"badW" length:4],true);
      if(![pt isEqual:@"absent"])f.write(@".inbox-prepare.part",[NSMutableData dataWithLength:17]);
      if(![at isEqual:@"absent"])f.write(@".inbox-state.part",[at isEqual:@"candidate"]?after:[NSMutableData dataWithLength:[at isEqual:@"empty"]?0:17]);
      auto tree=Tree(f.home);auto rows=f.model.copyRows();
      if([expected isEqual:@"reject"]) {
        JournalReject([&]{Journal(f)->recoverExisting();});Need([tree isEqual:Tree(f.home)]&&[rows isEqual:f.model.copyRows()]);
      } else {
        auto done=Journal(f)->recoverExisting();
        auto status=[expected isEqual:@"committed"]?FDIJ3::Status::Committed:[expected isEqual:@"stable"]?FDIJ3::Status::Stable:FDIJ3::Status::DiscardedUnprepared;
        Need(done->status()==status&&[f.read(@"inbox.enc") isEqual:[expected isEqual:@"committed"]?after:([head isEqual:@"before"]?before:after)]);
        Need(f.read(@"inbox.prepare.enc")==nil&&f.read(@".inbox-state.part")==nil&&f.read(@".inbox-prepare.part")==nil&&f.model.rows.count==8);
        if([expected isEqual:@"stable"])Need([tree isEqual:Tree(f.home)]&&[rows isEqual:f.model.copyRows()]);
      }
    });
  }
}
int main(int argc,char **argv){@autoreleasepool{
  @try{try{selfBinary=[NSString stringWithUTF8String:argv[0]];if(argc>1&&strcmp(argv[1],"--kill-worker")==0)return KillWorker(argc,argv);Need(argc==5);baseHome=[NSString stringWithUTF8String:argv[1]];Need(mkdir(baseHome.fileSystemRepresentation,0700)==0);passed=[NSMutableArray array];InitializeFixture();JournalCases();ErrorCases();KillCases();NSDictionary *golden=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:[NSString stringWithUTF8String:argv[3]]] options:0 error:nil];MatrixCases(golden);NSDictionary *headGolden=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:[NSString stringWithUTF8String:argv[4]]] options:0 error:nil];MaximumCase(headGolden);NSDictionary *out=@{@"passed":@(passed.count),@"cases":passed,@"realHostPOSIX":@YES,@"actualCryptoKit":@YES,@"realKeychain":@NO,@"iOSSDK":@NO,@"device":@NO,@"HostOrIngressReady":@NO};Need([[NSJSONSerialization dataWithJSONObject:out options:NSJSONWritingPrettyPrinted error:nil] writeToFile:[NSString stringWithUTF8String:argv[2]] atomically:NO]);return 0;}catch(const std::exception &e){fprintf(stderr,"CPP_FAIL %s\n",e.what());return 2;}}@catch(NSException *e){fprintf(stderr,"FAIL %s %s\n",e.name.UTF8String,e.reason.UTF8String);return 1;}
}}
