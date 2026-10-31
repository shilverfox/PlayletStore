#pragma once
#import <Foundation/Foundation.h>
#import "FoundationDeepLinkInboxCodecV1.h"

// Pure candidate codec/planner only. No key, IO, Session, bridge, capability,
// native Current/Received/Grant or production authority is constructed here.
namespace FDISC2 {
using Scope = FDIC1::Scope;
struct CandidatePlan {
  NSString *kind;
  bool changed;
  NSDictionary *after;
  NSString *requiredCoupling;
  NSString *reason;
  NSDictionary *value() const;
};
CandidatePlan Plan(NSDictionary *model,NSDictionary *operationData,NSDictionary *syntheticFacts,const Scope &scope);
CandidatePlan ValidateRegistrySuccessor(NSDictionary *model,NSDictionary *afterRegistry,NSDictionary *operationData,NSDictionary *syntheticFacts,const Scope &scope);
CandidatePlan ValidateProjectionSuccessor(NSDictionary *model,NSDictionary *afterInbox,NSDictionary *operationData,NSDictionary *syntheticFacts,const Scope &scope);
void ValidateRegistry(NSDictionary *value,const Scope &scope);
void ValidateProjection(NSDictionary *value,const Scope &scope,bool legacy=false);
void ValidateModel(NSDictionary *value,const Scope &scope,bool legacy=false);
NSDictionary *DecodeRegistry(NSData *raw,const Scope &scope);
NSDictionary *DecodeProjection(NSData *raw,const Scope &scope);
NSData *EncodeRegistry(NSDictionary *value,const Scope &scope);
NSData *EncodeProjection(NSDictionary *value,const Scope &scope);
// Exact internal synthetic-model operations only; neither returns a native lease/grant.
CandidatePlan CaptureTicketBoundIngress(NSDictionary *before,NSDictionary *entry,NSDictionary *syntheticFacts,const Scope &scope);
CandidatePlan AdoptDurableTicketBoundIngress(NSDictionary *before,NSString *restoreTicket,NSArray *tuples,NSDictionary *syntheticFacts,const Scope &scope);
NSDictionary *ParseCandidate(NSData *raw);
NSData *CanonicalCandidate(NSDictionary *value);
}
