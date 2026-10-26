#import "FoundationDeepLinkInboxBootstrapV1.h"
#import "FoundationDeepLinkInboxHeadBootstrapV1.h"
#import "FoundationDeepLinkInboxProcessOwnerV1.h"
#import "FoundationDeepLinkInboxHeadV1.h"
#import "FoundationDeepLinkInboxNamespaceV1.h"
#import <LocalAuthentication/LocalAuthentication.h>
#include <chrono>
#include <cstdio>
#include <fcntl.h>
#include <functional>
#include <future>
#include <spawn.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>
extern char **environ;
// Hard guard: injected host runners must never reach the real Keychain.
static NSUInteger forbiddenKeychainCalls = 0;
extern "C" OSStatus SecItemCopyMatching(CFDictionaryRef, CFTypeRef *) { forbiddenKeychainCalls++; __builtin_trap(); }
extern "C" OSStatus SecItemAdd(CFDictionaryRef, CFTypeRef *) { forbiddenKeychainCalls++; __builtin_trap(); }
extern "C" OSStatus SecItemUpdate(CFDictionaryRef, CFDictionaryRef) { forbiddenKeychainCalls++; __builtin_trap(); }
extern "C" OSStatus SecItemDelete(CFDictionaryRef) { forbiddenKeychainCalls++; __builtin_trap(); }
extern "C" int SecRandomCopyBytes(SecRandomRef, size_t, void *) { forbiddenKeychainCalls++; __builtin_trap(); }
static NSMutableArray *passed;
static NSString *baseHome;
static void Need(bool b) {
  if (!b)
    @throw [NSException exceptionWithName:@"HOST_ASSERT"
                                   reason:@"assert"
                                 userInfo:nil];
}
static void Case(NSString *n, const std::function<void()> &f) {
  Need(![passed containsObject:n]);
  @autoreleasepool {
    @try {
      auto start = std::chrono::steady_clock::now();
      f();
      [passed addObject:n];
      fprintf(stderr, "CASE_PASS %s %lldms\n", n.UTF8String,
              (long long)std::chrono::duration_cast<std::chrono::milliseconds>(
                  std::chrono::steady_clock::now() - start)
                  .count());
    } @catch (NSException *e) {
      fprintf(stderr, "CASE_FAIL %s %s %s\n", n.UTF8String, e.name.UTF8String,
              e.reason.UTF8String);
      @throw e;
    }
  }
}
static void Reject(const std::function<void()> &f) {
  bool rejected = false;
  @try {
    try {
      f();
    } catch (const FDIPC3::Error &) { rejected=true;
    } catch (const FDIH3::Error &e) { rejected=true;
    } catch (const FDIF1::Error &e) {
      Need(e.code() != FDIF1::ErrorCode::Unsupported);
      rejected = true;
    }
  } @catch (NSException *e) {
    Need([@[
      @"E_INBOX_KEY_STATE_BLOCKED", @"E_INVALID_REQUEST",
      @"E_INBOX_AUTHENTICATION", @"E_INBOX_BOOTSTRAP_UNKNOWN",
      @"E_INBOX_CAPACITY"
    ] containsObject:e.reason]);
    rejected = true;
  }
  Need(rejected);
}
static NSString *Home(NSString *n) {
  NSString *p = [baseHome stringByAppendingPathComponent:n];
  Need(mkdir(p.fileSystemRepresentation, 0700) == 0);
  return p;
}
static NSString *Support(NSString *h) {
  return [h stringByAppendingPathComponent:@"Library/Application Support"];
}
static NSString *Boot(NSString *h) {
  return [Support(h)
      stringByAppendingPathComponent:@"foundation-deeplink-inbox-bootstrap-v1"];
}
static NSString *Inbox(NSString *h) {
  return [Support(h)
      stringByAppendingPathComponent:@"foundation-deeplink-inbox-v1"];
}
static NSDictionary *Tree(NSString *home) {
  NSMutableDictionary *out = [NSMutableDictionary dictionary];
  NSDirectoryEnumerator *e =
      [[NSFileManager defaultManager] enumeratorAtPath:home];
  for (NSString *n in e) {
    NSString *p = [home stringByAppendingPathComponent:n];
    struct stat s;
    Need(lstat(p.fileSystemRepresentation, &s) == 0);
    NSMutableDictionary *r = [@{
      @"mode" : @(s.st_mode),
      @"uid" : @(s.st_uid),
      @"gid" : @(s.st_gid),
      @"nlink" : @(s.st_nlink),
      @"ino" : @(s.st_ino),
      @"dev" : @(s.st_dev),
      @"size" : @(s.st_size)
    } mutableCopy];
    if (S_ISREG(s.st_mode))
      r[@"bytes"] = [NSData dataWithContentsOfFile:p];
    out[n] = r;
  }
  return out;
}
struct Model {
  NSString *__strong app;
  NSMutableArray<NSMutableDictionary *> *__strong rows = [NSMutableArray array];
  int adds = 0, randoms = 0, queries = 0;
  OSStatus failDiscovery = errSecSuccess, failAdd = errSecSuccess;
  std::function<void(NSString *)> phase;
  int deletes=0; OSStatus failDelete=errSecSuccess;
  std::function<void(NSString *)> queryPhase;
  explicit Model(NSString *a) : app([a copy]) {}
  NSArray *copyRows() const {
    NSMutableArray *a = [NSMutableArray array];
    for (NSDictionary *r in rows)
      [a addObject:[r copy]];
    return [a copy];
  }
  OSStatus query(CFDictionaryRef input, CFTypeRef *out) {
    queries++;
    if(queryPhase)queryPhase(@"query.before");
    Need(*out == nullptr);
    NSDictionary *q = (__bridge NSDictionary *)input;
    Need([q[(__bridge id)kSecClass]
             isEqual:(__bridge id)kSecClassGenericPassword] &&
         [q[(__bridge id)kSecAttrService] isEqual:FDIO2::Service(app)] &&
         q[(__bridge id)kSecAttrAccessGroup] == nil);
    Need([q[(__bridge id)kSecUseDataProtectionKeychain] boolValue] &&
         [q[(__bridge id)kSecAttrSynchronizable]
             isEqual:(__bridge id)kSecAttrSynchronizableAny]);
    LAContext *c = q[(__bridge id)kSecUseAuthenticationContext];
    Need(c.interactionNotAllowed);
    NSString *account = q[(__bridge id)kSecAttrAccount];
    NSUInteger limit = [q[(__bridge id)kSecMatchLimit] unsignedIntegerValue];
    bool data = [q[(__bridge id)kSecReturnData] boolValue];
    Need(account ? (limit == 2 && data) : (limit == 10 && !data));
    if (!account && failDiscovery != errSecSuccess)
      return failDiscovery;
    NSMutableArray *a = [NSMutableArray array];
    for (NSDictionary *r in rows) {
      if (account && ![r[(__bridge id)kSecAttrAccount] isEqual:account])
        continue;
      NSMutableDictionary *x = [r mutableCopy];
      if (!data)
        [x removeObjectForKey:(__bridge id)kSecValueData];
      [a addObject:x];
      if (a.count == limit)
        break;
    }
    if (!a.count)
      return errSecItemNotFound;
    *out = CFBridgingRetain(a);
    return errSecSuccess;
  }
  OSStatus add(CFDictionaryRef input) {
    if (phase)
      phase(@"key.add.before");
    if (failAdd != errSecSuccess)
      return failAdd;
    NSDictionary *q = (__bridge NSDictionary *)input;
    NSString *n = q[(__bridge id)kSecAttrAccount];
    Need([q[(__bridge id)kSecClass]
             isEqual:(__bridge id)kSecClassGenericPassword] &&
         [q[(__bridge id)kSecAttrService] isEqual:FDIO2::Service(app)] &&
         q[(__bridge id)kSecAttrAccessible] == nil &&
         q[(__bridge id)kSecAttrAccessControl] != nil &&
         q[(__bridge id)kSecAttrAccessGroup] == nil &&
         [q[(__bridge id)kSecAttrSynchronizable] isEqual:@NO] &&
         [q[(__bridge id)kSecUseDataProtectionKeychain] boolValue]);
    CFErrorRef error = nullptr;
    SecAccessControlRef expected = SecAccessControlCreateWithFlags(
        kCFAllocatorDefault, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        (SecAccessControlCreateFlags)0, &error);
    bool exact = expected && !error &&
        CFGetTypeID((__bridge CFTypeRef)q[(__bridge id)kSecAttrAccessControl]) == SecAccessControlGetTypeID() &&
        CFEqual((__bridge CFTypeRef)q[(__bridge id)kSecAttrAccessControl], expected);
    if (expected) CFRelease(expected);
    if (error) CFRelease(error);
    Need(exact);
    NSData *data = q[(__bridge id)kSecValueData];
    Need(data.length == 32);
    for (NSDictionary *r in rows)
      if ([r[(__bridge id)kSecAttrAccount] isEqual:n])
        return errSecDuplicateItem;
    NSMutableDictionary *r = [q mutableCopy];
    // Injected fixture return, not a claim about OS roundtrip behavior.
    r[(__bridge id)kSecAttrAccessible] =
        (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    [r removeObjectForKey:(__bridge id)kSecClass];
    [r removeObjectForKey:(__bridge id)kSecUseDataProtectionKeychain];
    r[(__bridge id)kSecAttrAccessGroup] = @"SYNTHETIC.com.foundation.host";
    r[(__bridge id)kSecValueData] = [NSData dataWithBytes:data.bytes
                                                   length:data.length];
    [rows addObject:r];
    adds++;
    if (phase)
      phase(@"key.add.after");
    return errSecSuccess;
  }
  OSStatus random(void *b, size_t n) {
    Need(n == 32);
    randoms++;
    for (size_t i = 0; i < n; i++)
      ((uint8_t *)b)[i] = (uint8_t)(randoms + i);
    return errSecSuccess;
  }
  OSStatus remove(CFDictionaryRef input) {
    NSDictionary *q=(__bridge NSDictionary *)input;
    Need([q[(__bridge id)kSecAttrService] isEqual:FDIO2::Service(app)] &&
         [q[(__bridge id)kSecAttrAccount] rangeOfString:@".head."].location!=NSNotFound &&
         [q[(__bridge id)kSecAttrAccessGroup] isEqual:@"SYNTHETIC.com.foundation.host"] &&
         [q[(__bridge id)kSecUseDataProtectionKeychain] boolValue] &&
         q[(__bridge id)kSecReturnAttributes]==nil && q[(__bridge id)kSecMatchLimit]==nil);
    if(phase)phase(@"key.delete.before");
    if(failDelete!=errSecSuccess)return failDelete;
    NSString *n=q[(__bridge id)kSecAttrAccount];NSUInteger at=NSNotFound;
    for(NSUInteger i=0;i<rows.count;i++)if([rows[i][(__bridge id)kSecAttrAccount] isEqual:n]){Need(at==NSNotFound);at=i;}
    if(at==NSNotFound)return errSecItemNotFound;
    [rows removeObjectAtIndex:at];deletes++;
    if(phase)phase(@"key.delete.after");return errSecSuccess;
  }
  FDIO2::Keychain::DeletePort deletePort(){return [this](CFDictionaryRef q){return remove(q);};}
  std::shared_ptr<FDIH3::HeadWriter> writer(NSString *h){return FDIH3::HeadWriter::Synthetic(h,app,copyPort(),addPort(),randomPort(),deletePort());}
  std::shared_ptr<FDIH3::ExistingLoader> loader(NSString *h){return FDIH3::ExistingLoader::Synthetic(h,app,copyPort(),addPort(),randomPort(),deletePort());}
  FDIO2::Keychain::CopyPort copyPort() {
    return [this](CFDictionaryRef q, CFTypeRef *r) { return query(q, r); };
  }
  FDIO2::Keychain::AddPort addPort() {
    return [this](CFDictionaryRef q) { return add(q); };
  }
  FDIO2::Keychain::RandomPort randomPort() {
    return [this](void *b, size_t n) { return random(b, n); };
  }
  std::shared_ptr<FDIBS2::Bootstrap>
  bootstrap(NSString *h, std::shared_ptr<FDIBF2::TestConfig> c = {}) {
    return FDIBS2::Bootstrap::Synthetic(h, app, copyPort(), addPort(),
                                        randomPort(), std::move(c));
  }
  std::shared_ptr<FDIBS2::HeadBootstrap>
  head(NSString *h, std::shared_ptr<FDIBF2::TestConfig> c = {}) {
    return FDIBS2::HeadBootstrap::Synthetic(h, app, copyPort(), addPort(),
                                            randomPort(), std::move(c));
  }
  std::shared_ptr<FDIK2::KeyProvider> provider() {
    return FDIK2::KeyProvider::SyntheticForApp(app, copyPort());
  }
};
static NSDictionary *Empty(NSString *app, NSString *i) {
  return @{
    @"appId" : app,
    @"episodes" : @[],
    @"formatVersion" : @1,
    @"inboxInstallation" : i,
    @"nextIngressSeq" : @1,
    @"platform" : @"ios",
    @"purpose" : @"native-deep-link-ingress-v1",
    @"records" : @[],
    @"timeFloor" : @0,
    @"version" : @1
  };
}
static NSString *fixtureHome;
static NSArray *fixtureRows;
static int fixtureAdds, fixtureRandoms;
static NSString *App=@"com.foundation.ios.head.synthetic";
static NSString *TX=@"33333333-3333-4333-8333-333333333333";
struct Fixture {
  NSString *__strong home;
  Model model{App};
  explicit Fixture(NSString *name) {
    home=[baseHome stringByAppendingPathComponent:name];
    Need([[NSFileManager defaultManager] copyItemAtPath:fixtureHome toPath:home error:nil]);
    for(NSDictionary *r in fixtureRows)[model.rows addObject:[r mutableCopy]];
    model.adds=fixtureAdds;model.randoms=fixtureRandoms;
  }
  NSString *file(NSString *leaf){return [Inbox(home) stringByAppendingPathComponent:leaf];}
  NSData *read(NSString *leaf){return [NSData dataWithContentsOfFile:file(leaf)];}
  FDIC1::Scope scope(){return FDIC1::Scope(App,model.provider()->observeExisting().inboxInstallation(),@"ios");}
  NSData *aes(){for(NSDictionary *r in model.rows)if([r[(__bridge id)kSecAttrAccount] rangeOfString:@".aes."].location!=NSNotFound)return r[(__bridge id)kSecValueData];Need(false);return nil;}
  void write(NSString *leaf,NSData *bytes,bool replace=false){
    int fd=open(file(leaf).fileSystemRepresentation,O_WRONLY|O_CREAT|(replace?O_TRUNC:O_EXCL)|O_NOFOLLOW|O_CLOEXEC,0600);Need(fd>=0);
    size_t n=0;while(n<bytes.length){ssize_t r=::write(fd,(const uint8_t *)bytes.bytes+n,bytes.length-n);Need(r>0);n+=r;}
    Need(fsync(fd)==0 && close(fd)==0);int d=open(Inbox(home).fileSystemRepresentation,O_RDONLY|O_DIRECTORY|O_CLOEXEC);Need(d>=0 && fsync(d)==0 && close(d)==0);
  }
  void remove(NSString *leaf){Need(unlink(file(leaf).fileSystemRepresentation)==0);int d=open(Inbox(home).fileSystemRepresentation,O_RDONLY|O_DIRECTORY|O_CLOEXEC);Need(d>=0&&fsync(d)==0&&close(d)==0);}
  NSData *candidate(uint64_t version=2){auto sc=scope();NSMutableDictionary *l=[FDIE1::OpenActive(read(@"inbox.enc"),sc,aes())->ledger() mutableCopy];l[@"version"]=@(version);return FDIE1::SealActive(l,sc,aes());}
  NSData *prepare(NSData *after,NSString *tx=TX){return FDIPE3::SealPrepared(read(@"inbox.enc"),after,scope(),tx,aes());}
  void wal(NSData *after,NSString *tx=TX){write(@"inbox.prepare.enc",prepare(after,tx));}
  void advance(){model.writer(home)->withExistingWritable([&](auto c){c->advancePrepared();});}
  void collect(){model.writer(home)->withExistingWritable([&](auto c){c->collectPredecessor();});}
  std::shared_ptr<const FDIH3::ExistingCurrentObservation> load(){return model.loader(home)->loadExisting();}
  void unchanged(const std::function<void()> &work){auto tree=Tree(home);auto rows=model.copyRows();int a=model.adds,d=model.deletes,r=model.randoms;Reject(work);Need([tree isEqual:Tree(home)]&&[rows isEqual:model.copyRows()]&&a==model.adds&&d==model.deletes&&r==model.randoms);}
};
static void InitializeFixture(){
  fixtureHome=Home(@"genesis-fixture");Model m(App);m.bootstrap(fixtureHome)->initializeOrResume();m.head(fixtureHome)->seedInitialOrResume();fixtureRows=m.copyRows();fixtureAdds=m.adds;fixtureRandoms=m.randoms;Need(fixtureRows.count==8);
}
static NSMutableDictionary *RowFor(Fixture &f,NSString *role){for(NSMutableDictionary *r in f.model.rows)if([r[(__bridge id)kSecAttrAccount] rangeOfString:[NSString stringWithFormat:@".%@.",role]].location!=NSNotFound)return r;Need(false);return nil;}
static NSDictionary *oracle;
static void NamespaceCases(){
  for(NSDictionary *v in oracle[@"vectors"]){
    Case(v[@"id"],[&]{NSMutableArray *attrs=[NSMutableArray array];for(NSString *suffix in v[@"suffix"])[attrs addObject:@{(__bridge id)kSecAttrAccount:[oracle[@"base"] stringByAppendingFormat:@".%@",suffix]}];bool accepted=false;@try{FDIN3::Parse(oracle[@"app"],attrs);accepted=true;}@catch(NSException *e){Need([e.reason isEqual:@"E_INBOX_KEY_STATE_BLOCKED"]);}Need(accepted==[v[@"accepted"] boolValue]);});
  }
}
static void NativeCases(){
  Case(@"ordinary-cold-real-AES-current-read-and-defensive-copy",[]{Fixture f(@"cold");auto x=f.load();Need([x->ledger()[@"version"] isEqual:@1]);NSMutableData *d=[x->canonicalBytes() mutableCopy];((uint8_t *)d.mutableBytes)[0]=0;Need(((const uint8_t *)x->canonicalBytes().bytes)[0]=='{');Need([x->description() isEqual:@"ExistingCurrentObservation(at-locked-read-not-grant)"]);Need([f.load()->ledger()[@"version"] isEqual:@1]);});
  Case(@"ordinary-does-not-seed-unseeded-COMPLETE",[]{Fixture f(@"unseeded");for(NSUInteger n=f.model.rows.count;n-->0;)if([f.model.rows[n][(__bridge id)kSecAttrAccount] rangeOfString:@".head"].location!=NSNotFound)[f.model.rows removeObjectAtIndex:n];f.unchanged([&]{f.load();});});
  Case(@"advance-pair-publish-GC-cold-load-two-successors",[]{Fixture f(@"flow");for(uint64_t v=2;v<=3;v++){NSData *after=f.candidate(v);f.wal(after);int a=f.model.adds;f.advance();Need(f.model.rows.count==9&&f.model.adds==a+1);f.advance();Need(f.model.adds==a+1);f.unchanged([&]{f.load();});f.write(@"inbox.enc",after,true);f.collect();Need(f.model.rows.count==8);int d=f.model.deletes;f.collect();Need(f.model.deletes==d);f.unchanged([&]{f.load();});f.remove(@"inbox.prepare.enc");Need([f.load()->ledger()[@"version"] unsignedLongLongValue]==v);}});
  Case(@"before-single-active-after-is-blocked",[]{Fixture f(@"bad-order");NSData *a=f.candidate();f.wal(a);f.write(@"inbox.enc",a,true);f.unchanged([&]{f.advance();});f.unchanged([&]{f.collect();});});
  Case(@"pair-before-active-GC-refused",[]{Fixture f(@"gc-before");f.wal(f.candidate());f.advance();f.unchanged([&]{f.collect();});});
  Case(@"pair-without-WAL-retained-blocked",[]{Fixture f(@"pair-no-wal");f.wal(f.candidate());f.advance();f.remove(@"inbox.prepare.enc");f.unchanged([&]{f.load();});f.unchanged([&]{f.advance();});});
  Case(@"after-single-restored-before-does-not-lower-head",[]{Fixture f(@"restored-before");NSData *before=f.read(@"inbox.enc"),*a=f.candidate();f.wal(a);f.advance();f.write(@"inbox.enc",a,true);f.collect();f.write(@"inbox.enc",before,true);int adds=f.model.adds,deletes=f.model.deletes;f.advance();Need(f.model.adds==adds&&f.model.deletes==deletes);f.unchanged([&]{f.collect();});f.unchanged([&]{f.load();});});
  Case(@"old-active-rollback-without-WAL-rejected",[]{Fixture f(@"rollback");NSData *before=f.read(@"inbox.enc"),*a=f.candidate();f.wal(a);f.advance();f.write(@"inbox.enc",a,true);f.collect();f.remove(@"inbox.prepare.enc");f.write(@"inbox.enc",before,true);f.unchanged([&]{f.load();});});
  for(NSString *leaf in @[@".inbox-state.part",@".inbox-prepare.part",@"inbox.prepare.enc"]){
    Case([@"ordinary-temp-WAL-refusal-" stringByAppendingString:leaf],[=]{Fixture f([@"temp-" stringByAppendingString:leaf]);NSData *b=[leaf isEqual:@".inbox-state.part"]?f.candidate():f.prepare(f.candidate());f.write(leaf,b);f.unchanged([&]{f.load();});});
  }
  for(NSString *leaf in @[@"inbox.lock",@"installation.id",@"inbox.enc"]){
    Case([@"missing-existing-leaf-not-recreated-" stringByAppendingString:leaf],[=]{Fixture f([@"missing-" stringByAppendingString:leaf]);f.remove(leaf);f.unchanged([&]{f.load();});f.unchanged([&]{f.advance();});});
  }
  for(NSString *role in @[@"aes",@"auth",@"head",@"head-ready",@"head-intent",@"complete",@"bound"]){
    Case([@"missing-protected-role-" stringByAppendingString:role],[=]{Fixture f([@"missing-role-" stringByAppendingString:role]);[f.model.rows removeObject:RowFor(f,role)];f.unchanged([&]{f.load();});});
  }
  for(NSString *role in @[@"aes",@"auth"]){Case([@"replacement-real-material-" stringByAppendingString:role],[=]{Fixture f([@"replace-" stringByAppendingString:role]);RowFor(f,role)[(__bridge id)kSecValueData]=[NSMutableData dataWithLength:32];f.unchanged([&]{f.load();});});}
  Case(@"real-active-AEAD-tamper",[]{Fixture f(@"active-tamper");NSMutableData *d=[f.read(@"inbox.enc") mutableCopy];((uint8_t *)d.mutableBytes)[d.length-1]^=1;f.write(@"inbox.enc",d,true);f.unchanged([&]{f.load();});});
  Case(@"real-prepared-AEAD-tamper",[]{Fixture f(@"prepare-tamper");NSMutableData *d=[f.prepare(f.candidate()) mutableCopy];((uint8_t *)d.mutableBytes)[d.length-1]^=1;f.write(@"inbox.prepare.enc",d);f.unchanged([&]{f.advance();});});
  Case(@"valid-different-active-same-version-hash-rejected",[]{Fixture f(@"active-reseal");auto s=f.scope();NSData *d=FDIE1::SealActive(Empty(App,s.installation),s,f.aes());Need(![d isEqual:f.read(@"inbox.enc")]);f.write(@"inbox.enc",d,true);f.unchanged([&]{f.load();});});
  Case(@"expired-writer-context-cannot-mutate",[]{Fixture f(@"expired");f.wal(f.candidate());std::shared_ptr<FDIH3::WriterContext> saved;f.model.writer(f.home)->withExistingWritable([&](auto c){saved=c;});f.unchanged([&]{saved->advancePrepared();});f.unchanged([&]{saved->collectPredecessor();});});
  Case(@"foreign-thread-context-cannot-mutate",[]{Fixture f(@"thread");f.wal(f.candidate());f.model.writer(f.home)->withExistingWritable([&](auto c){std::thread t([&]{f.unchanged([&]{c->advancePrepared();});});t.join();});});
  Case(@"nested-loader-rejected-before-second-lock",[]{Fixture f(@"nested");f.model.writer(f.home)->withExistingWritable([&](auto){auto start=std::chrono::steady_clock::now();f.unchanged([&]{f.load();});Need(std::chrono::steady_clock::now()-start<std::chrono::seconds(1));});});
  Case(@"native-add-error-unknown-without-retry",[]{Fixture f(@"add-error");f.wal(f.candidate());f.model.failAdd=errSecAuthFailed;int a=f.model.adds,r=f.model.randoms;auto tree=Tree(f.home);bool unknown=false;try{f.advance();}catch(const FDIH3::Error &e){unknown=e.code()==FDIH3::ErrorCode::Unknown;}Need(unknown&&a==f.model.adds&&r+1==f.model.randoms&&[tree isEqual:Tree(f.home)]);});
  Case(@"native-delete-error-unknown-WAL-pair-preserved",[]{Fixture f(@"delete-error");NSData *a=f.candidate();f.wal(a);f.advance();f.write(@"inbox.enc",a,true);f.model.failDelete=errSecAuthFailed;auto tree=Tree(f.home);auto rows=f.model.copyRows();bool unknown=false;try{f.collect();}catch(const FDIH3::Error &e){unknown=e.code()==FDIH3::ErrorCode::Unknown;}Need(unknown&&[tree isEqual:Tree(f.home)]&&[rows isEqual:f.model.copyRows()]);});
  for(NSString *effect in @[@"key.add.after",@"key.delete.after"]){Case([@"unknown-after-real-model-effect-" stringByAppendingString:effect],[=]{Fixture f([@"after-effect-" stringByAppendingString:effect]);NSData *a=f.candidate();f.wal(a);if([effect isEqual:@"key.delete.after"]){f.advance();f.write(@"inbox.enc",a,true);}f.model.phase=[&](NSString *p){if([p isEqual:effect])@throw [NSException exceptionWithName:@"CUT" reason:@"cut" userInfo:nil];};bool unknown=false;try{if([effect isEqual:@"key.add.after"])f.advance();else f.collect();}catch(const FDIH3::Error &e){unknown=e.code()==FDIH3::ErrorCode::Unknown;}Need(unknown);f.model.phase={};if([effect isEqual:@"key.add.after"]){Need(f.model.rows.count==9);int n=f.model.adds;f.advance();Need(n==f.model.adds);}else{Need(f.model.rows.count==8);int n=f.model.deletes;f.collect();Need(n==f.model.deletes);}Need(f.read(@"inbox.prepare.enc")!=nil);});}
  Case(@"exact-delta-add-preserves-all-existing-material",[]{Fixture f(@"delta-add");f.wal(f.candidate());f.model.phase=[&](NSString *p){if([p isEqual:@"key.add.after"])RowFor(f,@"head-ready")[(__bridge id)kSecValueData]=[NSMutableData dataWithLength:32];};bool unknown=false;try{f.advance();}catch(const FDIH3::Error &e){unknown=e.code()==FDIH3::ErrorCode::Unknown;}Need(unknown&&f.model.rows.count==9);});
  Case(@"exact-delta-delete-preserves-highest-material",[]{Fixture f(@"delta-delete");NSData *a=f.candidate();f.wal(a);f.advance();f.write(@"inbox.enc",a,true);f.model.phase=[&](NSString *p){if([p isEqual:@"key.delete.after"])RowFor(f,@"head")[(__bridge id)kSecValueData]=[NSMutableData dataWithLength:32];};bool unknown=false;try{f.collect();}catch(const FDIH3::Error &e){unknown=e.code()==FDIH3::ErrorCode::Unknown;}Need(unknown&&f.model.rows.count==8);});
  Case(@"accurate-candidate-temp-only-after-protected-advance",[]{Fixture f(@"candidate-temp");NSData *a=f.candidate();f.wal(a);f.write(@".inbox-state.part",a);f.unchanged([&]{f.advance();});f.remove(@".inbox-state.part");f.advance();f.write(@".inbox-state.part",a);f.advance();f.unchanged([&]{f.collect();});});
  Case(@"unknown-candidate-temp-blocked-after-advance",[]{Fixture f(@"unknown-temp");NSData *a=f.candidate();f.wal(a);f.advance();f.write(@".inbox-state.part",f.read(@"inbox.enc"));f.unchanged([&]{f.advance();});});
  Case(@"ten-item-sentinel-before-material",[]{Fixture f(@"ten");for(int i=0;i<2;i++){NSMutableDictionary *r=[f.model.rows[0] mutableCopy];r[(__bridge id)kSecAttrAccount]=[FDIO2::Base(App) stringByAppendingFormat:@".unknown%d",i];[f.model.rows addObject:r];}f.unchanged([&]{f.load();});});
  Case(@"unknown-role-eight-plus-one-before-material",[]{Fixture f(@"unknown-role");NSMutableDictionary *r=[f.model.rows[0] mutableCopy];r[(__bridge id)kSecAttrAccount]=[FDIO2::Base(App) stringByAppendingString:@".arbitrary"];[f.model.rows addObject:r];f.unchanged([&]{f.load();});});
  for(NSString *field in @[@"accessible",@"sync",@"group",@"control",@"length"]){Case([@"policy-reject-" stringByAppendingString:field],[=]{Fixture f([@"policy-" stringByAppendingString:field]);auto r=RowFor(f,@"head");if([field isEqual:@"accessible"])r[(__bridge id)kSecAttrAccessible]=(__bridge id)kSecAttrAccessibleAfterFirstUnlock;else if([field isEqual:@"sync"])r[(__bridge id)kSecAttrSynchronizable]=@YES;else if([field isEqual:@"group"])r[(__bridge id)kSecAttrAccessGroup]=@"";else if([field isEqual:@"control"])r[(__bridge id)kSecAttrAccessControl]=@"bad";else r[(__bridge id)kSecValueData]=[NSMutableData dataWithLength:31];f.unchanged([&]{f.load();});});}
  Case(@"discovery-entitlement-error-not-absence",[]{Fixture f(@"entitlement");f.model.failDiscovery=errSecMissingEntitlement;f.unchanged([&]{f.load();});});
  Case(@"ordinary-stale-replacement-during-fresh-snapshot-refused",[]{Fixture f(@"drift-read");int q=0;bool changed=false;f.model.queryPhase=[&](NSString *){if(++q==95){changed=true;RowFor(f,@"head")[(__bridge id)kSecValueData]=[NSMutableData dataWithLength:32];}};bool rejected=false;@try{try{f.load();}catch(const FDIH3::Error &){rejected=true;}}@catch(NSException *){rejected=true;}Need(rejected&&changed);});
  Case(@"advance-fresh-material-drift-before-effect-refused",[]{Fixture f(@"drift-write");f.wal(f.candidate());int adds=f.model.adds,deletes=f.model.deletes;f.model.writer(f.home)->withExistingWritable([&](auto c){int q=0;f.model.queryPhase=[&](NSString *){if(++q==14)RowFor(f,@"head-ready")[(__bridge id)kSecValueData]=[NSMutableData dataWithLength:32];};Reject([&]{c->advancePrepared();});f.model.queryPhase={};});Need(adds==f.model.adds&&deletes==f.model.deletes);});
  Case(@"pre-head-native-capacity-refuses-without-OS-effect",[]{Fixture f(@"capacity");f.wal(f.candidate());auto config=std::make_shared<FDIF1::TestConfig>();config->availableOverride=FDIF1::Headroom;auto writer=FDIH3::HeadWriter::Synthetic(f.home,App,f.model.copyPort(),f.model.addPort(),f.model.randomPort(),f.model.deletePort(),config);f.unchanged([&]{writer->withExistingWritable([&](auto c){c->advancePrepared();});});});
  Case(@"pre-head-real-sync-failure-leaves-OS-unchanged",[]{Fixture f(@"syncfail");f.wal(f.candidate());auto config=std::make_shared<FDIF1::TestConfig>();config->fileSyncError=EIO;auto writer=FDIH3::HeadWriter::Synthetic(f.home,App,f.model.copyPort(),f.model.addPort(),f.model.randomPort(),f.model.deletePort(),config);f.unchanged([&]{writer->withExistingWritable([&](auto c){c->advancePrepared();});});});
  Case(@"predecessor-delete-requires-real-candidate-sync",[]{Fixture f(@"gc-syncfail");NSData *a=f.candidate();f.wal(a);f.advance();f.write(@"inbox.enc",a,true);auto config=std::make_shared<FDIF1::TestConfig>();config->fileSyncError=EIO;auto writer=FDIH3::HeadWriter::Synthetic(f.home,App,f.model.copyPort(),f.model.addPort(),f.model.randomPort(),f.model.deletePort(),config);f.unchanged([&]{writer->withExistingWritable([&](auto c){c->collectPredecessor();});});});
  Case(@"prepare-only-existing-RO-not-promoted",[]{Fixture f(@"prepare-only");f.wal(f.candidate());f.remove(@"inbox.enc");f.unchanged([&]{f.load();});f.unchanged([&]{f.advance();});});
  Case(@"exact-WAL-replacement-before-head-refused",[]{Fixture f(@"wal-replace");f.wal(f.candidate());auto config=std::make_shared<FDIF1::TestConfig>();bool changed=false;config->phase=[&](FDIF1::TestPhase p){if(!changed&&p==FDIF1::TestPhase::FileSync){changed=true;NSData *d=f.read(@"inbox.prepare.enc");f.remove(@"inbox.prepare.enc");f.write(@"inbox.prepare.enc",d);}};int adds=f.model.adds,deletes=f.model.deletes;auto writer=FDIH3::HeadWriter::Synthetic(f.home,App,f.model.copyPort(),f.model.addPort(),f.model.randomPort(),f.model.deletePort(),config);Reject([&]{writer->withExistingWritable([&](auto c){c->advancePrepared();});});Need(changed&&f.model.adds==adds&&f.model.deletes==deletes);});
  for(NSString *kind in @[@"unknown",@"symlink",@"hardlink",@"mode"]){Case([@"physical-refusal-" stringByAppendingString:kind],[=]{Fixture f([@"physical-" stringByAppendingString:kind]);if([kind isEqual:@"unknown"])f.write(@"unknown.bin",[NSData dataWithBytes:"x" length:1]);else if([kind isEqual:@"symlink"]){f.remove(@"inbox.enc");Need(symlink("installation.id",f.file(@"inbox.enc").fileSystemRepresentation)==0);}else if([kind isEqual:@"hardlink"])Need(link(f.file(@"inbox.enc").fileSystemRepresentation,f.file(@".inbox-state.part").fileSystemRepresentation)==0);else Need(chmod(f.file(@"inbox.enc").fileSystemRepresentation,0644)==0);f.unchanged([&]{f.load();});});}
  Case(@"Unknown-poisons-context-even-when-callback-catches",[]{Fixture f(@"unknown-poison");f.wal(f.candidate());f.model.failAdd=errSecAuthFailed;bool finalUnknown=false;try{f.model.writer(f.home)->withExistingWritable([&](auto c){bool inner=false;try{c->advancePrepared();}catch(const FDIH3::Error &e){inner=e.code()==FDIH3::ErrorCode::Unknown;}Need(inner);Reject([&]{c->advancePrepared();});});}catch(const FDIH3::Error &e){finalUnknown=e.code()==FDIH3::ErrorCode::Unknown;}Need(finalUnknown&&f.model.rows.count==8);});
  Case(@"post-head-final-lease-checkpoint-retains-Unknown",[]{Fixture f(@"final-unknown");f.wal(f.candidate());bool finalUnknown=false;try{f.model.writer(f.home)->withExistingWritable([&](auto c){c->advancePrepared();f.remove(@"inbox.lock");});}catch(const FDIH3::Error &e){finalUnknown=e.code()==FDIH3::ErrorCode::Unknown;}Need(finalUnknown&&f.model.rows.count==9&&f.read(@"inbox.prepare.enc")!=nil);});

  Case(@"durable-formal-WAL-same-bytes-new-inode-during-pre-effect-snapshot-refused",[]{Fixture f(@"late-wal-replace");f.wal(f.candidate());int adds=f.model.adds;bool changed=false,rejected=false;f.model.writer(f.home)->withExistingWritable([&](auto c){int q=0;f.model.queryPhase=[&](NSString *){if(++q==80){changed=true;NSData *d=f.read(@"inbox.prepare.enc");f.remove(@"inbox.prepare.enc");f.write(@"inbox.prepare.enc",d);}};@try{try{c->advancePrepared();}catch(const FDIH3::Error &){rejected=true;}catch(const FDIF1::Error &){rejected=true;}}@catch(NSException *){rejected=true;}f.model.queryPhase={};});fprintf(stderr,"INODE_BOUNDARY changed=%d rejected=%d addsBefore=%d addsAfter=%d actualHeadRows=%lu\n",changed,rejected,adds,f.model.adds,(unsigned long)f.model.rows.count);Need(changed&&rejected&&f.model.adds==adds&&f.model.rows.count==8);});

  Case(@"real-maximum-dual-ledger-inventory-and-second-cold-commit",[]{
    NSString *home=Home(@"maximum");NSString *app=[@"" stringByPaddingToLength:256 withString:@"a" startingAtIndex:0];Model m(app);m.bootstrap(home)->initializeOrResume();m.head(home)->seedInitialOrResume();auto discovery=m.provider()->observeExisting();FDIC1::Scope scope(app,discovery.inboxInstallation(),@"ios");NSData *key=nil;for(NSDictionary *r in m.rows)if([r[(__bridge id)kSecAttrAccount] rangeOfString:@".aes."].location!=NSNotFound)key=r[(__bridge id)kSecValueData];Need(key.length==32);
    auto files=FDIF1::TestAccess::OpenSyntheticExisting(home,app,scope);
    for(NSUInteger i=0;i<2;i++){
      NSMutableDictionary *ledger=[oracle[@"maximum"][i] mutableCopy];ledger[@"inboxInstallation"]=scope.installation;Need(FDIC1::Encode(ledger,scope).length==524288);NSData *candidate=FDIE1::SealActive(ledger,scope,key);Need(candidate.length==524326);
      NSData *before=[NSData dataWithContentsOfFile:[Inbox(home) stringByAppendingPathComponent:@"inbox.enc"]];NSData *prepared=FDIPE3::SealPrepared(before,candidate,scope,TX,key);if(i==1)Need(prepared.length==1049114);
      files->withExistingLease([&](auto l){auto absent=l->observe(FDIF1::Slot::Prepare);auto temp=l->writeExclusiveTemp(FDIF1::TempKind::Prepare,prepared);l->publishExact(FDIF1::TempKind::Prepare,temp,absent);l->syncParent();});
      m.writer(home)->withExistingWritable([&](auto c){c->advancePrepared();});
      files->withExistingLease([&](auto l){auto before=l->observe(FDIF1::Slot::Active);auto temp=l->writeExclusiveTemp(FDIF1::TempKind::Active,candidate);if(i==1)Need(l->inventory().total==2097802);l->publishExact(FDIF1::TempKind::Active,temp,before);l->syncParent();});
      m.writer(home)->withExistingWritable([&](auto c){c->collectPredecessor();});
      files->withExistingLease([&](auto l){l->removeExact(l->observe(FDIF1::Slot::Prepare));l->syncParent();});
      auto loaded=m.loader(home)->loadExisting();Need(loaded->canonicalBytes().length==524288&&[loaded->ledger()[@"version"] unsignedIntegerValue]==i+2);
    }
  });

}
int main(int argc,char **argv){@autoreleasepool{
  @try{Need(argc==4);oracle=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:[NSString stringWithUTF8String:argv[3]]] options:0 error:nil];Need([oracle isKindOfClass:NSDictionary.class]);baseHome=[NSString stringWithUTF8String:argv[1]];Need(mkdir(baseHome.fileSystemRepresentation,0700)==0);passed=[NSMutableArray array];InitializeFixture();NamespaceCases();NativeCases();
    Need(forbiddenKeychainCalls == 0);
    NSDictionary *out=@{@"forbiddenKeychainCalls":@(forbiddenKeychainCalls),@"passed":@(passed.count),@"cases":passed,@"realKeychain":@NO,@"iOSSDK":@NO,@"device":@NO,@"realHostPOSIX":@YES,@"productionJournal":@NO,@"HostOrIngressReady":@NO};
    Need([[NSJSONSerialization dataWithJSONObject:out options:NSJSONWritingPrettyPrinted error:nil] writeToFile:[NSString stringWithUTF8String:argv[2]] atomically:NO]);return 0;
  }@catch(NSException *e){fprintf(stderr,"FAIL %s %s\n",e.name.UTF8String,e.reason.UTF8String);return 1;}
}}
