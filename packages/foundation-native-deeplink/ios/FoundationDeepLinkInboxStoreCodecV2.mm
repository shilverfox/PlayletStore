#import "FoundationDeepLinkInboxStoreCodecV2.h"
#include <CommonCrypto/CommonDigest.h>
#include <algorithm>
namespace FDISC2 {
using U = unsigned long long;
static NSString *const Purpose = @"native-deep-link-inbox-projection-v2";
static id NullValue() {
  return NSNull.null;
}
static BOOL Z(id v) {
  return v == NSNull.null;
}
static NSDictionary *O(id v) {
  return FDIC1::Obj(v);
}
static NSArray *A(id v) {
  return FDIC1::Arr(v);
}
static NSString *T(id v) {
  return FDIC1::Text(v);
}
static U N(id v, U min = 0) {
  return FDIC1::UInt(v, min);
}
static void C(BOOL b) {
  FDIC1::Check(b);
}
static BOOL Eq(id a, id b) {
  return [FDIC1::Canonical(a) isEqual:FDIC1::Canonical(b)];
}
static NSDictionary *Copy(NSDictionary *v) {
  return FDIC1::Copy(v);
}
static void Put(NSDictionary *v, NSString *k, id x) {
  ((NSMutableDictionary *)v)[k] = x ?: NullValue();
}
static NSArray *Keys(NSString *v) {
  return [v componentsSeparatedByString:@","];
}
static void Ex(id v, NSString *keys) {
  FDIC1::Exact(v, Keys(keys));
}
static BOOL In(id v, NSString *list) {
  return [Keys(list) containsObject:v];
}
static NSString *Hash(NSData *raw) {
  unsigned char out[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(raw.bytes, (CC_LONG)raw.length, out);
  NSMutableString *s = [NSMutableString new];
  for (unsigned n = 0; n < CC_SHA256_DIGEST_LENGTH; n++)
    [s appendFormat:@"%02x", out[n]];
  return s;
}
static NSString *HS(NSString *s) {
  return Hash(FDIC1::UTF8(s));
}
static NSString *H(id v) {
  return HS(FDIC1::Canonical(v));
}
static void Hex(id v) {
  FDIC1::Match(v, @"^[a-f0-9]{64}$");
}
static NSDictionary *Select(NSDictionary *v, NSString *keys) {
  NSMutableDictionary *r = [NSMutableDictionary new];
  for (NSString *k in Keys(keys))
    r[k] = v[k];
  return r;
}
static BOOL Stable(NSDictionary *a, NSDictionary *b) {
  return Eq(Select(a, @"installation,appId,environment,accountId"),
            Select(b, @"installation,appId,environment,accountId"));
}
static BOOL Continuous(NSDictionary *a, NSDictionary *b) {
  return Stable(a, b) && N(a[@"generation"]) < FDIC1::Max &&
         N(b[@"generation"]) == N(a[@"generation"]) + 1;
}
static void Identity(id v, const Scope &s) {
  Ex(v, @"installation,appId,environment,accountId,generation");
  FDIC1::Id(v[@"installation"]);
  C([FDIC1::App(v[@"appId"]) isEqual:s.appId]);
  C(In(v[@"environment"], @"development,staging,production"));
  if (!Z(v[@"accountId"]))
    FDIC1::Id(v[@"accountId"]);
  N(v[@"generation"]);
}
static void Current(id v, const Scope &s) {
  Ex(v, @"protocolVersion,identity,fence,owner");
  C(N(v[@"protocolVersion"]) == 1);
  Identity(v[@"identity"], s);
  id f = O(v[@"fence"]);
  Ex(f, @"installation,bootId,realmId,environment,generation,revision");
  for (NSString *k in Keys(@"installation,bootId,realmId"))
    FDIC1::Id(f[k]);
  C(In(f[@"environment"], @"development,staging,production"));
  N(f[@"generation"]);
  N(f[@"revision"]);
  C(Eq(Select(v[@"identity"], @"installation,environment,generation"),
       Select(f, @"installation,environment,generation")));
  Ex(v[@"owner"], @"moduleId,sessionId");
  FDIC1::Id(v[@"owner"][@"moduleId"]);
  FDIC1::Id(v[@"owner"][@"sessionId"]);
}
static void Claim(id v, const Scope &s) {
  Ex(v, @"claimId,owner,identity,fence");
  FDIC1::UUID(v[@"claimId"]);
  Current(
      @{
        @"protocolVersion" : @1,
        @"identity" : v[@"identity"],
        @"owner" : v[@"owner"],
        @"fence" : v[@"fence"]
      },
      s);
}
static BOOL ClaimCurrent(NSDictionary *v, NSDictionary *c) {
  return Eq(v[@"identity"], c[@"identity"]) && Eq(v[@"owner"], c[@"owner"]) &&
         Eq(Select(v[@"fence"], @"installation,bootId,realmId,environment,generation"),
            Select(c[@"fence"], @"installation,bootId,realmId,environment,generation")) &&
         N(c[@"fence"][@"revision"]) >= N(v[@"fence"][@"revision"]);
}
static void DeliveryScope(id v) {
  Ex(v, @"debugSessionId,moduleId,namespace");
  FDIC1::Id(v[@"debugSessionId"]);
  FDIC1::Id(v[@"moduleId"]);
  C([v[@"namespace"]
      isEqual:[NSString stringWithFormat:@"debug/%@/%@", v[@"debugSessionId"], v[@"moduleId"]]]);
}
static NSString *const CurrentKeys = @"protocolVersion,identity,fence,owner";
static NSString *const RecordKeys =
    @"deliveryToken,logicalAttemptId,inboxInstallation,ingressSeq,envelopeDigest,captureBootId,sourceIdentity,eligibleIdentity,state,sourceClaim,activeClaim,registeredScope,dispatchReceipt,executionBoundary,handoffBinding,outcome,expiresAt";
static NSString *const BindingKeys =
    @"deliveryToken,logicalAttemptId,claimId,sourceIdentity,debugSessionId,moduleId,namespace,digest,expiresAt,restoreTicket,targetGeneration,eligibleIdentity,status";
static NSString *const JournalKeys =
    @"bootId,realmId,restoreTicket,sourceIdentity,targetGeneration,beginIngressSeq,sealedThroughSeq,adoptable,eligibleIdentity,status";
static NSString *const States =
    @"pending,claimed,dispatched,handoff-persisted,handoff-consumed,execution-boundary,acknowledged,expired,retired,rejected";
static NSString *const Terminal = @"acknowledged,expired,retired,rejected";
static NSString *const Outcomes = @"module-ready,rejected,cancelled,outcome-unknown";
static void Boundary(id v, const Scope &s) {
  Ex(v,
     @"protocolVersion,identity,fence,owner,deliveryToken,claimId,logicalAttemptId,debugSessionId,moduleId,namespace,boundaryId");
  Current(Select(v, CurrentKeys), s);
  for (NSString *k in Keys(@"deliveryToken,claimId,boundaryId"))
    FDIC1::UUID(v[k]);
  C([v[@"logicalAttemptId"] isEqual:v[@"deliveryToken"]]);
  DeliveryScope(Select(v, @"debugSessionId,moduleId,namespace"));
}
static void Tuple(id v) {
  Ex(v, @"deliveryToken,ingressSeq,envelopeDigest,sourceState");
  FDIC1::UUID(v[@"deliveryToken"]);
  N(v[@"ingressSeq"], 1);
  Hex(v[@"envelopeDigest"]);
  C(In(v[@"sourceState"], @"pending,claimed"));
}
static void Lineage(id v, const Scope &s) {
  Ex(v, @"bootId,realmId,attachedIdentity,firstRestoreTicket,ingressCutoffSeq");
  FDIC1::Id(v[@"bootId"]);
  FDIC1::Id(v[@"realmId"]);
  Identity(v[@"attachedIdentity"], s);
  if (!Z(v[@"firstRestoreTicket"]))
    FDIC1::Id(v[@"firstRestoreTicket"]);
  N(v[@"ingressCutoffSeq"]);
}
static void Journal(id v, const Scope &s) {
  Ex(v, JournalKeys);
  for (NSString *k in Keys(@"bootId,realmId,restoreTicket"))
    FDIC1::Id(v[k]);
  Identity(v[@"sourceIdentity"], s);
  C(N(v[@"sourceIdentity"][@"generation"]) < FDIC1::Max &&
    N(v[@"targetGeneration"], 1) == N(v[@"sourceIdentity"][@"generation"]) + 1);
  N(v[@"beginIngressSeq"]);
  NSArray *ts = A(v[@"adoptable"]);
  FDIC1::Cap(ts.count <= 128);
  U seq = 0;
  NSMutableSet *tokens = [NSMutableSet new];
  for (id t in ts) {
    Tuple(t);
    C(N(t[@"ingressSeq"]) > seq && ![tokens containsObject:t[@"deliveryToken"]]);
    [tokens addObject:t[@"deliveryToken"]];
    seq = N(t[@"ingressSeq"]);
  }
  C(In(v[@"status"], @"pending,committed,retired"));
  if ([v[@"status"] isEqual:@"pending"])
    C(Z(v[@"sealedThroughSeq"]) && Z(v[@"eligibleIdentity"]));
  else {
    C(N(v[@"sealedThroughSeq"]) >= N(v[@"beginIngressSeq"]) && seq <= N(v[@"sealedThroughSeq"]));
    if ([v[@"status"] isEqual:@"committed"]) {
      Identity(v[@"eligibleIdentity"], s);
      C(Continuous(v[@"sourceIdentity"], v[@"eligibleIdentity"]));
    } else
      C(Z(v[@"eligibleIdentity"]));
  }
}
static void Binding(id v, id r, const Scope &s) {
  Ex(v, BindingKeys);
  C([v[@"deliveryToken"] isEqual:r[@"deliveryToken"]] &&
    [v[@"logicalAttemptId"] isEqual:r[@"deliveryToken"]]);
  FDIC1::UUID(v[@"claimId"]);
  Identity(v[@"sourceIdentity"], s);
  DeliveryScope(Select(v, @"debugSessionId,moduleId,namespace"));
  Hex(v[@"digest"]);
  C(N(v[@"expiresAt"], 1) <= N(r[@"expiresAt"]));
  C(In(v[@"status"], @"registered,eligible,handoff-consumed,cancelled,retired"));
  if (Z(v[@"restoreTicket"]))
    C(Z(v[@"targetGeneration"]) && Z(v[@"eligibleIdentity"]) &&
      !In(v[@"status"], @"eligible,handoff-consumed"));
  else {
    FDIC1::Id(v[@"restoreTicket"]);
    C(N(v[@"sourceIdentity"][@"generation"]) < FDIC1::Max &&
      N(v[@"targetGeneration"], 1) == N(v[@"sourceIdentity"][@"generation"]) + 1);
    if (!Z(v[@"eligibleIdentity"])) {
      Identity(v[@"eligibleIdentity"], s);
      C(Continuous(v[@"sourceIdentity"], v[@"eligibleIdentity"]));
    }
    if (In(v[@"status"], @"eligible,handoff-consumed"))
      C(!Z(v[@"eligibleIdentity"]));
  }
}
static void Record(id v, const Scope &s) {
  Ex(v, RecordKeys);
  FDIC1::UUID(v[@"deliveryToken"]);
  C([v[@"inboxInstallation"] isEqual:s.installation]);
  N(v[@"ingressSeq"], 1);
  Hex(v[@"envelopeDigest"]);
  FDIC1::Id(v[@"captureBootId"]);
  Identity(v[@"sourceIdentity"], s);
  if (!Z(v[@"eligibleIdentity"])) {
    Identity(v[@"eligibleIdentity"], s);
    C(Stable(v[@"sourceIdentity"], v[@"eligibleIdentity"]) &&
      N(v[@"eligibleIdentity"][@"generation"]) >= N(v[@"sourceIdentity"][@"generation"]));
  }
  C(In(v[@"state"], States));
  N(v[@"expiresAt"], 1);
  for (NSString *k in Keys(@"sourceClaim,activeClaim"))
    if (!Z(v[k])) {
      Claim(v[k], s);
      C(Stable(v[@"sourceIdentity"], v[k][@"identity"]) &&
        N(v[k][@"identity"][@"generation"]) >= N(v[@"sourceIdentity"][@"generation"]));
    }
  C(Z(v[@"sourceClaim"]) == Z(v[@"activeClaim"]));
  if (Z(v[@"logicalAttemptId"]))
    C(Z(v[@"dispatchReceipt"]) && Z(v[@"executionBoundary"]) && Z(v[@"handoffBinding"]) &&
      Z(v[@"registeredScope"]));
  else {
    C([v[@"logicalAttemptId"] isEqual:v[@"deliveryToken"]] && !Z(v[@"sourceClaim"]) &&
      !Z(v[@"dispatchReceipt"]));
    Ex(v[@"dispatchReceipt"], @"logicalAttemptId,claimId,at");
    C([v[@"dispatchReceipt"][@"logicalAttemptId"] isEqual:v[@"deliveryToken"]]);
    FDIC1::UUID(v[@"dispatchReceipt"][@"claimId"]);
    N(v[@"dispatchReceipt"][@"at"]);
  }
  if (!Z(v[@"registeredScope"])) {
    DeliveryScope(v[@"registeredScope"]);
    C(!Z(v[@"activeClaim"]));
  }
  if (!Z(v[@"handoffBinding"])) {
    Binding(v[@"handoffBinding"], v, s);
    C(Z(v[@"executionBoundary"]) ||
      In(v[@"handoffBinding"][@"status"], @"cancelled,retired,handoff-consumed"));
  }
  if (!Z(v[@"dispatchReceipt"]))
    C([v[@"dispatchReceipt"][@"claimId"] isEqual:Z(v[@"handoffBinding"])
                                                     ? v[@"activeClaim"][@"claimId"]
                                                     : v[@"handoffBinding"][@"claimId"]]);
  if (!Z(v[@"handoffBinding"])) {
    id b = v[@"handoffBinding"];
    if (In(b[@"status"], @"registered,eligible"))
      C([b[@"claimId"] isEqual:v[@"activeClaim"][@"claimId"]] &&
        Eq(b[@"sourceIdentity"], v[@"activeClaim"][@"identity"]));
    if (![b[@"claimId"] isEqual:v[@"activeClaim"][@"claimId"]])
      C(!Z(b[@"eligibleIdentity"]) && Eq(b[@"eligibleIdentity"], v[@"activeClaim"][@"identity"]));
    if ([b[@"status"] isEqual:@"handoff-consumed"])
      C(![b[@"claimId"] isEqual:v[@"activeClaim"][@"claimId"]]);
    if (In(b[@"status"], @"registered,eligible") ||
        [b[@"claimId"] isEqual:v[@"activeClaim"][@"claimId"]])
      C(!Z(v[@"registeredScope"]) &&
        Eq(Select(b, @"debugSessionId,moduleId,namespace"), v[@"registeredScope"]));
  }
  if (!Z(v[@"executionBoundary"])) {
    id b = v[@"executionBoundary"];
    Boundary(b, s);
    C(!Z(v[@"activeClaim"]) && [b[@"deliveryToken"] isEqual:v[@"deliveryToken"]] &&
      [b[@"claimId"] isEqual:v[@"activeClaim"][@"claimId"]] && ClaimCurrent(v[@"activeClaim"], b));
    C(!Z(v[@"registeredScope"]) &&
      Eq(v[@"registeredScope"], Select(b, @"debugSessionId,moduleId,namespace")));
  }
  if (!Z(v[@"outcome"])) {
    id q = v[@"outcome"];
    Ex(q, @"kind,claimId,at");
    C(In(q[@"kind"], Outcomes) && In(v[@"state"], Terminal) && !Z(v[@"activeClaim"]) &&
      [q[@"claimId"] isEqual:v[@"activeClaim"][@"claimId"]]);
    N(q[@"at"]);
    if ([q[@"kind"] isEqual:@"module-ready"])
      C(!Z(v[@"executionBoundary"]));
  }
  NSString *state = v[@"state"];
  if ([state isEqual:@"pending"])
    C(Z(v[@"sourceClaim"]) && Z(v[@"logicalAttemptId"]) && Z(v[@"outcome"]));
  else if ([state isEqual:@"claimed"])
    C(!Z(v[@"sourceClaim"]) && Z(v[@"logicalAttemptId"]) && Z(v[@"outcome"]));
  else if (!In(state, Terminal))
    C(!Z(v[@"dispatchReceipt"]) && Z(v[@"outcome"]));
  if ([state isEqual:@"dispatched"])
    C(Z(v[@"executionBoundary"]) && Z(v[@"handoffBinding"]));
  if ([state isEqual:@"handoff-persisted"])
    C(!Z(v[@"handoffBinding"]) && In(v[@"handoffBinding"][@"status"], @"registered,eligible") &&
      Z(v[@"executionBoundary"]));
  if ([state isEqual:@"handoff-consumed"])
    C(!Z(v[@"handoffBinding"]) && [v[@"handoffBinding"][@"status"] isEqual:@"handoff-consumed"] &&
      Z(v[@"executionBoundary"]));
  if ([state isEqual:@"execution-boundary"])
    C(!Z(v[@"executionBoundary"]));
  if ([state isEqual:@"acknowledged"])
    C(!Z(v[@"outcome"]));
}
void ValidateRegistry(NSDictionary *v, const Scope &s) {
  FDIC1::ValidScope(s);
  Ex(v,
     @"schemaVersion,version,inboxInstallation,adoptedThrough,records,restoreJournal,attachLineage");
  C(N(v[@"schemaVersion"]) == 1 && [v[@"inboxInstallation"] isEqual:s.installation]);
  N(v[@"version"], 1);
  N(v[@"adoptedThrough"]);
  NSArray *rs = A(v[@"records"]);
  FDIC1::Cap(rs.count <= 128);
  U seq = 0, active = 0;
  NSMutableSet *tokens = [NSMutableSet new];
  for (id x in rs) {
    Record(x, s);
    C(N(x[@"ingressSeq"]) > seq && N(x[@"ingressSeq"]) <= N(v[@"adoptedThrough"]) &&
      ![tokens containsObject:x[@"deliveryToken"]]);
    [tokens addObject:x[@"deliveryToken"]];
    seq = N(x[@"ingressSeq"]);
    if (!In(x[@"state"], Terminal))
      active++;
  }
  FDIC1::Cap(active <= 32);
  if (!Z(v[@"attachLineage"]))
    Lineage(v[@"attachLineage"], s);
  if (!Z(v[@"restoreJournal"])) {
    Journal(v[@"restoreJournal"], s);
    C(!Z(v[@"attachLineage"]));
    id q = v[@"restoreJournal"], l = v[@"attachLineage"];
    C([q[@"bootId"] isEqual:l[@"bootId"]] && [q[@"realmId"] isEqual:l[@"realmId"]] &&
      [q[@"restoreTicket"] isEqual:l[@"firstRestoreTicket"]] &&
      Eq(q[@"sourceIdentity"], l[@"attachedIdentity"]));
  }
  FDIC1::Cap(FDIC1::UTF8(FDIC1::Canonical(v)).length <= FDIC1::MaxPlain);
}
void ValidateProjection(NSDictionary *v, const Scope &s, bool legacy) {
  FDIC1::ValidScope(s);
  NSDictionary *q = Copy(v);
  if (!legacy) {
    Ex(v,
       @"formatVersion,purpose,platform,appId,inboxInstallation,version,nextIngressSeq,timeFloor,records,episodes,projection");
    C(N(v[@"formatVersion"]) == 2 && [v[@"purpose"] isEqual:Purpose]);
    Put(q, @"formatVersion", @1);
    Put(q, @"purpose", @"native-deep-link-ingress-v1");
    [(NSMutableDictionary *)q removeObjectForKey:@"projection"];
    for (id e in A(v[@"records"])) {
      Ex(e,
         @"deliveryToken,ingressSeq,receivedAt,expiresAt,captureBootId,source,episodeId,link,state,envelope");
      if (!Z(e[@"envelope"])) {
        id x = e[@"envelope"];
        Ex(x,
           @"schemaVersion,deliveryToken,inboxInstallation,ingressSeq,captureBootId,receivedAt,expiresAt,source,episodeId,linkDigest");
        C(N(x[@"schemaVersion"]) == 1 && [x[@"inboxInstallation"] isEqual:s.installation] &&
          [x[@"linkDigest"] isEqual:HS(e[@"link"])]);
        C(Eq(
            Select(x,
                   @"deliveryToken,ingressSeq,captureBootId,receivedAt,expiresAt,source,episodeId"),
            Select(
                e,
                @"deliveryToken,ingressSeq,captureBootId,receivedAt,expiresAt,source,episodeId")));
      }
    }
    for (id e in A(q[@"records"]))
      [(NSMutableDictionary *)e removeObjectForKey:@"envelope"];
    if (!Z(v[@"projection"])) {
      id p = v[@"projection"];
      Ex(p, @"deepLinkRegistryVersion,deepLinkRegistryDigest,records");
      N(p[@"deepLinkRegistryVersion"], 1);
      Hex(p[@"deepLinkRegistryDigest"]);
      NSArray *rs = A(p[@"records"]);
      FDIC1::Cap(rs.count <= 128);
      U seq = 0;
      NSMutableSet *tokens = [NSMutableSet new];
      for (id x in rs) {
        Ex(x, @"deliveryToken,ingressSeq,envelopeDigest,state");
        FDIC1::UUID(x[@"deliveryToken"]);
        Hex(x[@"envelopeDigest"]);
        C(In(x[@"state"], States) && N(x[@"ingressSeq"], 1) > seq &&
          ![tokens containsObject:x[@"deliveryToken"]]);
        seq = N(x[@"ingressSeq"]);
        [tokens addObject:x[@"deliveryToken"]];
        NSDictionary *e = nil;
        for (id row in A(v[@"records"]))
          if ([row[@"deliveryToken"] isEqual:x[@"deliveryToken"]])
            e = row;
        C(e != nil && !Z(e[@"envelope"]) && Eq(e[@"ingressSeq"], x[@"ingressSeq"]) &&
          [H(e[@"envelope"]) isEqual:x[@"envelopeDigest"]]);
      }
    }
  }
  FDIC1::Validate(q, s);
  FDIC1::Cap(FDIC1::UTF8(FDIC1::Canonical(v)).length <= FDIC1::MaxPlain);
}
NSDictionary *ParseCandidate(NSData *raw) {
  FDIC1::Cap(raw.length <= FDIC1::MaxPlain);
  NSString *s = [[NSString alloc] initWithData:raw encoding:NSUTF8StringEncoding];
  C(s != nil);
  FDIC1::UTF8(s);
  return O(FDIC1::Parser(s).parse());
}
NSData *CanonicalCandidate(NSDictionary *v) {
  O(v);
  NSData *b = FDIC1::UTF8(FDIC1::Canonical(v));
  FDIC1::Cap(b.length <= FDIC1::MaxPlain);
  return [b copy];
}
NSDictionary *DecodeRegistry(NSData *b, const Scope &s) {
  auto v = ParseCandidate(b);
  ValidateRegistry(v, s);
  C([b isEqual:CanonicalCandidate(v)]);
  return v;
}
NSDictionary *DecodeProjection(NSData *b, const Scope &s) {
  auto v = ParseCandidate(b);
  ValidateProjection(v, s, false);
  C([b isEqual:CanonicalCandidate(v)]);
  return v;
}
NSData *EncodeRegistry(NSDictionary *v, const Scope &s) {
  ValidateRegistry(v, s);
  return CanonicalCandidate(v);
}
NSData *EncodeProjection(NSDictionary *v, const Scope &s) {
  ValidateProjection(v, s, false);
  return CanonicalCandidate(v);
}
static NSDictionary *Projection(NSDictionary *r) {
  NSMutableArray *rs = [NSMutableArray new];
  for (id x in A(r[@"records"]))
    [rs addObject:Select(x, @"deliveryToken,ingressSeq,envelopeDigest,state")];
  return @{
    @"deepLinkRegistryVersion" : r[@"version"],
    @"deepLinkRegistryDigest" : H(r),
    @"records" : rs
  };
}
void ValidateModel(NSDictionary *v, const Scope &s, bool legacy) {
  Ex(v, @"registry,inbox");
  id inbox = v[@"inbox"];
  ValidateProjection(inbox, s, legacy);
  if (Z(v[@"registry"]))
    return;
  id r = v[@"registry"];
  ValidateRegistry(r, s);
  for (id x in A(r[@"records"])) {
    id e = nil;
    for (id row in A(inbox[@"records"]))
      if ([row[@"deliveryToken"] isEqual:x[@"deliveryToken"]])
        e = row;
    C(e && !Z(e[@"envelope"]) && Eq(e[@"ingressSeq"], x[@"ingressSeq"]) &&
      [e[@"captureBootId"] isEqual:x[@"captureBootId"]] && Eq(e[@"expiresAt"], x[@"expiresAt"]) &&
      [H(e[@"envelope"]) isEqual:x[@"envelopeDigest"]]);
    id source = e[@"source"];
    if ([source[@"kind"] isEqual:@"fresh-unbound"])
      C(Z(x[@"sourceIdentity"][@"accountId"]) && N(x[@"sourceIdentity"][@"generation"]) == 0);
    else
      C(Eq(x[@"sourceIdentity"],
           source[[source[@"kind"] isEqual:@"identity"] ? @"identity" : @"sourceIdentity"]));
    if (!Z(x[@"handoffBinding"]))
      C([x[@"handoffBinding"][@"digest"] isEqual:HS(e[@"link"])]);
    for (NSString *k in Keys(@"dispatchReceipt,outcome"))
      if (!Z(x[k]))
        C(N(x[k][@"at"]) >= N(e[@"receivedAt"]) && N(x[k][@"at"]) <= N(inbox[@"timeFloor"]));
  }
  if (!Z(r[@"attachLineage"]))
    C(N(r[@"attachLineage"][@"ingressCutoffSeq"]) < N(inbox[@"nextIngressSeq"]));
  if (!Z(r[@"restoreJournal"])) {
    id q = r[@"restoreJournal"];
    C(N(q[@"beginIngressSeq"]) < N(inbox[@"nextIngressSeq"]) &&
      (Z(q[@"sealedThroughSeq"]) || N(q[@"sealedThroughSeq"]) < N(inbox[@"nextIngressSeq"])));
    for (id tu in A(q[@"adoptable"])) {
      id e = nil, x = nil;
      for (id row in A(inbox[@"records"]))
        if ([row[@"deliveryToken"] isEqual:tu[@"deliveryToken"]])
          e = row;
      for (id row in A(r[@"records"]))
        if ([row[@"deliveryToken"] isEqual:tu[@"deliveryToken"]])
          x = row;
      C(e && !Z(e[@"envelope"]) && Eq(e[@"ingressSeq"], tu[@"ingressSeq"]) &&
        [H(e[@"envelope"]) isEqual:tu[@"envelopeDigest"]]);
      if ([q[@"status"] isEqual:@"pending"]) {
        if (!x)
          C([tu[@"sourceState"] isEqual:@"pending"]);
        else
          C([x[@"state"] isEqual:tu[@"sourceState"]] &&
            Eq(x[@"eligibleIdentity"], q[@"sourceIdentity"]));
      } else
        C(x != nil);
    }
  }
}
static void Why(BOOL ok, NSString *reason = @"INVALID") {
  if (!ok)
    @throw [NSException exceptionWithName:@"C05CandidateDenied" reason:reason userInfo:nil];
}
template <class P> static NSDictionary *Find(NSArray *a, P predicate) {
  for (NSDictionary *v in a)
    if (predicate(v))
      return v;
  return nil;
}
template <class P> static NSArray *Filter(NSArray *a, P predicate) {
  NSMutableArray *r = [NSMutableArray new];
  for (NSDictionary *v in a)
    if (predicate(v))
      [r addObject:v];
  return r;
}
static void Append(NSDictionary *v, NSString *k, id x) {
  [(NSMutableArray *)A(v[k]) addObject:x];
}
static NSDictionary *FindToken(NSArray *a, id token) {
  return Find(a, [&](id x) { return [x[@"deliveryToken"] isEqual:token]; });
}
static NSArray *SortedRecords(NSArray *a) {
  return [a sortedArrayUsingComparator:^NSComparisonResult(id x, id y) {
    U m = N(x[@"ingressSeq"]), n = N(y[@"ingressSeq"]);
    return m < n ? NSOrderedAscending : m > n ? NSOrderedDescending : NSOrderedSame;
  }];
}
static NSString *LegacyId(id v) {
  NSString *t = T(v);
  C(t.length > 0 && t.length <= 256);
  for (NSUInteger i = 0; i < t.length; i++) {
    unichar c = [t characterAtIndex:i];
    C(c >= 32 && c != 127);
  }
  FDIC1::UTF8(t);
  return t;
}
static void LegacyIdentity(id v, const Scope &s) {
  Ex(v, @"installation,appId,environment,accountId,generation");
  for (NSString *k in Keys(@"installation,appId,environment"))
    LegacyId(v[k]);
  C([v[@"appId"] isEqual:s.appId] && In(v[@"environment"], @"development,staging,production"));
  if (!Z(v[@"accountId"]))
    LegacyId(v[@"accountId"]);
  N(v[@"generation"]);
}
static void LegacyScope(id v) {
  for (NSString *k in Keys(@"debugSessionId,moduleId"))
    FDIC1::Match(v[k], @"^[A-Za-z0-9][A-Za-z0-9._-]*$");
  C([v[@"namespace"]
        isEqual:[NSString stringWithFormat:@"debug/%@/%@", v[@"debugSessionId"], v[@"moduleId"]]] &&
    T(v[@"namespace"]).length <= 256);
}
static void LegacyHandoff(id v) {
  Ex(v, @"link,digest,expiresAt");
  NSString *l = T(v[@"link"]);
  C(l.length > 0 && l.length <= 16384 && [l hasPrefix:@"foundation-debug://session?url="]);
  for (NSUInteger i = 0; i < l.length; i++) {
    unichar x = [l characterAtIndex:i];
    C(x >= 32 && x != 127);
  }
  FDIC1::UTF8(l);
  C([v[@"digest"] isEqual:HS(l)]);
  N(v[@"expiresAt"], 1);
}
static void DebugBindings(id v) {
  NSArray *bs = A(v[@"resourceBindings"]);
  FDIC1::Cap(bs.count <= 16384);
  NSString *prev = @"";
  for (id b in bs) {
    DeliveryScope(b);
    NSString *key = [NSString stringWithFormat:@"%@%C%@%C%@", b[@"moduleId"], 0,
                                               b[@"debugSessionId"], 0, b[@"namespace"]];
    C([key compare:prev options:NSLiteralSearch] == NSOrderedDescending);
    prev = key;
  }
}
static void Debug(id v, const Scope &s) {
  Ex(v, @"registry,resourceBindings");
  DebugBindings(v);
  if (Z(v[@"registry"]))
    return;
  id r = O(v[@"registry"]);
  Ex(r, @"schemaVersion,records,handoffEscrow");
  C(N(r[@"schemaVersion"]) == 2);
  NSArray *rs = A(r[@"records"]);
  FDIC1::Cap(rs.count <= 256);
  NSMutableSet *identities = [NSMutableSet new], *spaces = [NSMutableSet new],
               *stages = [NSMutableSet new], *repairs = [NSMutableSet new];
  NSMutableDictionary *owners = [NSMutableDictionary new];
  for (id row in rs) {
    Ex(row, @"identity,status,sessions");
    LegacyIdentity(row[@"identity"], s);
    NSString *ik = FDIC1::Canonical(row[@"identity"]);
    C(![identities containsObject:ik] && In(row[@"status"], @"prepared,retiring,completed"));
    [identities addObject:ik];
    NSArray *qs = A(row[@"sessions"]);
    FDIC1::Cap(qs.count <= 64);
    NSMutableSet *sessions = [NSMutableSet new];
    for (id q in qs) {
      Ex(q,
         @"debugSessionId,moduleId,namespace,owner,creatorRealmId,executionRealmId,stages,repairs,handoff");
      LegacyScope(q);
      C(![sessions containsObject:q[@"debugSessionId"]]);
      [sessions addObject:q[@"debugSessionId"]];
      Ex(q[@"owner"], @"moduleId,sessionId");
      LegacyId(q[@"owner"][@"moduleId"]);
      LegacyId(q[@"owner"][@"sessionId"]);
      if (![row[@"status"] isEqual:@"completed"]) {
        C(![spaces containsObject:q[@"namespace"]]);
        [spaces addObject:q[@"namespace"]];
        NSString *own = FDIC1::Canonical(q[@"owner"]);
        C(owners[own] == nil || [owners[own] isEqual:ik]);
        owners[own] = ik;
      }
      LegacyId(q[@"creatorRealmId"]);
      if (!Z(q[@"executionRealmId"]))
        LegacyId(q[@"executionRealmId"]);
      NSArray *st = A(q[@"stages"]), *rp = A(q[@"repairs"]);
      FDIC1::Cap(st.count <= 256 && rp.count <= 256);
      for (NSString *x in st) {
        C(T(x).length <= 256);
        FDIC1::Match(x, @"^staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*$");
        C(![stages containsObject:x]);
        [stages addObject:x];
      }
      for (id x in rp) {
        Ex(x, @"journal,stage,target,quarantine");
        NSString *j = T(x[@"journal"]);
        FDIC1::Match(j, @"^journals/debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*\\.json$");
        C(j.length <= 256 && ![repairs containsObject:j]);
        [repairs addObject:j];
        C([st containsObject:x[@"stage"]]);
        NSString *name = [[j substringFromIndex:9] stringByDeletingPathExtension];
        C([x[@"quarantine"] isEqual:[@"quarantine/" stringByAppendingString:name]] &&
          T(x[@"quarantine"]).length <= 256);
        NSString *prefix = [NSString stringWithFormat:@"installed/%@/", q[@"namespace"]];
        C([T(x[@"target"]) hasPrefix:prefix]);
        Hex([T(x[@"target"]) substringFromIndex:prefix.length]);
      }
      if (!Z(q[@"handoff"]))
        LegacyHandoff(q[@"handoff"]);
    }
  }
  if (!Z(r[@"handoffEscrow"])) {
    id e = r[@"handoffEscrow"];
    Ex(e,
       @"sourceIdentity,targetGeneration,restoreTicket,eligibleIdentity,debugSessionId,moduleId,namespace,link,digest,expiresAt");
    LegacyIdentity(e[@"sourceIdentity"], s);
    N(e[@"targetGeneration"]);
    LegacyId(e[@"restoreTicket"]);
    if (!Z(e[@"eligibleIdentity"]))
      LegacyIdentity(e[@"eligibleIdentity"], s);
    LegacyScope(e);
    LegacyHandoff(Select(e, @"link,digest,expiresAt"));
  }
}
static void Facts(id v, const Scope &s) {
  Ex(v,
     @"tag,current,effectiveNow,claimantFenceEvidence,nativeAdmissionEvidence,debugContext,floorEvidence");
  C([v[@"tag"] isEqual:@"SYNTHETIC_MODEL_ONLY"]);
  N(v[@"effectiveNow"]);
  if (!Z(v[@"current"]))
    Current(v[@"current"], s);
  if (!Z(v[@"claimantFenceEvidence"])) {
    id e = v[@"claimantFenceEvidence"];
    Ex(e, @"previousFence,currentFence");
    for (id f in @[ O(e[@"previousFence"]), O(e[@"currentFence"]) ]) {
      Ex(f, @"installation,bootId,realmId,environment,generation,revision");
      for (NSString *k in Keys(@"installation,bootId,realmId"))
        FDIC1::Id(f[k]);
      C(In(f[@"environment"], @"development,staging,production"));
      N(f[@"generation"]);
      N(f[@"revision"]);
    }
  }
  if (!Z(v[@"nativeAdmissionEvidence"])) {
    id e = v[@"nativeAdmissionEvidence"];
    Ex(e, @"lineage,restoreJournal,envelopeDigests");
    Lineage(e[@"lineage"], s);
    Journal(e[@"restoreJournal"], s);
    NSArray *ts = A(e[@"envelopeDigests"]);
    FDIC1::Cap(ts.count <= 128);
    for (id t in ts)
      Tuple(t);
  }
  if (!Z(v[@"debugContext"]))
    Debug(v[@"debugContext"], s);
  id f = O(v[@"floorEvidence"]);
  if ([f[@"kind"] isEqual:@"present"]) {
    Ex(f, @"kind,version,digest");
    N(f[@"version"], 1);
    Hex(f[@"digest"]);
  } else {
    C(In(f[@"kind"], @"never-created,unknown"));
    Ex(f, @"kind");
  }
}
enum class OperationKind {
  MigrateLegacySlot,
  MigrateInboxProjectionV1,
  CaptureNative,
  RecordAttach,
  BeginFirstRestore,
  AppendTicketBoundIngress,
  CommitFirstRestore,
  RetireTransition,
  ClaimNext,
  ReclaimUndispatchedAfterFirstRestore,
  Consume,
  RegisterDelivery,
  MarkExecuting,
  RegisterHandoff,
  ConsumeHandoff,
  ClearHandoff,
  Ack,
  Expire,
  CollectTerminal,
  CaptureTicketBoundIngress,
  AdoptDurableTicketBoundIngress
};
static OperationKind Operation(id op) {
  NSString *k = T(op[@"kind"]);
  NSArray *names = Keys(
      @"MigrateLegacySlot,MigrateInboxProjectionV1,CaptureNative,RecordAttach,BeginFirstRestore,AppendTicketBoundIngress,CommitFirstRestore,RetireTransition,ClaimNext,ReclaimUndispatchedAfterFirstRestore,Consume,RegisterDelivery,MarkExecuting,RegisterHandoff,ConsumeHandoff,ClearHandoff,Ack,Expire,CollectTerminal,CaptureTicketBoundIngress,AdoptDurableTicketBoundIngress");
  NSArray *fields = @[
    @"inboxInstallation",
    @"",
    @"entry",
    @"lineage",
    @"journal",
    @"entry",
    @"restoreTicket,eligibleIdentity,sealedThroughSeq",
    @"restoreTicket",
    @"newClaimId",
    @"deliveryToken,newClaimId",
    @"deliveryToken,claimId",
    @"deliveryToken,claimId,logicalAttemptId,scope",
    @"deliveryToken,claimId,logicalAttemptId,scope,boundaryId",
    @"deliveryToken,claimId,logicalAttemptId,handoff",
    @"newClaimId",
    @"deliveryToken,claimId,logicalAttemptId,digest",
    @"deliveryToken,claimId,logicalAttemptId,outcome",
    @"deliveryToken",
    @"deliveryToken",
    @"entry",
    @"restoreTicket,tuples"
  ];
  NSUInteger index = [names indexOfObject:k];
  C(index != NSNotFound);
  NSString *tail = fields[index];
  Ex(op, tail.length ? [@"kind," stringByAppendingString:tail] : @"kind");
  return (OperationKind)index;
}
static NSDictionary *SourceOf(id e, id q, id existing) {
  id src = q[@"sourceIdentity"];
  if (existing) {
    Why(In(existing[@"state"], @"pending,claimed") && Eq(existing[@"eligibleIdentity"], src),
        @"INELIGIBLE");
    Why(Stable(existing[@"sourceIdentity"], src), @"INELIGIBLE");
    if (!Z(existing[@"activeClaim"]))
      Why(Stable(existing[@"activeClaim"][@"identity"], src) &&
              N(existing[@"activeClaim"][@"identity"][@"generation"]) <= N(src[@"generation"]),
          @"INELIGIBLE");
    return existing[@"sourceIdentity"];
  }
  id v = e[@"source"];
  if ([v[@"kind"] isEqual:@"fresh-unbound"]) {
    Why(Z(src[@"accountId"]) && N(src[@"generation"]) == 0, @"INELIGIBLE");
    return src;
  }
  if ([v[@"kind"] isEqual:@"identity"]) {
    Why(Eq(v[@"identity"], src), @"INELIGIBLE");
    return v[@"identity"];
  }
  Why([v[@"kind"] isEqual:@"restore-pending"] && Eq(v[@"sourceIdentity"], src) &&
          [v[@"ticket"] isEqual:q[@"restoreTicket"]] &&
          Eq(v[@"targetGeneration"], q[@"targetGeneration"]) &&
          [v[@"ownerBootId"] isEqual:q[@"bootId"]] && [v[@"ownerRealmId"] isEqual:q[@"realmId"]],
      @"RESTORE_PROOF_REQUIRED");
  return v[@"sourceIdentity"];
}
static NSDictionary *Adoption(id e, id record, id q, U now) {
  if (Z(e[@"envelope"]) || ![e[@"state"][@"kind"] isEqual:@"pending"] || N(e[@"expiresAt"]) <= now)
    return nil;
  @try {
    SourceOf(e, q, record);
    return @{
      @"deliveryToken" : e[@"deliveryToken"],
      @"ingressSeq" : e[@"ingressSeq"],
      @"envelopeDigest" : H(e[@"envelope"]),
      @"sourceState" : record ? record[@"state"] : @"pending"
    };
  } @catch (NSException *) {
    return nil;
  }
}
static NSDictionary *PrivateFrom(id c, NSString *claimId) {
  return @{
    @"claimId" : claimId,
    @"owner" : Copy(c[@"owner"]),
    @"identity" : Copy(c[@"identity"]),
    @"fence" : Copy(c[@"fence"])
  };
}
static NSDictionary *NewRecord(id e, id q) {
  return Copy(@{
    @"deliveryToken" : e[@"deliveryToken"],
    @"logicalAttemptId" : NullValue(),
    @"inboxInstallation" : e[@"envelope"][@"inboxInstallation"],
    @"ingressSeq" : e[@"ingressSeq"],
    @"envelopeDigest" : H(e[@"envelope"]),
    @"captureBootId" : e[@"captureBootId"],
    @"sourceIdentity" : Copy(SourceOf(e, q, nil)),
    @"eligibleIdentity" : NullValue(),
    @"state" : @"pending",
    @"sourceClaim" : NullValue(),
    @"activeClaim" : NullValue(),
    @"registeredScope" : NullValue(),
    @"dispatchReceipt" : NullValue(),
    @"executionBoundary" : NullValue(),
    @"handoffBinding" : NullValue(),
    @"outcome" : NullValue(),
    @"expiresAt" : e[@"expiresAt"]
  });
}
static void Terminalize(id r, NSString *kind, U now) {
  if (In(r[@"state"], Terminal))
    return;
  Put(r, @"state", kind);
  if (!Z(r[@"activeClaim"]))
    Put(
        r, @"outcome", @{
          @"kind" : Z(r[@"dispatchReceipt"]) ? @"cancelled" : @"outcome-unknown",
          @"claimId" : r[@"activeClaim"][@"claimId"],
          @"at" : @(now)
        });
  if (!Z(r[@"handoffBinding"]) && In(r[@"handoffBinding"][@"status"], @"registered,eligible"))
    Put(r[@"handoffBinding"], @"status", @"retired");
}
static NSDictionary *DebugSession(id context, id c, id sc, bool required) {
  LegacyScope(sc);
  Why(context != nil && !Z(context[@"registry"]), @"COUPLING_REQUIRED");
  NSArray *rs = A(context[@"registry"][@"records"]);
  id row = Find(rs, [&](id x) { return Eq(x[@"identity"], c[@"identity"]); });
  Why(row && [row[@"status"] isEqual:@"prepared"], @"COUPLING_REQUIRED");
  id hit = Find(A(row[@"sessions"]),
                [&](id x) { return [x[@"debugSessionId"] isEqual:sc[@"debugSessionId"]]; });
  if (hit)
    Why([hit[@"namespace"] isEqual:sc[@"namespace"]] &&
            [hit[@"moduleId"] isEqual:sc[@"moduleId"]] && Eq(hit[@"owner"], c[@"owner"]) &&
            [hit[@"creatorRealmId"] isEqual:c[@"fence"][@"realmId"]],
        @"CONFLICT");
  else {
    Why(!required, @"COUPLING_REQUIRED");
    Why(A(row[@"sessions"]).count < 64, @"CAPACITY");
  }
  for (id other in rs)
    if (![other[@"status"] isEqual:@"completed"])
      for (id q in A(other[@"sessions"]))
        if (q != hit)
          Why(![q[@"namespace"] isEqual:sc[@"namespace"]] &&
                  (!Eq(q[@"owner"], c[@"owner"]) || Eq(other[@"identity"], c[@"identity"])),
              @"CONFLICT");
  return hit;
}
static void ClearMapping(id context, id c, id x, id e) {
  id b = x[@"handoffBinding"], sc = Select(b, @"debugSessionId,moduleId,namespace"),
     q = DebugSession(context, c, sc, true), esc = context[@"registry"][@"handoffEscrow"],
     h = @{@"link" : e[@"link"], @"digest" : b[@"digest"], @"expiresAt" : b[@"expiresAt"]};
  BOOL qMatch = !Z(q[@"handoff"]) && Eq(q[@"handoff"], h);
  if (!Z(q[@"handoff"]))
    Why(qMatch, @"CONFLICT");
  BOOL escMatch = !Z(esc) && !Z(b[@"restoreTicket"]) &&
                  Eq(esc[@"sourceIdentity"], b[@"sourceIdentity"]) &&
                  [esc[@"restoreTicket"] isEqual:b[@"restoreTicket"]] &&
                  Eq(esc[@"targetGeneration"], b[@"targetGeneration"]) &&
                  Eq(esc[@"eligibleIdentity"], b[@"eligibleIdentity"]) &&
                  Eq(Select(esc, @"debugSessionId,moduleId,namespace,digest,expiresAt"),
                     Select(b, @"debugSessionId,moduleId,namespace,digest,expiresAt")) &&
                  [esc[@"link"] isEqual:e[@"link"]];
  if (!Z(esc))
    Why(escMatch, @"CONFLICT");
  if ([b[@"claimId"] isEqual:x[@"activeClaim"][@"claimId"]])
    Why(qMatch || escMatch, @"COUPLING_REQUIRED");
  else
    Why(Z(q[@"handoff"]) && Z(esc), @"CONFLICT");
  if (!Z(x[@"registeredScope"]) && !Eq(x[@"registeredScope"], sc)) {
    id current = DebugSession(context, c, x[@"registeredScope"], true);
    Why(Z(current[@"handoff"]), @"CONFLICT");
  }
}
static NSArray *Parts(id value, const Scope &s, U now, U next) {
  Ex(value, @"record,episode");
  Why(next < FDIC1::Max, @"CAPACITY");
  id e = O(value[@"record"]), ep = O(value[@"episode"]);
  ValidateProjection(
      @{
        @"formatVersion" : @2,
        @"purpose" : Purpose,
        @"platform" : s.platform,
        @"appId" : s.appId,
        @"inboxInstallation" : s.installation,
        @"version" : @1,
        @"nextIngressSeq" : @(next < FDIC1::Max ? next + 1 : FDIC1::Max),
        @"timeFloor" : @(now),
        @"records" : @[ e ],
        @"episodes" : @[ ep ],
        @"projection" : NullValue()
      },
      s, false);
  Why([e[@"state"][@"kind"] isEqual:@"pending"] && !Z(e[@"envelope"]) &&
      N(e[@"ingressSeq"]) == next && N(e[@"receivedAt"]) == now);
  return @[ e, ep ];
}
NSDictionary *CandidatePlan::value() const {
  return @{
    @"kind" : kind,
    @"changed" : @(changed),
    @"after" : after ?: NullValue(),
    @"requiredCoupling" : requiredCoupling,
    @"reason" : reason ?: NullValue()
  };
}

CandidatePlan Plan(NSDictionary *before, NSDictionary *op, NSDictionary *f, const Scope &s) {
  @try {
    FDIC1::ValidScope(s);
    auto kind = Operation(op);
    Facts(f, s);
    ValidateModel(before, s, kind == OperationKind::MigrateInboxProjectionV1);
    id floor = f[@"floorEvidence"];
    if (Z(before[@"registry"])) {
      Why(![floor[@"kind"] isEqual:@"unknown"], @"FLOOR_PROOF_REQUIRED");
      Why([floor[@"kind"] isEqual:@"never-created"], @"FLOOR_MISMATCH");
    } else {
      Why(![floor[@"kind"] isEqual:@"unknown"], @"FLOOR_PROOF_REQUIRED");
      Why([floor[@"kind"] isEqual:@"present"] &&
              Eq(floor[@"version"], before[@"registry"][@"version"]) &&
              [floor[@"digest"] isEqual:H(before[@"registry"])],
          @"FLOOR_MISMATCH");
    }
    NSDictionary *after = Copy(before);
    NSDictionary *inbox = O(after[@"inbox"]);
    NSDictionary *r = Z(after[@"registry"]) ? nil : O(after[@"registry"]);
    U now = std::max(N(inbox[@"timeFloor"]), N(f[@"effectiveNow"]));
    NSString *coupling = @"none";
    auto cur = [&]() -> NSDictionary * {
      Why(!Z(f[@"current"]), @"STALE_CURRENT");
      return O(f[@"current"]);
    };
    auto rg = [&]() -> NSDictionary * {
      Why(r != nil, @"INELIGIBLE");
      return r;
    };
    auto records = [&]() -> NSArray * { return A(rg()[@"records"]); };
    auto entries = [&]() -> NSArray * { return A(inbox[@"records"]); };
    auto find = [&](NSString *token) -> NSDictionary * {
      FDIC1::UUID(token);
      id x = FindToken(records(), token);
      Why(x != nil, @"INELIGIBLE");
      return x;
    };
    auto ingressFor = [&](NSDictionary *x) -> NSDictionary * {
      id e = FindToken(entries(), x[@"deliveryToken"]);
      Why(e && !Z(e[@"envelope"]) && Eq(e[@"ingressSeq"], x[@"ingressSeq"]) &&
              [H(e[@"envelope"]) isEqual:x[@"envelopeDigest"]],
          @"INELIGIBLE");
      return e;
    };
    auto own = [&](NSDictionary *x, NSString *claimId, bool attempt = false) -> NSDictionary * {
      FDIC1::UUID(claimId);
      id c = cur();
      Why(!Z(x[@"activeClaim"]) && [x[@"activeClaim"][@"claimId"] isEqual:claimId] &&
              ClaimCurrent(x[@"activeClaim"], c),
          @"STALE_CURRENT");
      if (attempt)
        Why([op[@"logicalAttemptId"] isEqual:x[@"deliveryToken"]] &&
                [x[@"logicalAttemptId"] isEqual:x[@"deliveryToken"]],
            @"REPLAY");
      return c;
    };
    auto alive = [&](NSDictionary *x) { Why(now < N(x[@"expiresAt"]), @"EXPIRED"); };
    auto proof = [&]() {
      id rr = rg();
      Why(!Z(f[@"nativeAdmissionEvidence"]) && !Z(rr[@"attachLineage"]) &&
              !Z(rr[@"restoreJournal"]),
          @"RESTORE_PROOF_REQUIRED");
      id e = f[@"nativeAdmissionEvidence"];
      Why(Eq(e[@"lineage"], rr[@"attachLineage"]) &&
              Eq(e[@"restoreJournal"], rr[@"restoreJournal"]) &&
              Eq(e[@"envelopeDigests"], rr[@"restoreJournal"][@"adoptable"]),
          @"RESTORE_PROOF_REQUIRED");
    };
    auto dbg = [&]() -> NSDictionary * {
      return Z(f[@"debugContext"]) ? nil : O(f[@"debugContext"]);
    };
    switch (kind) {
    case OperationKind::MigrateLegacySlot: {
      Why(!r && [op[@"inboxInstallation"] isEqual:s.installation], @"FLOOR_MISMATCH");
      r = Copy(@{
        @"schemaVersion" : @1,
        @"version" : @1,
        @"inboxInstallation" : s.installation,
        @"adoptedThrough" : @0,
        @"records" : @[],
        @"restoreJournal" : NullValue(),
        @"attachLineage" : NullValue()
      });
      Put(after, @"registry", r);
      break;
    }
    case OperationKind::MigrateInboxProjectionV1: {
      Put(inbox, @"formatVersion", @2);
      Put(inbox, @"purpose", Purpose);
      Put(inbox, @"projection", NullValue());
      for (id e in entries())
        Put(e, @"envelope", NullValue());
      break;
    }
    case OperationKind::CaptureNative: {
      NSArray *pair = Parts(op[@"entry"], s, now, N(inbox[@"nextIngressSeq"]));
      id e = pair[0], ep = pair[1];
      Why(N(inbox[@"nextIngressSeq"]) < FDIC1::Max, @"CAPACITY");
      Why(!Find(entries(),
                [&](id x) {
                  return [x[@"deliveryToken"] isEqual:e[@"deliveryToken"]] ||
                         [x[@"episodeId"] isEqual:e[@"episodeId"]];
                }),
          @"REPLAY");
      Why(![e[@"source"][@"kind"] isEqual:@"restore-pending"] &&
              (!r || Z(r[@"restoreJournal"]) ||
               ![r[@"restoreJournal"][@"status"] isEqual:@"pending"]),
          @"RESTORE_PROOF_REQUIRED");
      if ([e[@"source"][@"kind"] isEqual:@"identity"])
        Why(Eq(e[@"source"][@"identity"], cur()[@"identity"]), @"STALE_CURRENT");
      else
        Why(Z(f[@"current"]) ||
                (Z(cur()[@"identity"][@"accountId"]) && N(cur()[@"identity"][@"generation"]) == 0),
            @"INELIGIBLE");
      Append(inbox, @"records", Copy(e));
      Append(inbox, @"episodes", Copy(ep));
      Put(inbox, @"nextIngressSeq", @(N(inbox[@"nextIngressSeq"]) + 1));
      break;
    }
    case OperationKind::RecordAttach: {
      rg();
      id l = O(op[@"lineage"]);
      Lineage(l, s);
      id c = cur(), old = Z(r[@"attachLineage"]) ? nil : r[@"attachLineage"];
      if (old && [old[@"bootId"] isEqual:l[@"bootId"]] && [old[@"realmId"] isEqual:l[@"realmId"]]) {
        Why(Eq(old, l), @"CONFLICT");
        break;
      }
      Why(Z(l[@"firstRestoreTicket"]) &&
              N(l[@"ingressCutoffSeq"]) == N(inbox[@"nextIngressSeq"]) - 1 &&
              [l[@"bootId"] isEqual:c[@"fence"][@"bootId"]] &&
              [l[@"realmId"] isEqual:c[@"fence"][@"realmId"]] &&
              Eq(l[@"attachedIdentity"], c[@"identity"]),
          @"STALE_CURRENT");
      if (old) {
        Why(!Z(inbox[@"projection"]) && Eq(inbox[@"projection"], Projection(r)),
            @"RESTORE_PROOF_REQUIRED");
        if (!Z(r[@"restoreJournal"])) {
          id q = r[@"restoreJournal"];
          Why(![q[@"status"] isEqual:@"pending"], @"RESTORE_PROOF_REQUIRED");
          for (id tu in A(q[@"adoptable"])) {
            id x = FindToken(records(), tu[@"deliveryToken"]);
            Why(x && Eq(x[@"ingressSeq"], tu[@"ingressSeq"]) &&
                    [x[@"envelopeDigest"] isEqual:tu[@"envelopeDigest"]] &&
                    ([q[@"status"] isEqual:@"committed"]
                         ? Eq(x[@"eligibleIdentity"], q[@"eligibleIdentity"])
                         : In(x[@"state"], Terminal)),
                @"RESTORE_PROOF_REQUIRED");
          }
          Why(!Find(records(),
                    [&](id x) {
                      return !Z(x[@"handoffBinding"]) &&
                             [x[@"handoffBinding"][@"restoreTicket"] isEqual:q[@"restoreTicket"]] &&
                             In(x[@"handoffBinding"][@"status"], @"registered,eligible");
                    }),
              @"COUPLING_REQUIRED");
        }
      }
      Put(r, @"attachLineage", Copy(l));
      Put(r, @"restoreJournal", NullValue());
      break;
    }
    case OperationKind::BeginFirstRestore: {
      rg();
      id q = O(op[@"journal"]);
      Journal(q, s);
      id c = cur();
      Why(!Z(r[@"attachLineage"]) && Z(r[@"attachLineage"][@"firstRestoreTicket"]) &&
              Z(r[@"restoreJournal"]),
          @"REPLAY");
      id l = r[@"attachLineage"];
      Why([q[@"status"] isEqual:@"pending"] && [q[@"bootId"] isEqual:l[@"bootId"]] &&
              [q[@"realmId"] isEqual:l[@"realmId"]] &&
              [q[@"bootId"] isEqual:c[@"fence"][@"bootId"]] &&
              [q[@"realmId"] isEqual:c[@"fence"][@"realmId"]] &&
              Eq(q[@"sourceIdentity"], l[@"attachedIdentity"]) &&
              Eq(q[@"sourceIdentity"], c[@"identity"]) &&
              N(q[@"beginIngressSeq"]) == N(inbox[@"nextIngressSeq"]) - 1,
          @"RESTORE_PROOF_REQUIRED");
      NSMutableArray *eligible = [NSMutableArray new];
      for (id e in entries()) {
        id t = Adoption(e, FindToken(records(), e[@"deliveryToken"]), q, now);
        if (t)
          [eligible addObject:t];
      }
      Why(Eq(eligible, q[@"adoptable"]), @"RESTORE_PROOF_REQUIRED");
      for (id x in records())
        if (!Z(x[@"handoffBinding"])) {
          id b = x[@"handoffBinding"];
          if ([b[@"status"] isEqual:@"registered"] &&
              Eq(b[@"sourceIdentity"], q[@"sourceIdentity"])) {
            Why(Z(x[@"executionBoundary"]) && Z(x[@"outcome"]) && Z(b[@"restoreTicket"]) &&
                    now < N(b[@"expiresAt"]),
                @"CONFLICT");
            Put(b, @"restoreTicket", q[@"restoreTicket"]);
            Put(b, @"targetGeneration", q[@"targetGeneration"]);
          }
        }
      Put(l, @"firstRestoreTicket", q[@"restoreTicket"]);
      Put(r, @"restoreJournal", Copy(q));
      coupling = @"transition";
      break;
    }
    case OperationKind::AppendTicketBoundIngress: {
      rg();
      proof();
      id q = r[@"restoreJournal"];
      Why([q[@"status"] isEqual:@"pending"], @"REPLAY");
      id c = cur();
      Why([c[@"fence"][@"bootId"] isEqual:q[@"bootId"]] &&
              [c[@"fence"][@"realmId"] isEqual:q[@"realmId"]] &&
              Eq(c[@"identity"], q[@"sourceIdentity"]),
          @"STALE_CURRENT");
      NSArray *pair = Parts(op[@"entry"], s, now, N(inbox[@"nextIngressSeq"]));
      id e = pair[0], ep = pair[1];
      Why(N(inbox[@"nextIngressSeq"]) < FDIC1::Max, @"CAPACITY");
      Why([e[@"source"][@"kind"] isEqual:@"restore-pending"], @"RESTORE_PROOF_REQUIRED");
      SourceOf(e, q, nil);
      Why(!Find(entries(),
                [&](id x) {
                  return [x[@"deliveryToken"] isEqual:e[@"deliveryToken"]] ||
                         [x[@"episodeId"] isEqual:e[@"episodeId"]];
                }),
          @"REPLAY");
      Append(inbox, @"records", Copy(e));
      Append(inbox, @"episodes", Copy(ep));
      Put(inbox, @"nextIngressSeq", @(N(inbox[@"nextIngressSeq"]) + 1));
      Append(q, @"adoptable", @{
        @"deliveryToken" : e[@"deliveryToken"],
        @"ingressSeq" : e[@"ingressSeq"],
        @"envelopeDigest" : H(e[@"envelope"]),
        @"sourceState" : @"pending"
      });
      coupling = @"transition";
      break;
    }
    // Split capture/adoption stays pure. No durable/native authority is constructed.
    case OperationKind::CaptureTicketBoundIngress: {
      rg();
      proof();
      id q = r[@"restoreJournal"];
      Why([q[@"status"] isEqual:@"pending"], @"REPLAY");
      id c = cur();
      Why([c[@"fence"][@"bootId"] isEqual:q[@"bootId"]] &&
              [c[@"fence"][@"realmId"] isEqual:q[@"realmId"]] &&
              Eq(c[@"identity"], q[@"sourceIdentity"]),
          @"STALE_CURRENT");
      auto pair = Parts(op[@"entry"], s, now, N(inbox[@"nextIngressSeq"]));
      id e = pair[0];
      Why([e[@"source"][@"kind"] isEqual:@"restore-pending"], @"RESTORE_PROOF_REQUIRED");
      SourceOf(e, q, nil);
      Why(!Find(entries(),
                [&](id x) {
                  return [x[@"deliveryToken"] isEqual:e[@"deliveryToken"]] ||
                         [x[@"episodeId"] isEqual:e[@"episodeId"]];
                }),
          @"REPLAY");
      Append(inbox, @"records", Copy(e));
      Append(inbox, @"episodes", Copy(pair[1]));
      Put(inbox, @"nextIngressSeq", @(N(inbox[@"nextIngressSeq"]) + 1));
      coupling = @"transition";
      break;
    }
    case OperationKind::AdoptDurableTicketBoundIngress: {
      rg();
      proof();
      id q = r[@"restoreJournal"];
      Why([q[@"status"] isEqual:@"pending"], @"REPLAY");
      FDIC1::Id(op[@"restoreTicket"]);
      Why([op[@"restoreTicket"] isEqual:q[@"restoreTicket"]], @"RESTORE_PROOF_REQUIRED");
      id c = cur();
      Why([c[@"fence"][@"bootId"] isEqual:q[@"bootId"]] &&
              [c[@"fence"][@"realmId"] isEqual:q[@"realmId"]] &&
              Eq(c[@"identity"], q[@"sourceIdentity"]),
          @"STALE_CURRENT");
      NSArray *requested = A(op[@"tuples"]);
      C(requested.count > 0);
      FDIC1::Cap(requested.count <= 128);
      NSMutableSet *tokens = [NSMutableSet new];
      U previous = 0;
      NSMutableArray *additions = [NSMutableArray new];
      NSArray *existing = A(q[@"adoptable"]);
      for (id t in requested) {
        Ex(t, @"deliveryToken,ingressSeq,envelopeDigest");
        FDIC1::UUID(t[@"deliveryToken"]);
        Hex(t[@"envelopeDigest"]);
        U seq = N(t[@"ingressSeq"], 1);
        C(seq > previous && ![tokens containsObject:t[@"deliveryToken"]]);
        previous = seq;
        [tokens addObject:t[@"deliveryToken"]];
        id e = FindToken(entries(), t[@"deliveryToken"]);
        Why(e != nil, @"RESTORE_PROOF_REQUIRED");
        Why(!Z(e[@"envelope"]) && Eq(e[@"ingressSeq"], t[@"ingressSeq"]) &&
                [H(e[@"envelope"]) isEqual:t[@"envelopeDigest"]] &&
                seq > N(q[@"beginIngressSeq"]) && seq < N(inbox[@"nextIngressSeq"]),
            @"RESTORE_PROOF_REQUIRED");
        Why([e[@"state"][@"kind"] isEqual:@"pending"] && N(e[@"expiresAt"]) > now, @"EXPIRED");
        Why(!FindToken(records(), t[@"deliveryToken"]), @"REPLAY");
        Why([e[@"source"][@"kind"] isEqual:@"restore-pending"], @"RESTORE_PROOF_REQUIRED");
        SourceOf(e, q, nil);
        id full = @{
          @"deliveryToken" : t[@"deliveryToken"],
          @"ingressSeq" : t[@"ingressSeq"],
          @"envelopeDigest" : t[@"envelopeDigest"],
          @"sourceState" : @"pending"
        };
        id old = FindToken(existing, t[@"deliveryToken"]);
        if (old)
          Why(Eq(old, full), @"CONFLICT");
        else
          [additions addObject:full];
      }
      id source = @{
        @"kind" : @"restore-pending",
        @"sourceIdentity" : q[@"sourceIdentity"],
        @"ticket" : q[@"restoreTicket"],
        @"targetGeneration" : q[@"targetGeneration"],
        @"ownerBootId" : q[@"bootId"],
        @"ownerRealmId" : q[@"realmId"]
      };
      for (id e in entries())
        if (!Z(e[@"envelope"]) && N(e[@"ingressSeq"]) > N(q[@"beginIngressSeq"]) &&
            [e[@"state"][@"kind"] isEqual:@"pending"] && N(e[@"expiresAt"]) > now &&
            Eq(e[@"source"], source) && !FindToken(records(), e[@"deliveryToken"]) &&
            !FindToken(existing, e[@"deliveryToken"]))
          Why([tokens containsObject:e[@"deliveryToken"]], @"RESTORE_PROOF_REQUIRED");
      if (additions.count) {
        FDIC1::Cap(existing.count + additions.count <= 128);
        Put(q, @"adoptable", SortedRecords([existing arrayByAddingObjectsFromArray:additions]));
      }
      coupling = @"transition";
      break;
    }
    case OperationKind::CommitFirstRestore: {
      rg();
      proof();
      id q = r[@"restoreJournal"], l = r[@"attachLineage"], c = cur(),
         eligible = O(op[@"eligibleIdentity"]);
      Identity(eligible, s);
      Why([q[@"status"] isEqual:@"pending"] && [q[@"restoreTicket"] isEqual:op[@"restoreTicket"]] &&
              [l[@"firstRestoreTicket"] isEqual:q[@"restoreTicket"]] &&
              [l[@"bootId"] isEqual:q[@"bootId"]] && [l[@"realmId"] isEqual:q[@"realmId"]],
          @"RESTORE_PROOF_REQUIRED");
      Why(Continuous(q[@"sourceIdentity"], eligible) && Eq(c[@"identity"], eligible) &&
              [c[@"fence"][@"bootId"] isEqual:q[@"bootId"]] &&
              [c[@"fence"][@"realmId"] isEqual:q[@"realmId"]] &&
              Eq(c[@"fence"][@"generation"], q[@"targetGeneration"]),
          @"INELIGIBLE");
      Why(N(op[@"sealedThroughSeq"]) == N(inbox[@"nextIngressSeq"]) - 1, @"RESTORE_PROOF_REQUIRED");
      NSMutableArray *all = [NSMutableArray new];
      for (id e in entries()) {
        id t = Adoption(e, FindToken(records(), e[@"deliveryToken"]), q, now);
        if (t)
          [all addObject:t];
      }
      Why(Eq(all, q[@"adoptable"]), @"RESTORE_PROOF_REQUIRED");
      for (id tu in A(q[@"adoptable"])) {
        id e = FindToken(entries(), tu[@"deliveryToken"]),
           x = FindToken(records(), tu[@"deliveryToken"]);
        SourceOf(e, q, x);
        if (!x) {
          x = NewRecord(e, q);
          Append(r, @"records", x);
        }
        Put(x, @"eligibleIdentity", Copy(eligible));
      }
      Put(r, @"records", SortedRecords(records()));
      Put(q, @"status", @"committed");
      Put(q, @"sealedThroughSeq", op[@"sealedThroughSeq"]);
      Put(q, @"eligibleIdentity", Copy(eligible));
      Put(r, @"adoptedThrough", @(std::max(N(r[@"adoptedThrough"]), N(op[@"sealedThroughSeq"]))));
      for (id x in records())
        if (!Z(x[@"handoffBinding"])) {
          id b = x[@"handoffBinding"];
          if ([b[@"restoreTicket"] isEqual:q[@"restoreTicket"]] &&
              [b[@"status"] isEqual:@"registered"]) {
            Why(Continuous(b[@"sourceIdentity"], eligible) && Z(x[@"executionBoundary"]) &&
                    Z(x[@"outcome"]),
                @"CONFLICT");
            Put(b, @"eligibleIdentity", Copy(eligible));
            Put(b, @"status", @"eligible");
          }
        }
      coupling = @"transition";
      break;
    }
    case OperationKind::RetireTransition: {
      rg();
      proof();
      id q = r[@"restoreJournal"];
      Why([q[@"status"] isEqual:@"pending"] && [q[@"restoreTicket"] isEqual:op[@"restoreTicket"]] &&
              [r[@"attachLineage"][@"firstRestoreTicket"] isEqual:op[@"restoreTicket"]],
          @"RESTORE_PROOF_REQUIRED");
      Put(q, @"status", @"retired");
      Put(q, @"sealedThroughSeq", @(N(inbox[@"nextIngressSeq"]) - 1));
      Put(q, @"eligibleIdentity", NullValue());
      for (id tu in A(q[@"adoptable"])) {
        id e = FindToken(entries(), tu[@"deliveryToken"]);
        Why(e && !Z(e[@"envelope"]) && [H(e[@"envelope"]) isEqual:tu[@"envelopeDigest"]] &&
                Eq(e[@"ingressSeq"], tu[@"ingressSeq"]),
            @"RESTORE_PROOF_REQUIRED");
        id x = FindToken(records(), tu[@"deliveryToken"]);
        if (!x) {
          x = NewRecord(e, q);
          Append(r, @"records", x);
        }
        Terminalize(x, @"retired", now);
        if ([e[@"state"][@"kind"] isEqual:@"pending"])
          Put(e, @"state", @{@"kind" : @"retired", @"at" : @(now)});
      }
      Put(r, @"records", SortedRecords(records()));
      Put(r, @"adoptedThrough", @(std::max(N(r[@"adoptedThrough"]), N(q[@"sealedThroughSeq"]))));
      for (id x in records())
        if (!Z(x[@"handoffBinding"]) &&
            [x[@"handoffBinding"][@"restoreTicket"] isEqual:q[@"restoreTicket"]] &&
            In(x[@"handoffBinding"][@"status"], @"registered,eligible"))
          Terminalize(x, @"retired", now);
      coupling = @"transition";
      break;
    }
    case OperationKind::ClaimNext: {
      rg();
      id c = cur();
      NSString *claimId = FDIC1::UUID(op[@"newClaimId"]);
      id old = Find(records(), [&](id x) {
        return [x[@"state"] isEqual:@"claimed"] && !Z(x[@"activeClaim"]) &&
               [x[@"activeClaim"][@"claimId"] isEqual:claimId] &&
               ClaimCurrent(x[@"activeClaim"], c);
      });
      if (old)
        break;
      id x = Find(records(), [&](id x) {
        return [x[@"state"] isEqual:@"pending"] && Eq(x[@"eligibleIdentity"], c[@"identity"]) &&
               N(x[@"expiresAt"]) > now;
      });
      Why(x != nil, @"INELIGIBLE");
      ingressFor(x);
      Why(!Find(records(),
                [&](id y) {
                  return (!Z(y[@"activeClaim"]) &&
                          [y[@"activeClaim"][@"claimId"] isEqual:claimId]) ||
                         (!Z(y[@"sourceClaim"]) && [y[@"sourceClaim"][@"claimId"] isEqual:claimId]);
                }),
          @"REPLAY");
      Put(x, @"sourceClaim", PrivateFrom(c, claimId));
      Put(x, @"activeClaim", Copy(x[@"sourceClaim"]));
      Put(x, @"state", @"claimed");
      break;
    }
    case OperationKind::ReclaimUndispatchedAfterFirstRestore: {
      id x = find(T(op[@"deliveryToken"])), e = ingressFor(x), c = cur();
      NSString *newId = FDIC1::UUID(op[@"newClaimId"]);
      alive(x);
      Why([x[@"state"] isEqual:@"claimed"] && !Z(x[@"activeClaim"]) && !Z(x[@"sourceClaim"]) &&
              Z(x[@"logicalAttemptId"]) && Z(x[@"dispatchReceipt"]) && Z(x[@"executionBoundary"]) &&
              Z(x[@"handoffBinding"]),
          @"REPLAY");
      if ([x[@"activeClaim"][@"claimId"] isEqual:newId] && ClaimCurrent(x[@"activeClaim"], c))
        break;
      proof();
      id q = r[@"restoreJournal"], l = r[@"attachLineage"];
      Why([q[@"status"] isEqual:@"committed"] && !Z(q[@"sealedThroughSeq"]) &&
              N(q[@"sealedThroughSeq"]) >= N(e[@"ingressSeq"]) &&
              [q[@"restoreTicket"] isEqual:l[@"firstRestoreTicket"]] &&
              [q[@"bootId"] isEqual:l[@"bootId"]] && [q[@"realmId"] isEqual:l[@"realmId"]] &&
              [q[@"bootId"] isEqual:c[@"fence"][@"bootId"]] &&
              [q[@"realmId"] isEqual:c[@"fence"][@"realmId"]] &&
              Eq(q[@"targetGeneration"], c[@"identity"][@"generation"]) &&
              Eq(q[@"targetGeneration"], c[@"fence"][@"generation"]) &&
              Eq(q[@"eligibleIdentity"], c[@"identity"]) &&
              Eq(x[@"eligibleIdentity"], c[@"identity"]) &&
              Continuous(q[@"sourceIdentity"], q[@"eligibleIdentity"]) &&
              Stable(x[@"sourceIdentity"], q[@"sourceIdentity"]),
          @"RESTORE_PROOF_REQUIRED");
      Why(Find(A(q[@"adoptable"]),
               [&](id t) {
                 return [t[@"deliveryToken"] isEqual:x[@"deliveryToken"]] &&
                        Eq(t[@"ingressSeq"], x[@"ingressSeq"]) &&
                        [t[@"envelopeDigest"] isEqual:x[@"envelopeDigest"]] &&
                        [t[@"sourceState"] isEqual:@"claimed"];
               }) != nil,
          @"RESTORE_PROOF_REQUIRED");
      Why(!Z(f[@"claimantFenceEvidence"]), @"RESTORE_PROOF_REQUIRED");
      id ev = f[@"claimantFenceEvidence"];
      Why(Eq(ev[@"previousFence"], x[@"activeClaim"][@"fence"]) &&
              Eq(ev[@"currentFence"], c[@"fence"]),
          @"RESTORE_PROOF_REQUIRED");
      id old = ev[@"previousFence"], nf = ev[@"currentFence"];
      Why([old[@"installation"] isEqual:nf[@"installation"]] &&
              [old[@"environment"] isEqual:nf[@"environment"]] &&
              (!Eq(old[@"bootId"], nf[@"bootId"]) || !Eq(old[@"realmId"], nf[@"realmId"]) ||
               !Eq(old[@"generation"], nf[@"generation"])),
          @"CLAIMANT_ALIVE");
      Why(Stable(x[@"activeClaim"][@"identity"], q[@"sourceIdentity"]) &&
              N(x[@"activeClaim"][@"identity"][@"generation"]) <=
                  N(q[@"sourceIdentity"][@"generation"]),
          @"INELIGIBLE");
      Why(!Find(records(),
                [&](id y) {
                  return (!Z(y[@"sourceClaim"]) && [y[@"sourceClaim"][@"claimId"] isEqual:newId]) ||
                         (!Z(y[@"activeClaim"]) && [y[@"activeClaim"][@"claimId"] isEqual:newId]);
                }),
          @"REPLAY");
      Put(x, @"activeClaim", PrivateFrom(c, newId));
      break;
    }
    case OperationKind::Consume: {
      id x = find(T(op[@"deliveryToken"]));
      own(x, T(op[@"claimId"]));
      alive(x);
      if (!Z(x[@"dispatchReceipt"]))
        break;
      Why([x[@"state"] isEqual:@"claimed"] && Z(x[@"logicalAttemptId"]), @"REPLAY");
      Put(x, @"logicalAttemptId", x[@"deliveryToken"]);
      Put(
          x, @"dispatchReceipt", @{
            @"logicalAttemptId" : x[@"deliveryToken"],
            @"claimId" : x[@"activeClaim"][@"claimId"],
            @"at" : @(now)
          });
      Put(x, @"state", @"dispatched");
      break;
    }
    case OperationKind::RegisterDelivery: {
      id x = find(T(op[@"deliveryToken"])), c = own(x, T(op[@"claimId"]), true),
         sc = O(op[@"scope"]);
      alive(x);
      DeliveryScope(sc);
      Why(In(x[@"state"], @"dispatched,handoff-consumed") && Z(x[@"outcome"]) &&
              Z(x[@"executionBoundary"]),
          @"REPLAY");
      DebugSession(dbg(), c, sc, false);
      if (!Z(x[@"registeredScope"]))
        Why(Eq(x[@"registeredScope"], sc), @"CONFLICT");
      else {
        Put(x, @"registeredScope", Copy(sc));
        coupling = @"register";
      }
      break;
    }
    case OperationKind::MarkExecuting: {
      id x = find(T(op[@"deliveryToken"])), c = own(x, T(op[@"claimId"]), true),
         sc = O(op[@"scope"]);
      alive(x);
      DeliveryScope(sc);
      FDIC1::UUID(op[@"boundaryId"]);
      Why(!Z(x[@"registeredScope"]) && Eq(sc, x[@"registeredScope"]) && Z(x[@"outcome"]),
          @"COUPLING_REQUIRED");
      id ds = DebugSession(dbg(), c, sc, true);
      if (!Z(x[@"executionBoundary"]))
        break;
      Why(Z(x[@"handoffBinding"]) || [x[@"handoffBinding"][@"status"] isEqual:@"handoff-consumed"],
          @"REPLAY");
      Why(!Find(records(),
                [&](id y) {
                  return y != x && !Z(y[@"executionBoundary"]) &&
                         [y[@"executionBoundary"][@"fence"][@"realmId"]
                             isEqual:c[@"fence"][@"realmId"]];
                }),
          @"CONFLICT");
      for (id row in A(dbg()[@"registry"][@"records"]))
        for (id q in A(row[@"sessions"]))
          Why(q == ds || ![q[@"executionRealmId"] isEqual:c[@"fence"][@"realmId"]], @"CONFLICT");
      Why(Z(ds[@"executionRealmId"]), @"CONFLICT");
      id b = Copy(c);
      for (NSString *k in Keys(@"debugSessionId,moduleId,namespace"))
        Put(b, k, sc[k]);
      Put(b, @"deliveryToken", x[@"deliveryToken"]);
      Put(b, @"claimId", x[@"activeClaim"][@"claimId"]);
      Put(b, @"logicalAttemptId", x[@"deliveryToken"]);
      Put(b, @"boundaryId", op[@"boundaryId"]);
      Put(x, @"executionBoundary", b);
      Put(x, @"state", @"execution-boundary");
      coupling = @"mark";
      break;
    }
    case OperationKind::RegisterHandoff: {
      id x = find(T(op[@"deliveryToken"])), c = own(x, T(op[@"claimId"]), true),
         v = O(op[@"handoff"]);
      alive(x);
      Ex(v, @"debugSessionId,moduleId,namespace,link,digest,expiresAt");
      DeliveryScope(Select(v, @"debugSessionId,moduleId,namespace"));
      Why(In(x[@"state"], @"dispatched,handoff-persisted") && !Z(x[@"registeredScope"]) &&
              Eq(Select(v, @"debugSessionId,moduleId,namespace"), x[@"registeredScope"]) &&
              Z(x[@"outcome"]) && Z(x[@"executionBoundary"]),
          @"REPLAY");
      id e = ingressFor(x);
      Why([v[@"link"] isEqual:e[@"link"]] && [v[@"digest"] isEqual:HS(e[@"link"])] &&
          N(v[@"expiresAt"], 1) <= N(x[@"expiresAt"]) && N(v[@"expiresAt"]) > now &&
          N(v[@"expiresAt"]) - now <= FDIC1::MaxTTL);
      DebugSession(dbg(), c, x[@"registeredScope"], true);
      if (!Z(x[@"handoffBinding"])) {
        id b = x[@"handoffBinding"];
        Why([b[@"status"] isEqual:@"registered"] && Z(b[@"restoreTicket"]) &&
                [b[@"digest"] isEqual:v[@"digest"]] && Eq(b[@"expiresAt"], v[@"expiresAt"]),
            @"REPLAY");
        break;
      }
      Why(!Find(records(),
                [&](id y) {
                  return y != x && !Z(y[@"handoffBinding"]) &&
                         In(y[@"handoffBinding"][@"status"], @"registered,eligible");
                }),
          @"CONFLICT");
      id b = Select(x[@"registeredScope"], @"debugSessionId,moduleId,namespace");
      Put(b, @"deliveryToken", x[@"deliveryToken"]);
      Put(b, @"logicalAttemptId", x[@"deliveryToken"]);
      Put(b, @"claimId", x[@"activeClaim"][@"claimId"]);
      Put(b, @"sourceIdentity", Copy(c[@"identity"]));
      Put(b, @"digest", v[@"digest"]);
      Put(b, @"expiresAt", v[@"expiresAt"]);
      for (NSString *k in Keys(@"restoreTicket,targetGeneration,eligibleIdentity"))
        Put(b, k, NullValue());
      Put(b, @"status", @"registered");
      Put(x, @"handoffBinding", b);
      Put(x, @"state", @"handoff-persisted");
      coupling = @"register-handoff";
      break;
    }
    case OperationKind::ConsumeHandoff: {
      rg();
      id c = cur();
      NSString *newId = FDIC1::UUID(op[@"newClaimId"]);
      NSArray *eligible = Filter(records(), [&](id x) {
        return !Z(x[@"handoffBinding"]) && [x[@"handoffBinding"][@"status"] isEqual:@"eligible"] &&
               Eq(x[@"handoffBinding"][@"eligibleIdentity"], c[@"identity"]);
      });
      if (eligible.count == 0) {
        Why(Find(records(),
                 [&](id x) {
                   return !Z(x[@"handoffBinding"]) &&
                          [x[@"handoffBinding"][@"status"] isEqual:@"handoff-consumed"] &&
                          Stable(x[@"handoffBinding"][@"eligibleIdentity"], c[@"identity"]) &&
                          N(x[@"handoffBinding"][@"eligibleIdentity"][@"generation"]) <=
                              N(c[@"identity"][@"generation"]);
                 }) != nil,
            @"INELIGIBLE");
        break;
      }
      Why(eligible.count == 1, @"CONFLICT");
      id x = eligible[0], b = x[@"handoffBinding"];
      alive(x);
      Why(N(b[@"expiresAt"]) > now && Z(x[@"outcome"]) && Z(x[@"executionBoundary"]) &&
              !Z(x[@"dispatchReceipt"]),
          @"EXPIRED");
      proof();
      id q = r[@"restoreJournal"], l = r[@"attachLineage"];
      Why([q[@"status"] isEqual:@"committed"] &&
              [q[@"restoreTicket"] isEqual:b[@"restoreTicket"]] &&
              [l[@"firstRestoreTicket"] isEqual:b[@"restoreTicket"]] &&
              Eq(q[@"targetGeneration"], b[@"targetGeneration"]) &&
              [q[@"bootId"] isEqual:c[@"fence"][@"bootId"]] &&
              [q[@"realmId"] isEqual:c[@"fence"][@"realmId"]] &&
              Eq(q[@"eligibleIdentity"], c[@"identity"]) &&
              Continuous(b[@"sourceIdentity"], c[@"identity"]),
          @"RESTORE_PROOF_REQUIRED");
      DebugSession(dbg(), c, Select(b, @"debugSessionId,moduleId,namespace"), false);
      Why(!Z(dbg()[@"registry"][@"handoffEscrow"]), @"COUPLING_REQUIRED");
      id esc = dbg()[@"registry"][@"handoffEscrow"], e = ingressFor(x);
      Why([esc[@"restoreTicket"] isEqual:b[@"restoreTicket"]] &&
              Eq(esc[@"sourceIdentity"], b[@"sourceIdentity"]) &&
              Eq(esc[@"eligibleIdentity"], c[@"identity"]) &&
              Eq(esc[@"targetGeneration"], b[@"targetGeneration"]) &&
              Eq(Select(esc, @"debugSessionId,moduleId,namespace,digest,expiresAt"),
                 Select(b, @"debugSessionId,moduleId,namespace,digest,expiresAt")) &&
              [esc[@"link"] isEqual:e[@"link"]] && [esc[@"digest"] isEqual:HS(e[@"link"])],
          @"COUPLING_REQUIRED");
      Why(!Find(records(),
                [&](id y) {
                  return (!Z(y[@"sourceClaim"]) && [y[@"sourceClaim"][@"claimId"] isEqual:newId]) ||
                         (!Z(y[@"activeClaim"]) && [y[@"activeClaim"][@"claimId"] isEqual:newId]);
                }),
          @"REPLAY");
      Put(x, @"activeClaim", PrivateFrom(c, newId));
      Put(x, @"eligibleIdentity", Copy(c[@"identity"]));
      Put(x, @"registeredScope", NullValue());
      Put(x, @"state", @"handoff-consumed");
      Put(b, @"status", @"handoff-consumed");
      coupling = @"consume-handoff";
      break;
    }
    case OperationKind::ClearHandoff: {
      id x = find(T(op[@"deliveryToken"])), c = own(x, T(op[@"claimId"]), true);
      Hex(op[@"digest"]);
      Why(!Z(x[@"handoffBinding"]) && [x[@"handoffBinding"][@"digest"] isEqual:op[@"digest"]],
          @"CONFLICT");
      id b = x[@"handoffBinding"];
      if (!Z(x[@"outcome"])) {
        Why([x[@"outcome"][@"kind"] isEqual:@"cancelled"] && [b[@"status"] isEqual:@"cancelled"],
            @"CONFLICT");
        break;
      }
      Why(In(b[@"status"], @"registered,eligible,handoff-consumed"), @"COUPLING_REQUIRED");
      ClearMapping(dbg(), c, x, ingressFor(x));
      Put(b, @"status", @"cancelled");
      Put(
          x, @"outcome",
          @{@"kind" : @"cancelled",
            @"claimId" : x[@"activeClaim"][@"claimId"],
            @"at" : @(now)});
      Put(x, @"state", @"acknowledged");
      coupling = @"clear";
      break;
    }
    case OperationKind::Ack: {
      id x = find(T(op[@"deliveryToken"]));
      own(x, T(op[@"claimId"]), true);
      Why(In(op[@"outcome"], Outcomes));
      if (!Z(x[@"outcome"])) {
        Why([x[@"outcome"][@"kind"] isEqual:op[@"outcome"]] &&
                [x[@"outcome"][@"claimId"] isEqual:op[@"claimId"]],
            @"CONFLICT");
        break;
      }
      if ([op[@"outcome"] isEqual:@"module-ready"])
        Why(!Z(x[@"executionBoundary"]) &&
                [x[@"executionBoundary"][@"claimId"] isEqual:op[@"claimId"]],
            @"CONFLICT");
      Why(Z(x[@"handoffBinding"]) || !In(x[@"handoffBinding"][@"status"], @"registered,eligible"),
          @"COUPLING_REQUIRED");
      Put(x, @"outcome", @{@"kind" : op[@"outcome"], @"claimId" : op[@"claimId"], @"at" : @(now)});
      Put(x, @"state", @"acknowledged");
      break;
    }
    case OperationKind::Expire: {
      rg();
      NSString *token = FDIC1::UUID(op[@"deliveryToken"]);
      id e = FindToken(entries(), token);
      Why(e != nil, @"INELIGIBLE");
      Why(now >= N(e[@"expiresAt"]), @"EXPIRED");
      id x = FindToken(records(), token);
      if (x)
        Terminalize(x, @"expired", now);
      if ([e[@"state"][@"kind"] isEqual:@"pending"])
        Put(e, @"state", @{@"kind" : @"expired", @"at" : @(now)});
      break;
    }
    case OperationKind::CollectTerminal: {
      NSString *token = FDIC1::UUID(op[@"deliveryToken"]);
      id e = FindToken(entries(), token);
      Why(e && now >= N(e[@"expiresAt"]), @"EXPIRED");
      id x = r ? FindToken(A(r[@"records"]), token) : nil;
      Why(![e[@"state"][@"kind"] isEqual:@"pending"] && (!x || In(x[@"state"], Terminal)),
          @"INELIGIBLE");
      if (!r) {
        Why(Z(e[@"envelope"]), @"INELIGIBLE");
        Why(Z(inbox[@"projection"]), @"COUPLING_REQUIRED");
      }
      if (r && !Z(r[@"restoreJournal"])) {
        id q = r[@"restoreJournal"];
        if (FindToken(A(q[@"adoptable"]), token)) {
          Why(![q[@"status"] isEqual:@"pending"], @"COUPLING_REQUIRED");
          Put(q, @"adoptable", Filter(A(q[@"adoptable"]), [&](id t) {
                return ![t[@"deliveryToken"] isEqual:token];
              }));
        }
      }
      if (!x)
        Why(Z(inbox[@"projection"]) || !FindToken(A(inbox[@"projection"][@"records"]), token),
            @"COUPLING_REQUIRED");
      id d = dbg();
      Why(d != nil, @"COUPLING_REQUIRED");
      id dr = Z(d[@"registry"]) ? nil : d[@"registry"];
      if (!r) {
        BOOL noSessions = true;
        if (dr)
          for (id row in A(dr[@"records"]))
            if (A(row[@"sessions"]).count != 0)
              noSessions = false;
        Why(A(d[@"resourceBindings"]).count == 0 &&
                (!dr || (Z(dr[@"handoffEscrow"]) && noSessions)),
            @"COUPLING_REQUIRED");
      }
      if (x) {
        NSMutableArray *scopes = [NSMutableArray new];
        for (NSString *k in Keys(@"registeredScope,handoffBinding"))
          if (!Z(x[k]))
            [scopes addObject:x[k]];
        if (scopes.count)
          Why(dr != nil, @"COUPLING_REQUIRED");
        for (id sc in scopes) {
          Why(!Find(A(d[@"resourceBindings"]),
                    [&](id b) { return [b[@"namespace"] isEqual:sc[@"namespace"]]; }),
              @"COUPLING_REQUIRED");
          for (id row in A(dr[@"records"]))
            Why(!Find(A(row[@"sessions"]),
                      [&](id q) { return [q[@"namespace"] isEqual:sc[@"namespace"]]; }),
                @"COUPLING_REQUIRED");
        }
        Why(!dr || Z(dr[@"handoffEscrow"]) ||
                !Find(scopes,
                      [&](id sc) {
                        return [sc[@"namespace"] isEqual:dr[@"handoffEscrow"][@"namespace"]];
                      }),
            @"COUPLING_REQUIRED");
        Put(r, @"records", Filter(A(r[@"records"]), [&](id y) { return y != x; }));
      }
      Put(inbox, @"records", Filter(entries(), [&](id y) { return y != e; }));
      Put(inbox, @"episodes", Filter(A(inbox[@"episodes"]), [&](id y) {
            return ![y[@"episodeId"] isEqual:e[@"episodeId"]];
          }));
      break;
    }
    }
    BOOL regChanged = !Eq(before[@"registry"], after[@"registry"]);
    if (regChanged) {
      rg();
      if (!Z(before[@"registry"])) {
        Why(N(before[@"registry"][@"version"]) < FDIC1::Max, @"CAPACITY");
        Put(r, @"version", @(N(before[@"registry"][@"version"]) + 1));
      }
      Put(inbox, @"projection", Projection(r));
    }
    if (!Eq(before[@"inbox"], inbox)) {
      Why(N(before[@"inbox"][@"version"]) < FDIC1::Max, @"CAPACITY");
      Put(inbox, @"version", @(N(before[@"inbox"][@"version"]) + 1));
      Put(inbox, @"timeFloor", @(now));
    }
    ValidateModel(after, s, false);
    BOOL changed = !Eq(before, after);
    return {@"candidate-plan", (bool)changed, after, changed ? coupling : @"none", nil};
  } @catch (NSException *e) {
    NSString *reason = [e.name isEqual:@"C05CandidateDenied"] ? e.reason
                       : [e.reason isEqual:@"E_CAPACITY"]     ? @"CAPACITY"
                                                              : @"INVALID";
    return {@"denied", false, nil, @"none", reason};
  }
}
CandidatePlan ValidateRegistrySuccessor(NSDictionary *before, NSDictionary *after, NSDictionary *op,
                                        NSDictionary *f, const Scope &s) {
  auto p = Plan(before, op, f, s);
  C([p.kind isEqual:@"candidate-plan"] && Eq(p.after[@"registry"], after));
  return p;
}
CandidatePlan ValidateProjectionSuccessor(NSDictionary *before, NSDictionary *after,
                                          NSDictionary *op, NSDictionary *f, const Scope &s) {
  auto p = Plan(before, op, f, s);
  C([p.kind isEqual:@"candidate-plan"] && Eq(p.after[@"inbox"], after));
  return p;
}

CandidatePlan CaptureTicketBoundIngress(NSDictionary *before, NSDictionary *entry,
                                        NSDictionary *facts, const Scope &s) {
  return Plan(before, @{@"kind" : @"CaptureTicketBoundIngress", @"entry" : entry}, facts, s);
}
CandidatePlan AdoptDurableTicketBoundIngress(NSDictionary *before, NSString *restoreTicket,
                                             NSArray *tuples, NSDictionary *facts, const Scope &s) {
  return Plan(before, @{
    @"kind" : @"AdoptDurableTicketBoundIngress",
    @"restoreTicket" : restoreTicket,
    @"tuples" : tuples
  },
              facts, s);
}

}
