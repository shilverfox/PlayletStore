#define __STDC_WANT_LIB_EXT1__ 1
#import "FoundationSessionDeepLinkCommitV1.h"
#include <string.h>
@interface FSSessionCrypto:NSObject
+(NSData *_Nullable)seal:(NSData*)plain key:(NSData*)key aad:(NSData*)aad error:(NSError *_Nullable *_Nullable)error;
+(NSData *_Nullable)open:(NSData*)sealed key:(NSData*)key aad:(NSData*)aad error:(NSError *_Nullable *_Nullable)error;
@end
namespace FSDLC1 {
using namespace FDIC1;
namespace D=FSDLF1::detail;
namespace {
void Auth(BOOL b){if(!b)@throw [NSException exceptionWithName:@"FoundationSessionDeepLinkCommitV1" reason:@"E_AUTHENTICATION" userInfo:nil];}
void Wipe(NSMutableData *b){if(b.length)memset_s(b.mutableBytes,b.length,0,b.length);}
NSData *B64(id v,NSUInteger limit){NSString *s=Text(v);Cap(s.length<=((limit+2)/3)*4);Match(s,@"^[A-Za-z0-9+/]*={0,2}$");Check(s.length%4==0);NSData *b=[[NSData alloc]initWithBase64EncodedString:s options:0];Check(b!=nil&&b.length>0&&[[b base64EncodedStringWithOptions:0]isEqual:s]);Cap(b.length<=limit);return b;}
BOOL Same(id a,id b){return [FDIC1::Canonical(a)isEqual:FDIC1::Canonical(b)];}
void Projection(NSDictionary *p,const FSDLF1::Scope&s){
  Exact(p, @[
    @"formatVersion", @"purpose", @"inboxInstallation", @"beforeVersion", @"beforeFrameHash",
    @"targetVersion", @"targetTimeFloor", @"deepLinkRegistryVersion", @"deepLinkRegistryDigest",
    @"targetCanonicalDigest", @"patch"
  ]);
  Check(FDIC1::UInt(p[@"formatVersion"]) == 1 &&
        [p[@"purpose"] isEqual:@"session-inbox-projection-plan-v1"] &&
        [p[@"inboxInstallation"] isEqual:s.inboxInstallation]);
  auto b = FDIC1::UInt(p[@"beforeVersion"], 1);
  Check(b < Max && FDIC1::UInt(p[@"targetVersion"], 1) == b + 1);
  FDIC1::UInt(p[@"targetTimeFloor"]);
  FDIC1::UInt(p[@"deepLinkRegistryVersion"], 1);
  for (NSString *k in @[ @"beforeFrameHash", @"deepLinkRegistryDigest", @"targetCanonicalDigest" ])
    D::Hex(p[k]);
  NSArray *rows = Arr(p[@"patch"]);
  Cap(rows.count <= 128);
  unsigned long long seq = 0;
  NSMutableSet *tokens = [NSMutableSet new];
  for (id r in rows) {
    Exact(r, @[ @"deliveryToken", @"ingressSeq", @"envelopeDigest", @"state" ]);
    NSString *token = UUID(r[@"deliveryToken"]);
    auto n = FDIC1::UInt(r[@"ingressSeq"], 1);
    Check(n > seq && ![tokens containsObject:token]);
    seq = n;
    [tokens addObject:token];
    D::Hex(r[@"envelopeDigest"]);
    Check([@[
      @"pending", @"claimed", @"dispatched", @"handoff-persisted", @"handoff-consumed",
      @"execution-boundary", @"acknowledged", @"expired", @"retired", @"rejected"
    ] containsObject:r[@"state"]]);
  }
  D::Canonical(p, 32768);
}
NSDictionary *Validate(NSData *raw,const FSDLF1::Scope&s){
  FSDLF1::ValidateScope(s);
  NSDictionary *p = D::Parse(raw, MaxJournal);
  Exact(p, @[
    @"formatVersion", @"purpose", @"transactionId", @"domain", @"appId", @"sessionInstallation",
    @"inboxInstallation", @"beforeSessionCipherHash", @"candidateSessionCipherHash",
    @"candidateSessionCipher", @"floors", @"enrollment", @"projectionPlan"
  ]);
  Check(FDIC1::UInt(p[@"formatVersion"]) == 1 &&
        [p[@"purpose"] isEqual:@"session-deep-link-commit-v1"] &&
        [p[@"domain"] isEqual:@"session"] && [p[@"appId"] isEqual:s.appId] &&
        [p[@"sessionInstallation"] isEqual:s.sessionInstallation] &&
        [p[@"inboxInstallation"] isEqual:s.inboxInstallation]);
  UUID(p[@"transactionId"]);
  NSString *before = D::Hex(p[@"beforeSessionCipherHash"]),
           *after = D::Hex(p[@"candidateSessionCipherHash"]);
  Check(![before isEqual:after]);
  NSData *candidate = B64(p[@"candidateSessionCipher"], MaxCipher);
  Check([D::Hash(candidate) isEqual:after]);
  id e = p[@"enrollment"];
  Exact(e, @[ @"enrollmentId", @"payloadDigest", @"beforePresent", @"afterPresent" ]);
  UUID(e[@"enrollmentId"]);
  D::Hex(e[@"payloadDigest"]);
  Check([e[@"beforePresent"] isKindOfClass:NSNumber.class] &&
        CFGetTypeID((__bridge CFTypeRef)e[@"beforePresent"]) == CFBooleanGetTypeID() &&
        [e[@"afterPresent"] isKindOfClass:NSNumber.class] &&
        CFGetTypeID((__bridge CFTypeRef)e[@"afterPresent"]) == CFBooleanGetTypeID() &&
        [e[@"afterPresent"] boolValue]);
  D::Canonical(e, 4096);
  id pp = p[@"projectionPlan"];
  Projection(pp, s);
  D::Vector(Arr(p[@"floors"]), before, after, e, pp);
  if (![e[@"beforePresent"] boolValue])
    Check([D::Hash(FSDLF1::EnrollmentPayload(s, e[@"enrollmentId"], pp[@"deepLinkRegistryDigest"]))
        isEqual:e[@"payloadDigest"]]);
  return p;
}
NSData *AAD(const FSDLF1::Scope&s,NSString *tx){return UTF8([NSString stringWithFormat:@"foundation-session-deep-link-prepare-v1\n%@\n%@\nsession\n%@",s.appId,s.sessionInstallation,tx]);}
NSMutableData *Key(NSData *raw){Auth([raw isKindOfClass:NSData.class]&&raw.length==32);return [raw mutableCopy];}
NSDictionary *Outer(NSData *raw){id o=D::Parse(raw,MaxJournal);Exact(o,@[@"formatVersion",@"purpose",@"transactionId",@"cipher"]);Check(FDIC1::UInt(o[@"formatVersion"])==2&&[o[@"purpose"]isEqual:@"session-deep-link-prepare-v1"]);UUID(o[@"transactionId"]);return o;}
}
ReplayDecision::ReplayDecision(bool p,bool e,NSArray*r):publish_(p),enrollment_(e),remaining_([[NSArray alloc]initWithArray:r copyItems:YES]){}
bool ReplayDecision::publishRequired()const{return publish_;}
bool ReplayDecision::enrollmentRequired()const{return enrollment_;}
NSArray *ReplayDecision::remainingFloors()const{return [remaining_ copy];}
JournalCandidate::JournalCandidate(NSData *b,const FSDLF1::Scope&s):clear_(D::Bytes(b)),scope_(s.appId,s.sessionInstallation,s.inboxInstallation){}
NSData *JournalCandidate::canonicalBytes()const{return D::Bytes(clear_);}
NSDictionary *JournalCandidate::plan()const{return D::Parse(clear_,MaxJournal);}
NSData *JournalCandidate::candidateCipher()const{return B64(plan()[@"candidateSessionCipher"],MaxCipher);}
NSString *JournalCandidate::description()const{return @"JournalCandidate(authenticated-structural-not-owner)";}
Decision JournalCandidate::assess(NSDictionary *input)const{
  id o = D::Parse(D::Canonical(input, 8192), 8192);
  Exact(o, @[ @"activeCipherHash", @"floors", @"enrollment" ]);
  id p = plan();
  NSString *active = D::Hex(o[@"activeCipherHash"]), *before = p[@"beforeSessionCipherHash"],
           *after = p[@"candidateSessionCipherHash"];
  Check([active isEqual:before] || [active isEqual:after]);
  NSArray *planned = p[@"floors"], *actual = Arr(o[@"floors"]);
  Check(actual.count == planned.count);
  BOOL seenBefore = NO, anyAfter = NO;
  NSMutableArray *remaining = [NSMutableArray new];
  for (NSUInteger i = 0; i < planned.count; i++) {
    id r = planned[i], c = actual[i];
    Exact(c, @[ @"name", @"binding", @"transactionId" ]);
    Check([c[@"name"] isEqual:r[@"name"]]);
    D::Binding(c[@"binding"]);
    BOOL b = Same(c[@"binding"], r[@"before"]), a = Same(c[@"binding"], r[@"after"]);
    Check(a || b);
    if (!a) {
      seenBefore = YES;
      [remaining addObject:r[@"name"]];
    } else if (!b) {
      Check(!seenBefore);
      anyAfter = YES;
      if (i == 0)
        Check([c[@"transactionId"] isEqual:p[@"transactionId"]]);
    }
    if (i != 0)
      Check(c[@"transactionId"] == NSNull.null);
    else if (b)
      Check([c[@"transactionId"] isKindOfClass:NSString.class] &&
            [[NSUUID alloc] initWithUUIDString:c[@"transactionId"]] != nil);
  }
  id e = p[@"enrollment"];
  BOOL present = o[@"enrollment"] != NSNull.null;
  if (present) {
    id ae = o[@"enrollment"];
    Exact(ae, @[ @"enrollmentId", @"payloadDigest" ]);
    Check([ae[@"enrollmentId"] isEqual:e[@"enrollmentId"]] &&
          [ae[@"payloadDigest"] isEqual:e[@"payloadDigest"]]);
  }
  Check(present || ![e[@"beforePresent"] boolValue]);
  Check(present || (!anyAfter && [active isEqual:before]));
  Check(![active isEqual:after] || (remaining.count == 0 && present));
  return Decision(new ReplayDecision(![active isEqual:after], !present, remaining));
}
NSData *Seal(NSDictionary *plan,const FSDLF1::Scope&s,NSData *existingKey){
  NSMutableData *clear = [D::Canonical(plan, MaxJournal) mutableCopy], *key = nil;
  @try {
    NSDictionary *p = Validate(clear, s);
    NSString *tx = p[@"transactionId"];
    key = Key(existingKey);
    NSError *error = nil;
    NSData *sealed = [FSSessionCrypto seal:clear key:key aad:AAD(s, tx) error:&error];
    Auth(sealed != nil && error == nil);
    Cap(sealed.length <= MaxJournal);
    return D::Canonical(
        @{
          @"formatVersion" : @2,
          @"purpose" : @"session-deep-link-prepare-v1",
          @"transactionId" : tx,
          @"cipher" : [sealed base64EncodedStringWithOptions:0]
        },
        MaxJournal);
  } @finally {
    Wipe(clear);
    Wipe(key);
  }
}
Candidate Open(NSData *raw,const FSDLF1::Scope&s,NSData *existingKey){
  FSDLF1::ValidateScope(s);
  NSDictionary *o = Outer(raw);
  NSData *sealed = B64(o[@"cipher"], MaxJournal);
  Check(sealed.length >= 29);
  NSMutableData *clear = nil, *key = nil;
  @try {
    key = Key(existingKey);
    NSError *error = nil;
    NSData *opened = [FSSessionCrypto open:sealed
                                       key:key
                                       aad:AAD(s, o[@"transactionId"])
                                     error:&error];
    Auth(opened != nil && error == nil);
    clear = [opened mutableCopy];
    NSDictionary *p = Validate(clear, s);
    Check([p[@"transactionId"] isEqual:o[@"transactionId"]]);
    return Candidate(new JournalCandidate(clear, s));
  } @finally {
    Wipe(clear);
    Wipe(key);
  }
}
}
