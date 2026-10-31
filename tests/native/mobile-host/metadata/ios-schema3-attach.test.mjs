import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,readdirSync,rmSync,lstatSync,existsSync,realpathSync,symlinkSync,openSync,closeSync,ftruncateSync,chmodSync} from 'node:fs';
import {spawn,spawnSync} from '../../../../packages/foundation-native-session/tests/native-port-process.mjs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
const ROOT=process.cwd(),NATIVE=path.join(ROOT,'packages/foundation-native-session/ios');
const enabled=process.platform==='darwin'&&process.env.FOUNDATION_IOS_SCHEMA3_ATTACH_TESTS==='1';
const native=(n,f)=>test(n,{skip:!enabled,timeout:30000},f);
let work,binary,serial=0;
function cmd(p,a){const r=spawnSync(p,a,{cwd:ROOT,encoding:'utf8'});assert.equal(r.status,0,r.stderr||r.stdout);return r.stdout.trim();}
function prepare(){if(work)return;work=realpathSync(mkdtempSync(path.join(tmpdir(),'b15-ios-candidate-gate-')));const app=path.join(work,'Enrollment.app/Contents');mkdirSync(path.join(app,'MacOS'),{recursive:true});writeFileSync(path.join(app,'Info.plist'),'<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.foundation.CandidateEnrollmentTest</string><key>CFBundleExecutable</key><string>enrollment</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>');binary=path.join(app,'MacOS/enrollment');const lib=path.join(work,'libEnrollmentCrypto.dylib');cmd('xcrun',['swiftc','-emit-library',path.join(process.cwd(),'packages/foundation-native-storage/ios/FoundationSessionCrypto.swift'),'-o',lib]);
const old=readFileSync(path.join(ROOT,'tests/native/mobile-host/metadata/ios-commit.test.mjs'),'utf8'),prefix=old.slice(old.indexOf('String.raw`')+11,old.indexOf('` +\n    s +')),functions=old.slice(old.indexOf('static id TestSession'),old.indexOf('int main(int argc'));
const s=readFileSync(path.join(ROOT, 'packages/foundation-native-session/ios/FoundationSession.mm'),'utf8'),i=readFileSync(path.join(process.cwd(),'packages/foundation-native-image/ios/FoundationImage.mm'),'utf8'),s3=readFileSync(path.join(ROOT,'tests/native/mobile-host/metadata/ios-session-v3-persistence.test.mjs'),'utf8'),s3functions=s3.slice(s3.indexOf('static NSString *S3SavedSource'),s3.indexOf('int main(int argc',s3.indexOf('static NSString *S3SavedSource')));
const boot=readFileSync(path.join(ROOT,'packages/foundation-native-boot/ios/FoundationBoot.mm'),'utf8'),bootFunctions=boot.slice(boot.indexOf('static const NSUInteger BootLimit'),boot.indexOf('@implementation FoundationBootLedger')),bootLedger=boot.slice(boot.indexOf('@implementation FoundationBootLedger'),boot.indexOf('+ (UIViewController *)recoveryController'))+'@end\n',sessionMethods=s.slice(s.indexOf('static void FSBump('));
const source=prefix+String.raw`
#import "FoundationBootConfiguration.h"
@interface FoundationBootLedger:NSObject
+ (void)configureReleaseFailureJournal:(BOOL)enabled;+ (NSDictionary *)beginHostBoot;+ (NSDictionary *)snapshot;+ (id)withSessionGate:(NSString *)bootId work:(id (^)(void))work;+ (id)withReleaseLaunchGate:(NSString *)bootId scopeKey:(NSString *)scopeKey releaseId:(NSString *)releaseId launchId:(NSString *)launchId generation:(NSNumber *)generation work:(id (^)(void))work;+ (NSDictionary *)prepareReload;+ (NSDictionary *)retryHostBoot:(NSString *)bootId error:(NSError **)error;
@end
@interface FoundationSession:NSObject
@property(nonatomic,strong) id moduleRegistry;
@end
typedef void (^RCTPromiseResolveBlock)(id);
typedef void (^RCTPromiseRejectBlock)(NSString *,NSString *,NSError *);
#define RCT_EXPORT_MODULE(name)
#define RCT_EXPORT_METHOD(method) - (void)method
#define RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(method) - (id)method
#import "FoundationNetworkFenceGuard.h"
static NSDictionary *GConfiguration(){NSString *mode=NSProcessInfo.processInfo.environment[@"GATE_MODE"];if([mode isEqual:@"bundle"])return NSBundle.mainBundle.infoDictionary;if([mode isEqual:@"disabled"])return @{};NSMutableDictionary *c=[@{@"FoundationCandidateKeyProviderEnabled":@YES,@"FoundationCandidateKeyAccessGroup":[@"LOCALTEST." stringByAppendingString:NSBundle.mainBundle.bundleIdentifier],@"FoundationCandidateKeyAppIdentifierPrefix":@"LOCALTEST",@"FoundationCandidateKeySigningPolicyHash":[@"1" stringByPaddingToLength:64 withString:@"1" startingAtIndex:0]}mutableCopy];if([mode isEqual:@"partial"])[c removeObjectForKey:@"FoundationCandidateKeyAccessGroup"];if([mode isEqual:@"bad-boolean"])c[@"FoundationCandidateKeyProviderEnabled"]=@1;if([mode isEqual:@"bad-policy"])c[@"FoundationCandidateKeySigningPolicyHash"]=@"bad";return c;}
#define FOUNDATION_CANDIDATE_GATE_TEST_CONFIGURATION GConfiguration

static void ECut(NSString *phase){
 if([NSProcessInfo.processInfo.environment[@"ENROLLMENT_CUT"]isEqual:phase])kill(getpid(),SIGKILL);
 if([NSProcessInfo.processInfo.environment[@"PARENT_REPLACE_PHASE"]isEqual:phase]){NSString *root=[[TestBase()stringByAppendingPathComponent:@"support"]stringByAppendingPathComponent:@"foundation-session-v2"],*kind=NSProcessInfo.processInfo.environment[@"PARENT_REPLACE_KIND"],*target=[kind isEqual:@"source"]?root:[root stringByAppendingPathComponent:@"network-legacy-v3"],*moved=[TestBase()stringByAppendingPathComponent:@"displaced-parent"];FMCRequire(rename(target.fileSystemRepresentation,moved.fileSystemRepresentation)==0);if([kind isEqual:@"symlink"])FMCRequire(symlink(moved.fileSystemRepresentation,target.fileSystemRepresentation)==0);else FMCRequire(mkdir(target.fileSystemRepresentation,0700)==0);}
}
static ssize_t EWrite(NSString *kind,int fd,const void *v,size_t n){if(getenv("ENROLLMENT_DISKFULL")){errno=ENOSPC;return -1;}return write(fd,v,getenv("ENROLLMENT_SHORTWRITE")?MIN(n,(size_t)7):n);}
static int ERename(NSString *kind,NSString *source,NSString *target){if(getenv("ENROLLMENT_RENAME_ERROR")){errno=EIO;return -1;}int r=rename(source.fileSystemRepresentation,target.fileSystemRepresentation);if(getenv("ENROLLMENT_RENAME_UNKNOWN")||([kind isEqual:@"r"]&&getenv("R_RENAME_UNKNOWN"))){errno=EIO;return -1;}return r;}
static int EDirectorySync(NSString *kind,int fd){int r=fsync(fd);if(getenv("ENROLLMENT_DIRECTORY_UNKNOWN")||([kind isEqual:@"r"]&&getenv("R_FORMAL_DIRECTORY_UNKNOWN")&&access([[[TestBase()stringByAppendingPathComponent:@"support/foundation-session-v2"]stringByAppendingPathComponent:@"candidate-key-binding.enc"]fileSystemRepresentation],F_OK)==0)){errno=EIO;return -1;}return r;}
static int ESync(NSString *kind,int fd){if(getenv("ENROLLMENT_FSYNC_ERROR")){errno=EIO;return -1;}return fsync(fd);}
static int ECleanupSync(NSString *phase,int fd){NSString *shortName=[phase hasSuffix:@"root"]?@"root":@"engine";if([NSProcessInfo.processInfo.environment[@"CLEANUP_SYNC_ERROR"]isEqual:shortName]){errno=EIO;return -1;}int result=fsync(fd);if([NSProcessInfo.processInfo.environment[@"CLEANUP_SYNC_UNKNOWN"]isEqual:shortName]){errno=EIO;return -1;}return result;}
static ssize_t AWrite(int fd,const void *bytes,size_t count){NSString *kind=NSProcessInfo.processInfo.environment[@"ATTACH_WRITE_FAULT"];if([kind isEqual:@"short"])return write(fd,bytes,MIN(count,(size_t)7));if([kind isEqual:@"disk-full"]){static BOOL first=YES;if(first){first=NO;return write(fd,bytes,MIN(count,(size_t)17));}errno=ENOSPC;return -1;}return write(fd,bytes,count);}
#define FOUNDATION_SESSION_ATTACH_V3_TEST_WRITE AWrite
static int ASync(NSString *phase,int fd){if([NSProcessInfo.processInfo.environment[@"ATTACH_SYNC_ERROR"]isEqual:phase]){errno=EIO;return -1;}int result=fsync(fd);if([NSProcessInfo.processInfo.environment[@"ATTACH_SYNC_UNKNOWN"]isEqual:phase]){errno=EIO;return -1;}return result;}
static int ARename(NSString *from,NSString *to){int result=rename(from.fileSystemRepresentation,to.fileSystemRepresentation);if(getenv("ATTACH_RENAME_UNKNOWN")){errno=EIO;return -1;}return result;}
#define FOUNDATION_SESSION_ATTACH_V3_TEST_FSYNC ASync
#define FOUNDATION_SESSION_ATTACH_V3_TEST_RENAME ARename
#define FOUNDATION_SESSION_ATTACH_V3_TEST_CUT ECut
#define FOUNDATION_CANDIDATE_ENROLLMENT_CLEANUP_TEST_FSYNC ECleanupSync
#define FOUNDATION_CANDIDATE_ENROLLMENT_TEST_CUT ECut
#define FOUNDATION_SESSION_PERSISTENCE_V3_TEST_CUT ECut
#define FOUNDATION_CANDIDATE_ENROLLMENT_TEST_WRITE EWrite
#define FOUNDATION_CANDIDATE_ENROLLMENT_TEST_FSYNC ESync
#define FOUNDATION_CANDIDATE_ENROLLMENT_TEST_RENAME ERename
#define FOUNDATION_CANDIDATE_ENROLLMENT_TEST_DIRECTORY_FSYNC EDirectorySync

// Host-only SecItem provider model. Session Keychain calls retain the original
// FS model; candidate attributes/data are independently persisted here.
static NSString *KDB(){return [TestBase()stringByAppendingPathComponent:@"candidate-os-model.json"];}
static NSMutableArray *KRows(){NSData *raw=FMCRead(KDB(),FMCJournalLimit);return raw?FMCParse(raw,FMCJournalLimit):[NSMutableArray new];}
static BOOL KMatch(NSDictionary *r,NSDictionary *q){for(id k in @[(__bridge id)kSecClass,(__bridge id)kSecAttrAccessGroup,(__bridge id)kSecAttrService,(__bridge id)kSecAttrAccount,(__bridge id)kSecAttrSynchronizable])if(q[k]&&![q[k]isEqual:r[k]])return NO;return YES;}
static BOOL KIs(NSDictionary *q){return [q[(__bridge id)kSecAttrService]containsString:@".candidate."];}
static void KWrite(NSArray *rows,NSString *phase){FMCAtomic(KDB(),FMCJSON(rows,FMCJournalLimit),FMCJournalLimit,nil);if([NSProcessInfo.processInfo.environment[@"CANDIDATE_OS_CUT"]isEqual:phase])kill(getpid(),SIGKILL);}
static OSStatus KCopy(CFDictionaryRef query,CFTypeRef *out){NSDictionary *q=(__bridge NSDictionary *)query;if(!KIs(q))return TestCopy(query,out);if(getenv("GATE_SECITEM_ERROR"))return (OSStatus)atoi(getenv("GATE_SECITEM_ERROR"));NSMutableArray *found=[NSMutableArray new];BOOL discovery=q[(__bridge id)kSecAttrAccount]==nil;for(NSDictionary *r in KRows())if(KMatch(r,q)){NSMutableDictionary *a=[r mutableCopy];[a removeObjectForKey:@"modelData"];if([q[(__bridge id)kSecReturnData]boolValue])a[(__bridge id)kSecValueData]=[[NSData alloc]initWithBase64EncodedString:r[@"modelData"]options:0];[found addObject:a];if(found.count>=(discovery?2:1))break;}if(found.count==0)return errSecItemNotFound;if(out)*out=CFBridgingRetain(discovery?found:(id)found[0]);return errSecSuccess;}
static NSString *KPhase(NSDictionary *q,NSData *raw){if([q[(__bridge id)kSecAttrService]containsString:@".hmac."])return @"key";NSDictionary *l=FMCParse(raw,4096);return l[@"final"]!=NSNull.null?@"final":l[@"bound"]!=NSNull.null?@"bound":@"intent";}
static OSStatus KAdd(CFDictionaryRef query,CFTypeRef *out){NSDictionary *q=(__bridge NSDictionary *)query;if(!KIs(q))return TestAdd(query,out);NSMutableArray *rows=KRows();for(NSDictionary *r in rows)if(KMatch(r,q))return errSecDuplicateItem;NSMutableDictionary *r=[q mutableCopy];NSData *raw=q[(__bridge id)kSecValueData];r[@"modelData"]=[raw base64EncodedStringWithOptions:0];[r removeObjectForKey:(__bridge id)kSecValueData];[rows addObject:r];KWrite(rows,KPhase(q,raw));return errSecSuccess;}
static OSStatus KUpdate(CFDictionaryRef query,CFDictionaryRef attrs){NSDictionary *q=(__bridge NSDictionary *)query,*a=(__bridge NSDictionary *)attrs;if(!KIs(q))return TestUpdate(query,attrs);NSMutableArray *rows=KRows();for(NSMutableDictionary *r in rows)if(KMatch(r,q)){NSData *raw=a[(__bridge id)kSecValueData];r[@"modelData"]=[raw base64EncodedStringWithOptions:0];KWrite(rows,KPhase(q,raw));if(getenv("CANDIDATE_FINAL_UNKNOWN")&&[KPhase(q,raw)isEqual:@"final"])return errSecNotAvailable;return errSecSuccess;}return errSecItemNotFound;}
#undef SecItemCopyMatching
#undef SecItemAdd
#undef SecItemUpdate
#define SecItemCopyMatching KCopy
#define SecItemAdd KAdd
#define SecItemUpdate KUpdate

`+s.slice(s.indexOf('static const NSUInteger FSLimit'),s.indexOf('static void FSBump('))+i.slice(i.indexOf('static const NSUInteger FIEncoded'),i.indexOf('@interface FIEntry'))+String.raw`
#import "FoundationSessionCandidateEnrollmentPublicationV1.h"
`+bootFunctions+bootLedger+sessionMethods+functions+s3functions+String.raw`
static NSString *Expected(NSString *kind){return [TestBase()stringByAppendingPathComponent:[NSString stringWithFormat:@"expected-%@.enc",kind]];}
static NSData *ExpectedBytes(NSString *kind,NSUInteger cap){return FNCRead(Expected(kind),cap);}
static NSDictionary *ExpectedP(FSCE1Sidecars &files){return files.intent(ExpectedBytes(@"p",FSCE1IntentLimit));}
static id ERetained(NSString *root,NSData *key,NSString *action){
 FSCE1Sidecars files(root,key);FSP3Store store(root,key);NSData *raw=ExpectedBytes(@"c",FNCOuterLimit);FNCConfig c=store.configForExactPreparedOuter(raw);NSDictionary *plan=FNCDecode(c,raw),*inner=FNCInner(c,plan);
 if([action isEqual:@"retained-activate-fixture"]){FNCDirectory(c,YES);FMCRequire(rename([root stringByAppendingPathComponent:@"candidate-key-composite.enc"].fileSystemRepresentation,FNCPath(c,@"outer.prepare").fileSystemRepresentation)==0);FMCSync(root);FMCSync(FNCRoot(c));return @{};}
 if([action isEqual:@"retained-commit"]){FMCPreparedCommitResult result=FSCR1FinishCompositeRetaining(c,files,raw);return @{@"result":result==FMCPreparedCommitResult::COMMITTED?@"COMMITTED":@"RECOVERED",@"retained":@(FMCRead(FMCJournalPath(c.session),FMCJournalLimit)!=nil),@"outer":@(FNCRead(FNCPath(c,@"outer.prepare"),FNCOuterLimit)!=nil),@"exactCandidate":@([c.session.readActive()isEqual:FNCBase64(plan[@"sessionCandidateCipher"],FSLimit)]),@"exactTx":@([FSCommitFloor(FSHash(key))[@"transactionId"]isEqual:inner[@"transactionId"]])};}
 if([action isEqual:@"retained-verify"]){FSCR1VerifyCompositeRetained(c,raw);return @{};}
 if([action isEqual:@"retained-remove-inner"]){FMCRemove(FMCJournalPath(c.session));return @{};}
 if([action isEqual:@"retained-foreign-inner"]){NSMutableDictionary *foreign=FSP3Clone(inner);foreign[@"transactionId"]=NSUUID.UUID.UUIDString.lowercaseString;NSData *envelope=FNCInnerEnvelope(c,foreign);FMCAtomic(FMCJournalPath(c.session),envelope,FMCJournalLimit,nil);return @{};}
 if([action isEqual:@"retained-wrong-plan"]){NSMutableDictionary *foreign=FSP3Clone(inner);foreign[@"transactionId"]=NSUUID.UUID.UUIDString.lowercaseString;__block int callbacks=0;BOOL rejected=NO;@try{FSCR1CommitPreparedRetaining(c.session,foreign,^(NSDictionary *){callbacks++;});}@catch(NSException *e){rejected=YES;}FMCRequire(rejected&&callbacks==0);return @{@"foreignRejectedBeforeAuthority":@YES};}
 if([action isEqual:@"retained-prefix-third"]){NSDictionary *row=inner[@"floors"][0];c.session.writeFloor(row[@"name"],@{@"version":@([row[@"after"][@"version"]unsignedLongLongValue]+1),@"digest":row[@"after"][@"digest"]},inner[@"transactionId"],FNCBase64(inner[@"candidateCipher"],FSLimit));return @{};}
 if([action isEqual:@"retained-wrong-outer"]){NSMutableData *bad=[raw mutableCopy];((uint8_t*)bad.mutableBytes)[bad.length-3]^=1;FMCAtomic(FNCPath(c,@"outer.prepare"),bad,FNCOuterLimit,nil);return @{};}
 FMCRequire(NO);return @{};
}
static id EEnrollment(NSString *root,NSData *key,NSString *action){
 FSCK1BuildContext context;context.appId=NSBundle.mainBundle.bundleIdentifier;context.installation=FSHash(key);context.accessGroup=[@"LOCALTEST." stringByAppendingString:context.appId];context.appIdentifierPrefix=@"LOCALTEST";context.signingPolicyHash=[@"1" stringByPaddingToLength:64 withString:@"1" startingAtIndex:0];context.configurationEnabled=YES;
 FSCEP1Publication enrollment(root,key,context);FSCE1Sidecars files(root,key);
 if([action isEqual:@"enroll-prepare"]){NSDictionary *source=FSDecodeCipher(FSKeychainRead(FSHash(key)),key,FSHash(key));enrollment.prepareFirst(FSP3PartialMigrationTarget(source,@"chain-partial-native"));return @{};}
 if([action isEqual:@"enroll-resume"]){FSCK1Provider p(context);id l=p.discoverApp()[@"latch"];NSDictionary *t=nil;if(l==NSNull.null){NSDictionary *source=FSDecodeCipher(FSKeychainRead(FSHash(key)),key,FSHash(key));t=FSP3PartialMigrationTarget(source,@"chain-partial-native");}enrollment.resume(t);return @{};}
 if([action isEqual:@"enroll-bind"]){enrollment.bindFirst();return @{};}
 if([action isEqual:@"enroll-publish"]){enrollment.publishOrResume();return @{};}
 if([action isEqual:@"enroll-repeat-r"]){files.writeBindingExact(files.bindingBytes());return @{};}
 if([action isEqual:@"enroll-repeat-p"]){files.writeIntentExact(files.intentBytes());return @{};}
 if([action isEqual:@"enroll-stage"]){FSCK1Provider p(context);NSDictionary *l=p.discoverApp()[@"latch"];return @{@"stage":l==NSNull.null?@"absent":l[@"final"]!=NSNull.null?@"FINAL":l[@"bound"]!=NSNull.null?@"BOUND":@"INTENT"};}
 if([action isEqual:@"enroll-delete-key"]){NSMutableArray *rows=KRows();for(NSInteger i=(NSInteger)rows.count-1;i>=0;i--)if([rows[(NSUInteger)i][(__bridge id)kSecAttrService]containsString:@".hmac."])[rows removeObjectAtIndex:(NSUInteger)i];KWrite(rows,@"removed-key");return @{};}
 if([action isEqual:@"enroll-ordinary-load"]){FSP3Store store(root,key);store.persistedPayload();return @{};}
 if([action isEqual:@"enroll-successor"]){FSP3Store store(root,key);FMCConfig c=store.configForEnrollmentStableSuccessor();NSData *before=c.readActive();c.validateStable(before);NSError *error=nil;NSData *plain=[FSSessionCrypto open:before key:key aad:FSAAD(FSHash(key))error:&error];NSMutableDictionary *p=FSP3Clone(FSC3Decode(plain,context.appId,context.installation));p[@"debugHead"][@"revision"]=@([p[@"debugHead"][@"revision"]unsignedLongLongValue]+1);p[@"lifecycle"][@"migration"][@"targetDigests"][@"debug"]=FSP3HeadDigest(p[@"debugHead"]);NSData *candidate=[FSSessionCrypto seal:FSC3Encode(p,context.appId,context.installation)key:key aad:FSAAD(FSHash(key))error:&error];NSDictionary *floor=FSCommitFloor(context.installation);FMCCommit(c,candidate,@[@{@"version":@([floor[@"version"]unsignedLongLongValue]+1),@"digest":FSHash(candidate)},@{@"version":p[@"fence"][@"revision"],@"digest":FSHash(candidate)}]);return @{};}
 FMCRequire(NO);return @{};
}
static id EOperation(NSString *action){return FSLocked(^id(NSString *root){NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]);FSCE1Sidecars files(root,key);NSString *installation=FSHash(key),*app=NSBundle.mainBundle.bundleIdentifier;if([action hasPrefix:@"retained-"])return ERetained(root,key,action);if([action hasPrefix:@"enroll-"])return EEnrollment(root,key,action);
 if([action isEqual:@"prepare"]){FSP3Store store(root,key);NSDictionary *source=store.persistedPayload();NSData *active=FSKeychainRead(installation);NSDictionary *floor=FSCommitFloor(installation);NSData *anchor=FSRead([root stringByAppendingPathComponent:@"anchor.json"]);NSData *raw=store.prepareControlledMigrationExact(FSP3PartialMigrationTarget(source,@"candidate-enrollment-partial"));FMCRequire([FSKeychainRead(installation)isEqual:active]&&FMCSame(FSCommitFloor(installation),floor)&&[FSRead([root stringByAppendingPathComponent:@"anchor.json"])isEqual:anchor]);FNCConfig c{};c.session=FSCommitConfig(root,key,installation,NO);NSDictionary *plan=FNCDecode(c,raw);NSDictionary *p=@{@"formatVersion":@1,@"purpose":FSCE1IntentPurpose,@"algorithm":@"HMAC-SHA256",@"candidateCanonicalVersion":@1,@"appId":app,@"installation":installation,@"keyId":NSUUID.UUID.UUIDString.lowercaseString,@"enrollmentTransactionId":NSUUID.UUID.UUIDString.lowercaseString,@"challenge":FSHash(FSRandom(32)),@"source":@{@"sessionSchema":@2,@"sessionCipherHash":FSHash(active),@"fullFloors":plan[@"source"][@"sourceFloors"]},@"compositePrepareCipherHash":FSHash(raw),@"sessionTransactionId":plan[@"sessionTransactionId"],@"sessionCandidateCipherHash":plan[@"sessionCandidateHash"]};NSData *pRaw=files.sealIntent(p);NSMutableDictionary *r=[NSMutableDictionary new];for(NSString *k in @[@"formatVersion",@"algorithm",@"candidateCanonicalVersion",@"appId",@"installation",@"keyId",@"enrollmentTransactionId",@"challenge",@"compositePrepareCipherHash",@"sessionTransactionId",@"sessionCandidateCipherHash"])r[k]=p[k];r[@"purpose"]=FSCE1BindingPurpose;r[@"planCipherHash"]=FSHash(pRaw);r[@"sourceSessionCipherHash"]=p[@"source"][@"sessionCipherHash"];NSMutableData *publicSyntheticKey=[NSMutableData dataWithLength:32];for(NSUInteger n=0;n<32;n++)((uint8_t *)publicSyntheticKey.mutableBytes)[n]=(uint8_t)n;NSData *tag=FCKP1Possession(r,publicSyntheticKey);
 NSMutableString *tagHex=[NSMutableString new];for(NSUInteger n=0;n<tag.length;n++)[tagHex appendFormat:@"%02x",((const uint8_t *)tag.bytes)[n]];r[@"possessionTag"]=tagHex;NSData *rRaw=files.sealBinding(r);FMCAtomic(Expected(@"c"),raw,FNCOuterLimit,nil);FMCAtomic(Expected(@"p"),pRaw,FSCE1IntentLimit,nil);FMCAtomic(Expected(@"r"),rRaw,FSCE1BindingLimit,nil);return @{@"cBytes":@(raw.length),@"pBytes":@(pRaw.length),@"rBytes":@(rRaw.length),@"sourceUnchanged":@YES,@"originalTxPreserved":@((p[@"source"][@"fullFloors"][@"sessionProtected"]==NSNull.null&&floor==nil)||(floor&&[p[@"source"][@"fullFloors"][@"sessionProtected"][@"transactionId"]isEqual:floor[@"transactionId"]])),@"peak":@(files.requiredPeak(raw))};}
 if([action isEqual:@"stage"]){files.stageComposite(ExpectedBytes(@"c",FNCOuterLimit));return @{};}
 if([action isEqual:@"p"]){files.writeIntentExact(ExpectedBytes(@"p",FSCE1IntentLimit));return @{};}
 if([action isEqual:@"r"]){files.writeBindingExact(ExpectedBytes(@"r",FSCE1BindingLimit));return @{};}
 if([action hasPrefix:@"recover-"]){NSString *kind=[action substringFromIndex:8];files.recoverExactTemp(kind,ExpectedBytes(kind,FNCOuterLimit));return @{};}
 if([action isEqual:@"view"]){NSData *c=files.stagedComposite(),*p=files.intentBytes(),*r=files.bindingBytes();return @{@"c":@(c!=nil),@"p":@(p!=nil),@"r":@(r!=nil),@"peak":@(files.requiredPeak(ExpectedBytes(@"c",FNCOuterLimit))),@"pExact":@(p&&[p isEqual:ExpectedBytes(@"p",FSCE1IntentLimit)]),@"rExact":@(r&&[r isEqual:ExpectedBytes(@"r",FSCE1BindingLimit)])};}
 if([action isEqual:@"same-state-reseal"]){NSMutableDictionary *state=FSLoad(root,&key);FSSave(root,key,state,YES);return @{};}
 if([action isEqual:@"reencode-p"]){NSData *next=files.sealIntent(ExpectedP(files));FMCRequire(![next isEqual:ExpectedBytes(@"p",FSCE1IntentLimit)]);files.writeIntentExact(next);return @{};}
 if([action isEqual:@"wrong-r-plan"]){NSMutableDictionary *r=FSP3Clone(files.binding(ExpectedBytes(@"r",FSCE1BindingLimit)));r[@"planCipherHash"]=[@"0" stringByPaddingToLength:64 withString:@"0" startingAtIndex:0];files.writeBindingExact(files.sealBinding(r));return @{};}
 if([action isEqual:@"decimal"]||[action isEqual:@"boolean"]||[action isEqual:@"extra"]||[action isEqual:@"source-tag"]||[action isEqual:@"new-upper-uuid"]){NSMutableDictionary *p=FSP3Clone(ExpectedP(files));if([action isEqual:@"decimal"])p[@"formatVersion"]=[NSDecimalNumber decimalNumberWithString:@"1.00000000000000001"];if([action isEqual:@"boolean"])p[@"formatVersion"]=@YES;if([action isEqual:@"extra"])p[@"extra"]=@1;if([action isEqual:@"source-tag"])p[@"source"][@"fullFloors"][@"sessionFileAnchor"][@"tag"]=[[NSMutableData dataWithLength:32]base64EncodedStringWithOptions:0];if([action isEqual:@"new-upper-uuid"])p[@"keyId"]=@"ABCDEF01-ABCD-ABCD-ABCD-ABCDEF012345";files.sealIntent(p);return @{};}
 if([action isEqual:@"cross-purpose"]){files.binding(ExpectedBytes(@"p",FSCE1IntentLimit));return @{};}
 if([action isEqual:@"tampered-envelope"]){NSMutableDictionary *e=FSP3Clone(FSCE1Parse(ExpectedBytes(@"p",FSCE1IntentLimit),FSCE1IntentLimit));NSMutableData *cipher=[FNCBase64(e[@"cipher"],FSCE1IntentLimit)mutableCopy];((uint8_t *)cipher.mutableBytes)[0]^=1;e[@"cipher"]=[cipher base64EncodedStringWithOptions:0];files.intent(FSCE1Canonical(e,FSCE1IntentLimit));return @{};}
 if([action isEqual:@"wrong-envelope-tx"]){NSMutableDictionary *e=FSP3Clone(FSCE1Parse(ExpectedBytes(@"p",FSCE1IntentLimit),FSCE1IntentLimit));e[@"enrollmentTransactionId"]=NSUUID.UUID.UUIDString.lowercaseString;files.intent(FSCE1Canonical(e,FSCE1IntentLimit));return @{};}
 if([action isEqual:@"encrypted-duplicate-p"]||[action isEqual:@"encrypted-escaped-p"]||[action isEqual:@"encrypted-rounded-p"]||[action isEqual:@"encrypted-duplicate-r"]){BOOL r=[action hasSuffix:@"-r"];NSString *purpose=r?FSCE1BindingPurpose:FSCE1IntentPurpose;NSDictionary *body=r?files.binding(ExpectedBytes(@"r",FSCE1BindingLimit)):ExpectedP(files);NSString *plain=[[NSString alloc]initWithData:FSCE1Canonical(body,FSCE1IntentLimit)encoding:NSUTF8StringEncoding];NSString *replacement=[action isEqual:@"encrypted-rounded-p"]?@"\"formatVersion\":1.0000000000000001":[action isEqual:@"encrypted-escaped-p"]?@"\"formatVersion\":1,\"\\u0066ormatVersion\":1":@"\"formatVersion\":1,\"formatVersion\":1";plain=[plain stringByReplacingOccurrencesOfString:@"\"formatVersion\":1" withString:replacement];NSError *error=nil;NSData *cipher=[FSSessionCrypto seal:[plain dataUsingEncoding:NSUTF8StringEncoding]key:key aad:FSCE1AAD(purpose,app,installation,body[@"enrollmentTransactionId"])error:&error];NSData *raw=FSCE1Canonical(@{@"formatVersion":@1,@"enrollmentTransactionId":body[@"enrollmentTransactionId"],@"cipher":[cipher base64EncodedStringWithOptions:0]},FSCE1IntentLimit);if(r)files.binding(raw);else files.intent(raw);return @{};}
 if([action isEqual:@"cross-app"]||[action isEqual:@"cross-install"]){NSDictionary *e=FSCE1Parse(ExpectedBytes(@"p",FSCE1IntentLimit),FSCE1IntentLimit);NSString *a=[action isEqual:@"cross-app"]?@"org.foundation.Other":app,*i=[action isEqual:@"cross-install"]?[@"0" stringByPaddingToLength:64 withString:@"0" startingAtIndex:0]:installation;NSError *error=nil;NSData *plain=[FSSessionCrypto open:FNCBase64(e[@"cipher"],FSCE1IntentLimit)key:key aad:FSCE1AAD(FSCE1IntentPurpose,a,i,e[@"enrollmentTransactionId"])error:&error];FMCRequire(plain&&error==nil);return @{};}
 if([action isEqual:@"raw-r-input"]){files.binding(FNCRead([TestBase()stringByAppendingPathComponent:@"bad-raw.enc"],FNCOuterLimit));return @{};}
 if([action isEqual:@"prepare-bad-with-wal"]){FSP3Store store(root,key);NSDictionary *source=store.persistedPayload();NSData *active=FSKeychainRead(installation);FMCConfig c=FSCommitConfig(root,key,installation,NO);NSDictionary *floor=FSCommitFloor(installation);NSError *error=nil;NSData *candidate=[FSSessionCrypto seal:FSJSON(source)key:key aad:FSAAD(installation)error:&error];FMCRequire(candidate&&error==nil);NSDictionary *j=@{@"formatVersion":@1,@"transactionId":NSUUID.UUID.UUIDString,@"domain":@"session",@"appId":app,@"installation":installation,@"beforeCipherHash":FSHash(active),@"candidateHash":FSHash(candidate),@"candidateCipher":[candidate base64EncodedStringWithOptions:0],@"floors":@[@{@"name":@"session-protected",@"before":FMCBinding(floor),@"after":@{@"version":@([floor[@"version"]unsignedLongLongValue]+1),@"digest":FSHash(candidate)}},@{@"name":@"session-file-anchor",@"before":@{@"version":source[@"fence"][@"revision"],@"digest":FSHash(active)},@"after":@{@"version":source[@"fence"][@"revision"],@"digest":FSHash(candidate)}}]};NSData *sealed=c.seal(FMCJSON(j,FMCJournalLimit),FMCAAD(c,j[@"transactionId"]));NSData *wal=FMCJSON(@{@"formatVersion":@1,@"transactionId":j[@"transactionId"],@"cipher":[sealed base64EncodedStringWithOptions:0]},FMCJournalLimit);FMCDecodePreparedShape(c,wal);FMCAtomic(FMCJournalPath(c),wal,FMCJournalLimit,nil);NSMutableDictionary *bad=FSP3Clone(FSP3PartialMigrationTarget(source,@"candidate-enrollment-partial"));bad[@"privateUnknown"]=@1;BOOL rejected=NO;@try{store.prepareControlledMigrationExact(bad);}@catch(NSException *e){rejected=YES;}FMCRequire(rejected&&[FSKeychainRead(installation)isEqual:active]&&FMCSame(FSCommitFloor(installation),floor)&&[FMCRead(FMCJournalPath(c),FMCJournalLimit)isEqual:wal]);FMCRecover(c);FMCRequire([FSKeychainRead(installation)isEqual:candidate]);return @{@"rejectedBeforeRecovery":@YES,@"explicitRecoveryOnly":@YES};}
 if([action isEqual:@"raw-input"]){files.intent(FNCRead([TestBase()stringByAppendingPathComponent:@"bad-raw.enc"],FNCOuterLimit));return @{};}
 if([action isEqual:@"legacy-protected-null"]){FMCRemove(TestSecure(FSCommitQuery(installation)));FMCRemove([root stringByAppendingPathComponent:@"commit-v3.marker"]);return @{};}
 FMCRequire(NO);return @{};
 });}
#import "FoundationSessionAttachV3.h"
static NSDictionary *ARejects(void (^work)(void)){BOOL rejected=NO;@try{work();}@catch(NSException *e){rejected=YES;}return @{@"rejected":@(rejected)};}
// These unrelated Release/Debug ports are intentionally unavailable in this
// persistence-only harness. No successful resource, transport or JS grant is modeled.
void FSR3Require(BOOL ok, NSString *code) {
  @throw [NSException exceptionWithName:@"UnexercisedReleasePort"
                                 reason:@"E_UNEXERCISED_PORT"
                               userInfo:nil];
}
FoundationInstalledModulePolicyV3 *FoundationSessionReleaseRequiredPolicyV3(void) {
  @throw [NSException exceptionWithName:@"UnexercisedReleasePort"
                                 reason:@"E_UNEXERCISED_PORT"
                               userInfo:nil];
}
@implementation FoundationReleaseCurrentV3
+ (instancetype)parse:(NSDictionary *)input {
  @throw [NSException exceptionWithName:@"UnexercisedReleasePort"
                                 reason:@"E_UNEXERCISED_PORT"
                               userInfo:nil];
}
@end
@implementation FoundationReleaseRuntimeV3
- (instancetype)init {
  @throw [NSException exceptionWithName:@"UnexercisedReleasePort"
                                 reason:@"E_UNEXERCISED_PORT"
                               userInfo:nil];
}
- (instancetype)initWithCaller:(id)caller checkCaller:(void (^)(FoundationResourceFenceV3 *))check {
  @throw [NSException exceptionWithName:@"UnexercisedReleasePort"
                                 reason:@"E_UNEXERCISED_PORT"
                               userInfo:nil];
}
@end
@implementation FoundationNetworkReleaseDownloadV3
- (instancetype)init {
  @throw [NSException exceptionWithName:@"UnexercisedReleasePort"
                                 reason:@"E_UNEXERCISED_PORT"
                               userInfo:nil];
}
@end
@implementation FoundationSessionDebugDomainV3
- (instancetype)init {
  @throw [NSException exceptionWithName:@"UnexercisedDebugPort"
                                 reason:@"E_UNEXERCISED_PORT"
                               userInfo:nil];
}
@end
static id GOperation(NSString *action) {
  if ([action isEqual:@"gate-business-guest-zero"]) {
    return FSLocked(^id(NSString *root) {
      NSData *key = nil;
      NSMutableDictionary *v = FSLoad(root, &key);
      v[@"fence"][@"generation"] = @0;
      v[@"phase"] = @"anonymous";
      v[@"accountId"] = NSNull.null;
      v[@"expiresAt"] = NSNull.null;
      v[@"credentials"] = NSNull.null;
      v[@"pending"] = NSNull.null;
      v[@"refresh"] = NSNull.null;
      v[@"debugRegistry"] =
          @{@"schemaVersion" : @2,
            @"records" : @[],
            @"handoffEscrow" : NSNull.null};
      v[@"networkRetirements"] = @[];
      FSSave(root, key, v, YES);
      return @{};
    });
  }
  if ([action hasPrefix:@"gate-business-wal-"]) {
    return FSLocked(^id(NSString *root) {
      NSData *key = FSRead([root stringByAppendingPathComponent:@"installation.secret"]);
      FSCK1BuildContext ctx = FCG1Build();
      ctx.installation = FSHash(key);
      FSAV3Store owner(root, key, ctx, YES);
      FSAV3Files files(root, key, YES);
      if ([action hasSuffix:@"plan"]) {
        NSDictionary *body = FSAV3Open(files.read(), root, key, YES);
        return @{
          @"kind" : body[@"request"][@"kind"],
          @"targetHash" : body[@"inner"][@"candidateHash"],
          @"targetTx" : body[@"inner"][@"transactionId"]
        };
      }
      if ([action hasSuffix:@"legacy"] || [action hasSuffix:@"atomic"]) {
        BOOL legacy = [action hasSuffix:@"legacy"];
        owner.commitBusiness(^NSDictionary *(NSDictionary *before) {
          return @{
            @"kind" : legacy ? @"native-embedded-domain-command"
                             : @"native-embedded-domain-enrollment",
            @"domain" : @"debug",
            @"command" : @{@"kind" : @"enroll", @"coverageId" : @"native-wal-coverage"},
            @"admittedAt" : @1234,
            @"context" : @{
              @"kind" : @"enrollment",
              @"identity" : FSLV3StateIdentity(FSBV3Public(before), ctx.appId),
              @"fence" : before[@"fence"],
              @"ticket" : NSNull.null
            }
          };
        });
      } else {
        FMCRequire([action hasSuffix:@"recover"]);
        owner.recover();
      }
      NSDictionary *v = FSAV3Payload(FSKeychainRead(ctx.installation), key);
      return @{
        @"activeHash" : FSHash(FSKeychainRead(ctx.installation)),
        @"protectedTx" : FSCommitFloor(ctx.installation)[@"transactionId"],
        @"enrollmentCount" : @([v[@"lifecycle"][@"enrollment"] count]),
        @"headCoveragePresent" : @(v[@"debugHead"][@"environments"][@"development"] != nil),
        @"closed" : v[@"lifecycle"][@"producerClosedThrough"],
        @"walPresent" : @(files.read() != nil)
      };
    });
  }
 if([action hasPrefix:@"gate-seed-v3-"]){return FSLocked(^id(NSString *root){NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]);FSCK1BuildContext ctx=FCG1Build();ctx.installation=FSHash(key);FSCE1Sidecars side(root,key);NSDictionary *maps=side.formalBindingMappings(),*t=FSCE1PossessionTarget(maps[@"binding"]);NSData *h=FCG1Tag(maps[@"binding"][@"possessionTag"]);FSCK1Provider provider(ctx);NSDictionary *l=provider.discoverApp()[@"latch"];return provider.withFinalSessionSuccessor(l,t,h,^(NSDictionary *v,NSDictionary *,NSData *){FCG1StableFinal(root,key,v,maps);},^id{FSP3Store store(root,key);FMCConfig c=store.configForEnrollmentStableSuccessor();NSMutableDictionary *p=FSP3Clone(FSAV3Payload(c.readActive(),key));if([action hasSuffix:@"refresh"])p[@"refresh"]=@{@"ticket":@"old-refresh",@"deadline":@123456,@"bootId":@"former-boot",@"realmId":@"former-realm"};else if([action hasSuffix:@"nine"]){}else{BOOL acked=[action hasSuffix:@"acked"];NSDictionary *previous=FSP3Clone(FSPublic(p));p[@"fence"][@"generation"]=@([p[@"fence"][@"generation"]unsignedLongLongValue]+1);p[@"fence"][@"revision"]=@([p[@"fence"][@"revision"]unsignedLongLongValue]+1);p[@"phase"]=@"transitioning";p[@"accountId"]=NSNull.null;p[@"expiresAt"]=NSNull.null;p[@"credentials"]=NSNull.null;p[@"pending"]=@{@"ticket":@"old-transition",@"intent":@"switch",@"cleanupPrevious":previous,@"acked":@(acked),@"bootId":@"former-boot",@"realmId":@"former-realm"};p[@"lifecycle"][@"producerClosedThrough"]=previous[@"fence"][@"generation"];if(acked){NSDictionary *identity=@{@"appId":ctx.appId,@"installation":ctx.installation,@"environment":p[@"fence"][@"environment"],@"accountId":@"orphan-candidate",@"generation":p[@"fence"][@"generation"]};p[@"lifecycle"][@"candidates"]=@[@{@"ticket":@"old-transition",@"identity":identity}];p[@"lifecycle"][@"candidateAuthorization"]=@{@"ticket":@"old-transition",@"identity":identity,@"credentialCommitment":[@"1" stringByPaddingToLength:64 withString:@"1" startingAtIndex:0],@"admitted":@{}};}}
 NSUInteger count=[action hasSuffix:@"nine"]?9-[p[@"fence"][@"revision"]unsignedLongLongValue]:1;for(NSUInteger i=0;i<count;i++){if([action hasSuffix:@"nine"])p[@"fence"][@"revision"]=@([p[@"fence"][@"revision"]unsignedLongLongValue]+1);NSError *e=nil;NSData *candidate=[FSSessionCrypto seal:FSC3Encode(p,ctx.appId,ctx.installation)key:key aad:FSAAD(ctx.installation)error:&e];NSDictionary *floor=FSCommitFloor(ctx.installation);FMCCommit(c,candidate,@[@{@"version":@([floor[@"version"]unsignedLongLongValue]+1),@"digest":FSHash(candidate)},@{@"version":p[@"fence"][@"revision"],@"digest":FSHash(candidate)}]);}return @{};},^(NSDictionary *v,NSDictionary *,NSData *){FCG1StableFinal(root,key,v,maps);});});}
 if([action hasPrefix:@"gate-ordinary-"]){return FSLocked(^id(NSString *root){NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]);FSCK1BuildContext context=FCG1Build();context.installation=FSHash(key);FSAV3Store next(root,key,context);
  if([action isEqual:@"gate-ordinary-private-summary"]){NSDictionary *p=FSAV3Payload(FSKeychainRead(FSHash(key)),key);NSMutableDictionary *result=[NSMutableDictionary new];for(NSString *k in @[@"pending",@"credentials",@"receipts",@"order",@"lifecycle",@"debugHead",@"networkHead"])result[k]=FSHash(FSC3JSON(@{@"value":p[k]}));result[@"hasRefresh"]=@(p[@"refresh"]!=NSNull.null);result[@"fence"]=p[@"fence"];if(p[@"pending"]!=NSNull.null){NSMutableDictionary *life=FSP3Clone(p[@"lifecycle"]);life[@"migration"]=NSNull.null;BOOL denied=NO;@try{FSLV3Authority(FSPublic(p),p[@"pending"],life,context.appId,context.installation,@{@"lifecycleBytes":@65536});}@catch(NSException *){denied=YES;}result[@"positiveOldOwnerDenied"]=@(denied);}return result;}
  if([action isEqual:@"gate-ordinary-peak"]){NSData *raw=next.buildNoWrite(@"native-next-boot",@"native-next-realm");FSAV3Files f(root,key);FMCAtomic([TestBase()stringByAppendingPathComponent:@"native-attach-budget-plan.enc"],raw,FSAV3Limit,nil);return @{@"peak":@(f.requiredPeak(raw))};}
  if([action isEqual:@"gate-ordinary-peak-fixture"]){FSAV3Files f(root,key);return @{@"peak":@(f.requiredPeak(FNCRead([TestBase()stringByAppendingPathComponent:@"native-attach-budget-plan.enc"],FSAV3Limit)))};}
  if([action isEqual:@"gate-ordinary-stage-fixture"]){NSData *raw=FNCRead([TestBase()stringByAppendingPathComponent:@"native-attach-budget-plan.enc"],FSAV3Limit);FSCE1Sidecars sidecars(root,key);NSDictionary *maps=sidecars.formalBindingMappings(),*t=FSCE1PossessionTarget(maps[@"binding"]);NSData *h=FCG1Tag(maps[@"binding"][@"possessionTag"]);FSCK1Provider p(context);NSDictionary *latch=p.discoverApp()[@"latch"];p.withFinalSessionSuccessor(latch,t,h,^(NSDictionary *v,NSDictionary *target,NSData *tag){FMCRequire([target isEqual:t]&&[tag isEqual:h]);FCG1StableFinal(root,key,v,maps);},^id{FSAV3Files f(root,key);FSAV3Position(FSAV3Open(raw,root,key),root,key);f.persistExact(raw);return @YES;},^(NSDictionary *v,NSDictionary *target,NSData *tag){FMCRequire([target isEqual:t]&&[tag isEqual:h]);FCG1StableFinal(root,key,v,maps);});}
  else if([action isEqual:@"gate-ordinary-prepare"])next.prepareExactForNativeAttempt(@"native-next-boot",@"native-next-realm");
  else if([action isEqual:@"gate-ordinary-recover"])next.recover();
  else if([action isEqual:@"gate-ordinary-inspect"])return @{@"pending":@(next.inspectReadOnly())};
  else if([action isEqual:@"gate-ordinary-foreign-inner"]){FSAV3Files files(root,key);NSMutableDictionary *body=FSP3Clone(FSAV3Open(files.read(),root,key));body[@"inner"][@"transactionId"]=NSUUID.UUID.UUIDString.lowercaseString;FSP3Store native(root,key);FMCConfig c=native.configForEnrollmentStableSuccessor();FMCAtomic(FMCJournalPath(c),FSAV3InnerEnvelope(c,body[@"inner"]),FMCJournalLimit,nil);}
  else FMCRequire(NO);
  NSDictionary *state=FSAV3Payload(FSKeychainRead(FSHash(key)),key);return @{@"public":FSPublic(state),@"protectedVersion":FSCommitFloor(FSHash(key))[@"version"],@"facts":FSAV3Facts(state,context.appId,context.installation)};
 });}

 if([action hasPrefix:@"gate-v3-"]){return FSLocked(^id(NSString *root){NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]);FSCE1Sidecars files(root,key);NSDictionary *maps=files.stableBindingMappings(),*r=maps[@"binding"];FSCK1BuildContext context=FCG1Build();context.installation=FSHash(key);FSCK1Provider provider(context);NSDictionary *latch=provider.discoverApp()[@"latch"],*target=FSCE1PossessionTarget(r);NSData *tag=FCG1Tag(r[@"possessionTag"]);__block int beforeProofs=0,afterProofs=0;
 id result=provider.withFinalSessionSuccessor(latch,target,tag,^(NSDictionary *v,NSDictionary *t,NSData *h){beforeProofs++;FMCRequire([t isEqual:target]&&[h isEqual:tag]);FCG1StableFinal(root,key,v,maps);},^id{
  NSDictionary *body=FSAV3Build(root,key,@"native-next-boot",@"native-next-realm");NSData *raw=FSAV3Seal(body,root,key);FMCRequire([FSAV3Open(raw,root,key)isEqual:body]);FSAV3Position(body,root,key);
  if([action isEqual:@"gate-v3-raw"]){NSString *kind=NSProcessInfo.processInfo.environment[@"ATTACH_RAW_KIND"],*plain=[[NSString alloc]initWithData:FSCE1Canonical(body,FSAV3Limit)encoding:NSUTF8StringEncoding];if([kind isEqual:@"duplicate"])plain=[plain stringByReplacingOccurrencesOfString:@"\"formatVersion\":1" withString:@"\"formatVersion\":1,\"formatVersion\":1"];else if([kind isEqual:@"escaped"])plain=[plain stringByReplacingOccurrencesOfString:@"\"formatVersion\":1" withString:@"\"formatVersion\":1,\"\\u0066ormatVersion\":1"];else if([kind isEqual:@"rounded"])plain=[plain stringByReplacingOccurrencesOfString:@"\"formatVersion\":1" withString:@"\"formatVersion\":1.0000000000000001"];else if([kind isEqual:@"unsafe"])plain=[plain stringByReplacingOccurrencesOfString:@"\"formatVersion\":1" withString:@"\"formatVersion\":9007199254740992"];else if([kind isEqual:@"whitespace"])plain=[plain stringByAppendingString:@" "];else if([kind isEqual:@"bom"])plain=[@"\ufeff" stringByAppendingString:plain];NSData *bytes=[plain dataUsingEncoding:NSUTF8StringEncoding];if([kind isEqual:@"utf8"]){uint8_t bad[]={0xc0,0xaf};bytes=[NSData dataWithBytes:bad length:sizeof(bad)];}NSError *e=nil;NSData *sealed=[FSSessionCrypto seal:bytes key:key aad:FSAV3AAD(context.appId,context.installation,body[@"transactionId"])error:&e];NSData *bad=FSCE1Canonical(@{@"formatVersion":@1,@"transactionId":body[@"transactionId"],@"cipher":[sealed base64EncodedStringWithOptions:0]},FSAV3Limit);return ARejects(^{FSAV3Open(bad,root,key);});}
  if([action isEqual:@"gate-v3-forged-facts"]){NSMutableDictionary *bad=FSP3Clone(body),*changed=FSP3Clone(FSAV3Payload(FNCBase64(body[@"inner"][@"candidateCipher"],FSLimit),key));changed[@"credentials"][@"accessToken"]=@"native-forged-claim";bad[@"immutableFactsDigest"]=FSAV3Facts(changed,context.appId,context.installation);NSError *e=nil;NSData *candidate=[FSSessionCrypto seal:FSC3Encode(changed,context.appId,context.installation)key:key aad:FSAAD(context.installation)error:&e];bad[@"inner"][@"candidateCipher"]=[candidate base64EncodedStringWithOptions:0];bad[@"inner"][@"candidateHash"]=FSHash(candidate);for(NSMutableDictionary *row in bad[@"inner"][@"floors"])row[@"after"][@"digest"]=FSHash(candidate);NSData *sealed=FSAV3Seal(bad,root,key);FMCRequire(FSAV3Open(sealed,root,key)!=nil);return ARejects(^{FSAV3Position(FSAV3Open(sealed,root,key),root,key);});}
  if([action isEqual:@"gate-v3-native-decimal"]){NSMutableDictionary *bad=FSP3Clone(body);bad[@"formatVersion"]=[NSDecimalNumber decimalNumberWithString:@"1.000000000000001"];return ARejects(^{FSAV3Seal(bad,root,key);});}
  if([action isEqual:@"gate-v3-wrong-source"]){NSMutableDictionary *bad=FSP3Clone(body);bad[@"beforeRefresh"]=@{@"ticket":@"wrong",@"deadline":@1,@"bootId":@"wrong",@"realmId":@"wrong"};return ARejects(^{FSAV3Position(bad,root,key);});}
  if([action isEqual:@"gate-v3-wrong-delta"]){return ARejects(^{NSMutableDictionary *bad=FSP3Clone(body);NSDictionary *original=FSAV3Payload(FNCBase64(body[@"inner"][@"candidateCipher"],FSLimit),key);NSMutableDictionary *changed=FSP3Clone(original);NSString *kind=NSProcessInfo.processInfo.environment[@"ATTACH_BAD_DELTA"]?:@"generation";if([kind isEqual:@"generation"])changed[@"fence"][@"generation"]=@([changed[@"fence"][@"generation"]unsignedLongLongValue]+1);else if([kind isEqual:@"credentials"])changed[@"credentials"][@"accessToken"]=@"different";else if([kind isEqual:@"closed"])changed[@"lifecycle"][@"producerClosedThrough"]=@0;else if([kind isEqual:@"refs"])changed[@"debugHead"][@"references"][@"handoffEscrow"]=@{@"untrusted":@YES};else if([kind isEqual:@"refresh"])changed[@"refresh"]=@{@"ticket":@"new",@"deadline":@1,@"bootId":@"new",@"realmId":@"new"};else if([kind isEqual:@"receipt"])changed[@"order"]=[NSMutableArray new];NSError *e=nil;NSData *candidate=[FSSessionCrypto seal:FSC3Encode(changed,context.appId,context.installation)key:key aad:FSAAD(context.installation)error:&e];bad[@"inner"][@"candidateCipher"]=[candidate base64EncodedStringWithOptions:0];bad[@"inner"][@"candidateHash"]=FSHash(candidate);for(NSMutableDictionary *row in bad[@"inner"][@"floors"])row[@"after"][@"digest"]=FSHash(candidate);FSAV3Seal(bad,root,key);});}
  if([action isEqual:@"gate-v3-failed-action"])FMCRequire(NO);
  if([action isEqual:@"gate-v3-wrong-envelope"]){NSMutableDictionary *envelope=FSP3Clone(FSCE1Parse(raw,FSAV3Limit));envelope[@"transactionId"]=NSUUID.UUID.UUIDString.lowercaseString;return ARejects(^{FSAV3Open(FSCE1Canonical(envelope,FSAV3Limit),root,key);});}
  return @{@"witnessBytes":@(raw.length),@"samePlan":@YES,@"sameFacts":@([FSAV3Facts(FSAV3Payload(FSKeychainRead(FSHash(key)),key),context.appId,context.installation)isEqual:body[@"immutableFactsDigest"]]),@"newRevision":FSAV3Payload(FNCBase64(body[@"inner"][@"candidateCipher"],FSLimit),key)[@"fence"][@"revision"],@"beforeRevision":body[@"beforeFence"][@"revision"]};
 },^(NSDictionary *v,NSDictionary *t,NSData *h){afterProofs++;FMCRequire([t isEqual:target]&&[h isEqual:tag]);FCG1StableFinal(root,key,v,maps);});FMCRequire(beforeProofs==1&&afterProofs==1);return result;
 });}

 if([action isEqual:@"gate-double-discovery"]){FoundationCandidateEnrollmentPreBootCheck();setenv("GATE_SECITEM_ERROR","-34018",1);return [FoundationBootLedger beginHostBoot];}
 if([action isEqual:@"gate-hold-boot"]){NSDictionary *boot=[FoundationBootLedger beginHostBoot];FMCRequire(![boot[@"recoveryRequired"]boolValue]);return BootLocked(^id{NSData *ready=[@"ready" dataUsingEncoding:NSUTF8StringEncoding];FMCAtomic([TestBase()stringByAppendingPathComponent:@"hold-ready"],ready,32,nil);usleep(400000);return @{};});}
 if([action isEqual:@"gate-save"]){return FSLocked(^id(NSString *root){NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]);NSMutableDictionary *state=FSP3Clone(FCG1Plain(FSKeychainRead(FSHash(key)),key));FSSave(root,key,state,YES);return @{};});}
 if([action isEqual:@"gate-debug"]){return FSDebugLocked(^id(NSString *,NSData *,NSMutableDictionary *){FMCRequire(NO);return nil;});}
 if([action isEqual:@"gate-reload-invalid"]){FoundationCandidateEnrollmentPreBootCheck();setenv("GATE_SECITEM_ERROR","-34018",1);return [FoundationBootLedger prepareReload];}
 if([action isEqual:@"gate-snapshot-invalid"]){FoundationCandidateEnrollmentPreBootCheck();setenv("GATE_SECITEM_ERROR","-34018",1);return [FoundationBootLedger snapshot];}

 if([action isEqual:@"gate-boot"])return [FoundationBootLedger beginHostBoot];
 if([action isEqual:@"gate-preflight"]){FoundationCandidateEnrollmentPreBootCheck();return @{};}
 if([action isEqual:@"gate-legacy"]){return FSLocked(^id(NSString *root){NSData *key=nil;FSLoad(root,&key);return @{};});}
 if([action isEqual:@"gate-attach"]){NSDictionary *boot=[FoundationBootLedger beginHostBoot];if([boot[@"recoveryRequired"]boolValue])return @{@"bootBlocked":@YES};__block id reply=nil;__block NSString *code=nil;FoundationSession *session=[FoundationSession new];[session attach:@{@"protocolVersion":@2,@"bootId":boot[@"bootId"],@"environment":@"development"}resolver:^(id value){reply=value;}rejecter:^(NSString *c,NSString *,NSError *){code=c;}];NSDictionary *result=@{@"bootBlocked":@NO,@"attached":@(reply!=nil),@"code":code?:@"none",@"bootId":boot[@"bootId"]};return result;}
 if([action isEqual:@"gate-recover"]){return FSLocked(^id(NSString *root){FoundationCandidateEnrollmentLoadRoute route=FoundationCandidateEnrollmentRecoverBeforeAttach(root);return @{@"route":route==FoundationCandidateEnrollmentLegacyV2?@"legacy-v2":@"schema3-business-unavailable"};});}
 if([action isEqual:@"gate-source-public"]){return FSLocked(^id(NSString *root){NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]);NSDictionary *state=FCG1Plain(FSKeychainRead(FSHash(key)),key);return @{@"formatVersion":state[@"formatVersion"],@"fence":state[@"fence"]};});}
 if([action isEqual:@"gate-key-orphan"]){NSMutableArray *rows=KRows();for(NSInteger n=(NSInteger)rows.count-1;n>=0;n--)if([rows[(NSUInteger)n][(__bridge id)kSecAttrService]containsString:@".enrollment."])[rows removeObjectAtIndex:(NSUInteger)n];KWrite(rows,@"orphan");return @{};}
 FMCRequire(NO);return @{};
}
int main(int argc,char **argv){@autoreleasepool{FoundationConfigureNativeBootPreflight(^{FoundationCandidateEnrollmentPreBootCheck();});@try{NSString *action=@(argv[1]);id result=[action hasPrefix:@"gate-"]?GOperation(action):[action isEqual:@"init"]?TestSession(action):[action hasPrefix:@"seed-"]?S3Operation(action):EOperation(action);NSData *out=FMCJSON(result,4096);fwrite(out.bytes,1,out.length,stdout);return 0;}@catch(NSException *e){if(getenv("ENROLLMENT_STACK"))fprintf(stderr,"%s",[[e.callStackSymbols componentsJoinedByString:@"\n"]UTF8String]);fputs("candidate-enrollment-blocked",stderr);return 2;}}}
`;
const file=path.join(work,'enrollment.mm');writeFileSync(file,source);cmd('xcrun',['clang++','-std=c++20','-fobjc-arc','-framework','Foundation','-framework','Security','-I',NATIVE,file,lib,'-o',binary]);const sdk=cmd('xcrun',['--sdk','iphoneos','--show-sdk-path']);cmd('xcrun',['clang++','-std=c++20','-fobjc-arc','-fmodules','-target','arm64-apple-ios15.1','-isysroot',sdk,'-I',NATIVE,'-c',file,'-o',path.join(work,'enrollment-sdk.o')]);}
function run(dir,action,env={}){prepare();return spawnSync(binary,[action],{encoding:'utf8',env:{...process.env,METADATA_ROOT:dir,GATE_MODE:"enabled",...env},timeout:15000});}
function ok(dir,a,e){const r=run(dir,a,e);assert.equal(r.status,0,r.stderr||r.stdout);return JSON.parse(r.stdout);}
function fixture(seed='seed-authenticated'){prepare();const dir=path.join(work,`case-${++serial}`);mkdirSync(path.join(dir,'support'),{recursive:true,mode:0o700});mkdirSync(path.join(dir,'keychain'),{mode:0o700});ok(dir,'init');ok(dir,seed);const prepared=ok(dir,'prepare');return{dir,root:path.join(dir,'support/foundation-session-v2'),prepared};}
function inventory(dir){const rows={};function walk(at){for(const n of readdirSync(at)){const f=path.join(at,n),s=lstatSync(f);if(s.isDirectory())walk(f);else rows[path.relative(dir,f)]={bytes:s.size,mode:s.mode&0o777,sha256:s.isSymbolicLink()?'symlink':createHash('sha256').update(readFileSync(f)).digest('hex')};}}walk(dir);return rows;}
function blocked(dir,action,env){const before=inventory(dir),r=run(dir,action,env);assert.equal(r.status,2,r.stderr||r.stdout);assert.deepEqual(inventory(dir),before);}
after(()=>{if(work)rmSync(work,{recursive:true,force:true});});



function bare(){prepare();const dir=path.join(work,`gate-${++serial}`);mkdirSync(dir,{mode:0o700});mkdirSync(path.join(dir,'keychain'),{mode:0o700});return{dir,root:path.join(dir,'support/foundation-session-v2')};}
function source(){const f=bare();mkdirSync(path.join(f.dir,'support'),{mode:0o700});ok(f.dir,'init',{GATE_MODE:'disabled'});ok(f.dir,'seed-authenticated',{GATE_MODE:'disabled'});return f;}
function stage(phase){const f=source();ok(f.dir,'enroll-prepare');if(phase!=='prepared'){if(phase==='intent')assert.equal(run(f.dir,'enroll-bind',{CANDIDATE_OS_CUT:'intent'}).signal,'SIGKILL');else if(phase==='key')assert.equal(run(f.dir,'enroll-bind',{CANDIDATE_OS_CUT:'key'}).signal,'SIGKILL');else {ok(f.dir,'enroll-bind');if(phase==='final')ok(f.dir,'enroll-publish');}}return f;}
function assertNoBootIdentity(f){assert.equal(existsSync(path.join(f.dir,'support/foundation-boot-installation.id')),false);assert.equal(existsSync(path.join(f.dir,'support/foundation-boot/state.json')),false);assert.equal(existsSync(path.join(f.dir,'keychain/image-state')),false);}

native('actual native witness codec and typed no-write builder preserve stable source, exact facts and OS FINAL',()=>{const f=stage('final'),before=inventory(f.dir),r=ok(f.dir,'gate-v3-build');assert.equal(r.samePlan,true);assert.equal(r.sameFacts,true);assert.equal(r.newRevision,r.beforeRevision+1);assert.ok(r.witnessBytes<2097152);assert.deepEqual(inventory(f.dir),before);});
native('actual typed builder and strict codec reject native precision, wrong source, invalid attach deltas and cross-transaction AEAD without writes',()=>{for(const action of ['gate-v3-native-decimal','gate-v3-wrong-source','gate-v3-wrong-envelope']){const f=stage('final'),before=inventory(f.dir);assert.equal(ok(f.dir,action).rejected,true);assert.deepEqual(inventory(f.dir),before);}for(const kind of ['generation','credentials','closed','refs','refresh','receipt']){const f=stage('final'),before=inventory(f.dir);assert.equal(ok(f.dir,'gate-v3-wrong-delta',{ATTACH_BAD_DELTA:kind}).rejected,true,kind);assert.deepEqual(inventory(f.dir),before);}});
native('new provider FINAL successor scope refuses INTENT or BOUND, missing key and failed action without changing OS state',()=>{for(const phase of ['intent','bound']){const f=stage(phase);blocked(f.dir,'gate-v3-build');}const f=stage('final');blocked(f.dir,'gate-v3-failed-action');ok(f.dir,'enroll-delete-key');blocked(f.dir,'gate-v3-build');});

native('actual new FINAL native successor stages one typed witness then commits/reconciles real protected ordinary state without duplicate bumps',()=>{const f=stage('final'),before=ok(f.dir,'gate-source-public'),prepared=ok(f.dir,'gate-ordinary-prepare'),current=ok(f.dir,'gate-source-public');assert.deepEqual(current,before);assert.equal(ok(f.dir,'gate-ordinary-inspect').pending,true);const after=ok(f.dir,'gate-ordinary-recover');assert.equal(after.public.fence.revision,before.fence.revision+1);assert.equal(after.public.fence.generation,before.fence.generation);assert.equal(after.public.fence.bootId,'native-next-boot');assert.equal(after.protectedVersion,prepared.protectedVersion+1);assert.equal(after.facts,prepared.facts);assert.equal(existsSync(path.join(f.root,'session-attach-prepare.enc')),false);assert.equal(existsSync(path.join(f.root,'metadata-prepare.enc')),false);const repeated=ok(f.dir,'gate-ordinary-recover');assert.deepEqual(repeated,after);});
native('unique authenticated witness temp and rename kill cuts recover exact native plan, preserving original source until ordinary commit',()=>{for(const phase of ['witness-temp-file-fsync','witness-temp-directory-fsync','witness-rename','witness-directory-fsync']){const f=stage('final'),before=ok(f.dir,'gate-source-public');assert.equal(run(f.dir,'gate-ordinary-prepare',{ENROLLMENT_CUT:phase}).signal,'SIGKILL',phase);assert.deepEqual(ok(f.dir,'gate-source-public'),before);assert.equal(ok(f.dir,'gate-ordinary-inspect').pending,true);const after=ok(f.dir,'gate-ordinary-recover');assert.equal(after.public.fence.revision,before.fence.revision+1);}});
native('real ordinary prefix/publish/retaining/GC SIGKILL cuts inspect without writes then recover exact target, including active-after missing-inner cleanup',()=>{for(const phase of ['prepared','floor:session-protected','floor:session-file-anchor','published','finalized','verified','attach-retained-verified','attach-inner-unlinked','attach-inner-gc-directory-fsync','attach-witness-unlinked','attach-witness-gc-directory-fsync']){const f=stage('final'),before=ok(f.dir,'gate-ordinary-prepare');const env=['prepared','floor:session-protected','floor:session-file-anchor','published','finalized','verified'].includes(phase)?{METADATA_CUT:phase}:{ENROLLMENT_CUT:phase};assert.equal(run(f.dir,'gate-ordinary-recover',env).signal,'SIGKILL',phase);const snapshot=inventory(f.dir);ok(f.dir,'gate-ordinary-inspect');assert.deepEqual(inventory(f.dir),snapshot,phase);const result=ok(f.dir,'gate-ordinary-recover');assert.equal(result.public.fence.revision,before.public.fence.revision+1,phase);assert.equal(result.protectedVersion,before.protectedVersion+1,phase);assert.equal(result.facts,before.facts,phase);assert.deepEqual(ok(f.dir,'gate-ordinary-recover'),result,phase);}});
native('foreign ordinary inner is rejected before recovery or source mutation and remains byte-identical',()=>{const f=stage('final');ok(f.dir,'gate-ordinary-prepare');ok(f.dir,'gate-ordinary-foreign-inner');blocked(f.dir,'gate-ordinary-inspect');blocked(f.dir,'gate-ordinary-recover');});

native('actual preBoot accepts typed cuts read-only, then caller recovers old attempt and attaches current Boot once while business stays unavailable',()=>{for(const phase of ['prepared','floor:session-protected','floor:session-file-anchor','published','finalized','attach-inner-unlinked','attach-witness-unlinked']){const f=stage('final'),before=ok(f.dir,'gate-ordinary-prepare'),env=phase.startsWith('attach-')?{ENROLLMENT_CUT:phase}:{METADATA_CUT:phase};assert.equal(run(f.dir,'gate-ordinary-recover',env).signal,'SIGKILL',phase);const sourceBefore=inventory(f.root);ok(f.dir,'gate-preflight');assert.deepEqual(inventory(f.root),sourceBefore,phase);assert.equal(ok(f.dir,'gate-boot').recoveryRequired,false,phase);const result=ok(f.dir,'gate-attach');assert.equal(result.attached,false,phase);assert.equal(result.code,'E_SESSION_UNAVAILABLE',phase);const after=ok(f.dir,'gate-source-public');assert.equal(after.fence.revision,before.public.fence.revision+2,phase);assert.equal(after.fence.generation,before.public.fence.generation,phase);assert.equal(after.fence.bootId,result.bootId,phase);assert.notEqual(after.fence.realmId,before.public.fence.realmId,phase);assert.equal(existsSync(path.join(f.root,'metadata-prepare.enc')),false,phase);assert.equal(existsSync(path.join(f.root,'session-attach-prepare.enc')),false,phase);}});
native('new witness file/directory/rename unknown replies preserve exact recovery material and require retry durability gates',()=>{for(const name of ['witness-temp-file-fsync','witness-temp-directory-fsync','witness-directory-fsync'])for(const mode of ['ATTACH_SYNC_ERROR','ATTACH_SYNC_UNKNOWN']){const f=stage('final');assert.equal(run(f.dir,'gate-ordinary-prepare',{[mode]:name}).status,2,name);assert.equal(ok(f.dir,'gate-ordinary-inspect').pending,true);const retryPhase=existsSync(path.join(f.root,'session-attach-prepare.enc'))?'witness-formal-file-fsync':'witness-temp-file-fsync';assert.equal(run(f.dir,'gate-ordinary-recover',{ENROLLMENT_CUT:retryPhase}).signal,'SIGKILL',retryPhase);ok(f.dir,'gate-ordinary-recover');}const f=stage('final');assert.equal(run(f.dir,'gate-ordinary-prepare',{ATTACH_RENAME_UNKNOWN:'1'}).status,2);assert.equal(existsSync(path.join(f.root,'session-attach-prepare.enc')),true);for(const phase of ['witness-formal-file-fsync','witness-formal-directory-fsync'])assert.equal(run(f.dir,'gate-ordinary-recover',{ENROLLMENT_CUT:phase}).signal,'SIGKILL',phase);ok(f.dir,'gate-ordinary-recover');});
native('inner/witness unlink directory-sync failures and unknown replies never advance a second floor and resynchronize on exact or absent retry',()=>{for(const name of ['attach-inner-gc-directory-fsync','attach-witness-gc-directory-fsync'])for(const mode of ['ATTACH_SYNC_ERROR','ATTACH_SYNC_UNKNOWN']){const f=stage('final'),before=ok(f.dir,'gate-ordinary-prepare');assert.equal(run(f.dir,'gate-ordinary-recover',{[mode]:name}).status,2,name);const rootBefore=inventory(f.root);ok(f.dir,'gate-preflight');assert.deepEqual(inventory(f.root),rootBefore);const phase=name.startsWith('attach-witness')?'attach-absent-cleanup-directory-fsync':'attach-inner-gc-directory-fsync';assert.equal(run(f.dir,'gate-ordinary-recover',{ENROLLMENT_CUT:phase}).signal,'SIGKILL');const after=ok(f.dir,'gate-ordinary-recover');assert.equal(after.protectedVersion,before.protectedVersion+1);assert.equal(after.public.fence.revision,before.public.fence.revision+1);}});
native('foreign ordinary plan blocks actual preBoot before any fresh Boot identity or source mutation',()=>{const f=stage('final');ok(f.dir,'gate-ordinary-prepare');ok(f.dir,'gate-ordinary-foreign-inner');const before=inventory(f.root);assert.equal(ok(f.dir,'gate-boot').recoveryRequired,true);assertNoBootIdentity(f);assert.deepEqual(inventory(f.root),before);});

native('new-purpose authenticated raw JSON refuses duplicate decoded keys, rounded/unsafe numbers, UTF8, BOM and noncanonical bytes',()=>{const f=stage('final');for(const kind of ['duplicate','escaped','rounded','unsafe','whitespace','bom','utf8']){const before=inventory(f.dir);assert.equal(ok(f.dir,'gate-v3-raw',{ATTACH_RAW_KIND:kind}).rejected,true,kind);assert.deepEqual(inventory(f.dir),before);}});
native('a self-consistent caller digest and AEAD candidate cannot replace the native actual-before immutable facts proof',()=>{const f=stage('final'),before=inventory(f.dir);assert.equal(ok(f.dir,'gate-v3-forged-facts').rejected,true);assert.deepEqual(inventory(f.dir),before);});
native('native whole-root role planner measures exact 16MiB and plus-one with unknown bytes charged before witness or floor writes',()=>{const f=stage('final'),initial=ok(f.dir,'gate-ordinary-peak').peak,limit=16*1024*1024,file=path.join(f.root,'unrelated-owned.bin'),fd=openSync(file,'wx',0o600);ftruncateSync(fd,limit-initial);closeSync(fd);assert.equal(ok(f.dir,'gate-ordinary-peak-fixture').peak,limit);const more=openSync(file,'r+');ftruncateSync(more,limit-initial+1);closeSync(more);blocked(f.dir,'gate-ordinary-stage-fixture');assert.equal(existsSync(path.join(f.root,'session-attach-prepare.enc')),false);const exact=openSync(file,'r+');ftruncateSync(exact,limit-initial);closeSync(exact);ok(f.dir,'gate-ordinary-stage-fixture');ok(f.dir,'gate-ordinary-recover');});
native('unrelated valid ordinary temps remain charged and byte-identical through private retaining recovery and exact GC',()=>{const f=stage('final'),name=path.join(f.root,'metadata-tmp-ABCDEF00-0000-4000-8000-000000000000'),bytes=Buffer.from('unrelated retained bytes');writeFileSync(name,bytes,{mode:0o600});ok(f.dir,'gate-ordinary-prepare');ok(f.dir,'gate-ordinary-recover');assert.deepEqual(readFileSync(name),bytes);});
native('two real processes contend on the original Session flock and never overwrite a winning witness or advance two ordinary floors',async()=>{const f=stage('final');const launch=action=>new Promise((resolve,reject)=>{const child=spawn(binary,[action],{env:{...process.env,METADATA_ROOT:f.dir,GATE_MODE:'enabled'},stdio:['ignore','pipe','pipe']});child.on('error',reject);child.on('close',code=>resolve(code));});const codes=await Promise.all([launch('gate-ordinary-prepare'),launch('gate-ordinary-prepare')]);assert.deepEqual(codes.sort(),[0,2]);const original=readFileSync(path.join(f.root,'session-attach-prepare.enc')),before=ok(f.dir,'gate-source-public');assert.equal(ok(f.dir,'gate-ordinary-inspect').pending,true);assert.deepEqual(readFileSync(path.join(f.root,'session-attach-prepare.enc')),original);assert.deepEqual(await Promise.all([launch('gate-ordinary-recover'),launch('gate-ordinary-recover')]),[0,0]);const after=ok(f.dir,'gate-source-public');assert.equal(after.fence.revision,before.fence.revision+1);});

native('actual authenticated retained pending/auth pins and refresh snapshots use the typed attach delta without granting an old realm positive authority',()=>{for(const mode of ['pending','acked','refresh']){const f=stage('final');ok(f.dir,`gate-seed-v3-${mode}`);const before=ok(f.dir,'gate-ordinary-private-summary');ok(f.dir,'gate-ordinary-prepare');ok(f.dir,'gate-ordinary-recover');const after=ok(f.dir,'gate-ordinary-private-summary');for(const k of ['pending','credentials','receipts','order','lifecycle','debugHead','networkHead'])assert.equal(after[k],before[k],`${mode}:${k}`);assert.equal(after.hasRefresh,false);assert.equal(after.fence.generation,before.fence.generation);assert.equal(after.fence.revision,before.fence.revision+1);if(mode!=='refresh')assert.equal(after.positiveOldOwnerDenied,true);}});
native('native phase peak reserves growing revision and HMAC anchor formal/temp bytes at a 9 to 10 boundary',()=>{const f=stage('final');ok(f.dir,'gate-seed-v3-nine');const initial=ok(f.dir,'gate-ordinary-peak').peak,limit=16*1024*1024,file=path.join(f.root,'budget-boundary.bin'),fd=openSync(file,'wx',0o600);ftruncateSync(fd,limit-initial);closeSync(fd);assert.equal(ok(f.dir,'gate-ordinary-peak-fixture').peak,limit);ok(f.dir,'gate-ordinary-stage-fixture');const result=ok(f.dir,'gate-ordinary-recover');assert.equal(result.public.fence.revision,10);});

native('short witness writes complete through the real write loop; disk-full partial temp remains blocked and never changes active or floors',()=>{const f=stage('final');ok(f.dir,'gate-ordinary-prepare',{ATTACH_WRITE_FAULT:'short'});ok(f.dir,'gate-ordinary-recover');const g=stage('final'),before=ok(g.dir,'gate-source-public');assert.equal(run(g.dir,'gate-ordinary-prepare',{ATTACH_WRITE_FAULT:'disk-full'}).status,2);assert.deepEqual(ok(g.dir,'gate-source-public'),before);blocked(g.dir,'gate-ordinary-recover');assert.equal(ok(g.dir,'gate-boot').recoveryRequired,true);assertNoBootIdentity(g);});
native('formal-plus-temp or wrong-tx witness artifacts block preBoot and recovery without guessing or deleting a slot',()=>{for(const kind of ['duplicate','foreign-name','bad-prefix']){const f=stage('final');ok(f.dir,'gate-ordinary-prepare');const raw=readFileSync(path.join(f.root,'session-attach-prepare.enc'));const name=kind==='bad-prefix'?'session-attach-prepare.other':'.foundation-session-attach-10000000-0000-4000-8000-000000000000.part';writeFileSync(path.join(f.root,name),raw,{mode:0o600});if(kind==='foreign-name')rmSync(path.join(f.root,'session-attach-prepare.enc'));blocked(f.dir,'gate-ordinary-recover');assert.equal(ok(f.dir,'gate-boot').recoveryRequired,true);assertNoBootIdentity(f);}});
native('FIFO/symlink witness artifacts fail promptly without following outside bytes or hanging Boot',()=>{for(const kind of ['fifo','symlink']){const f=stage('final'),outside=path.join(f.dir,'outside.bin');writeFileSync(outside,'outside',{mode:0o600});const file=path.join(f.root,'session-attach-prepare.enc');if(kind==='fifo')cmd('mkfifo',[file]);else symlinkSync(outside,file);const started=performance.now();assert.equal(ok(f.dir,'gate-boot').recoveryRequired,true);assert.ok(performance.now()-started<3000);assertNoBootIdentity(f);assert.equal(readFileSync(outside,'utf8'),'outside');}});
native('captured Session and immutable-asset parent identities reject actual replacement after witness rename before further publication',()=>{for(const kind of ['source','engine','symlink']){const f=stage('final');assert.equal(run(f.dir,'gate-ordinary-prepare',{PARENT_REPLACE_PHASE:'witness-rename',PARENT_REPLACE_KIND:kind}).status,2,kind);assert.equal(ok(f.dir,'gate-boot').recoveryRequired,true,kind);assertNoBootIdentity(f);assert.equal(existsSync(path.join(f.dir,'displaced-parent')),true);}});

native('legacy gen0 head-only and versioned atomic enrollment survive actual sealed-WAL process death without reinterpretation',()=>{
 for(const kind of ['legacy','atomic']){
  const f=bare();mkdirSync(path.join(f.dir,'support'),{mode:0o700});ok(f.dir,'init',{GATE_MODE:'disabled'});ok(f.dir,'gate-business-guest-zero',{GATE_MODE:'disabled'});ok(f.dir,'enroll-resume');
  const protectedBefore=readFileSync(path.join(f.dir,'candidate-os-model.json'));
  assert.equal(run(f.dir,'gate-business-wal-'+kind,{ENROLLMENT_CUT:'witness-rename'}).signal,'SIGKILL');
  const plan=ok(f.dir,'gate-business-wal-plan');assert.equal(plan.kind,kind==='legacy'?'native-embedded-domain-command':'native-embedded-domain-enrollment');
  const recovered=ok(f.dir,'gate-business-wal-recover');assert.equal(recovered.activeHash,plan.targetHash);assert.equal(recovered.protectedTx,plan.targetTx);assert.equal(recovered.enrollmentCount,kind==='legacy'?0:1);assert.equal(recovered.headCoveragePresent,true);assert.equal(recovered.closed,-1);assert.equal(recovered.walPresent,false);
  assert.deepEqual(ok(f.dir,'gate-business-wal-recover'),recovered);assert.deepEqual(readFileSync(path.join(f.dir,'candidate-os-model.json')),protectedBefore);
 }
});
