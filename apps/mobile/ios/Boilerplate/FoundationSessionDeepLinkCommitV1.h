#pragma once
#import "FoundationSessionDeepLinkFloorV1.h"
#include <memory>
// New explicit WAL format only; no old FMC1 fallback, IO, factory or OS owner.
namespace FSDLC1 {
static constexpr NSUInteger MaxCipher=1048576,MaxJournal=2097152;
class JournalCandidate;
class ReplayDecision final {
 const bool publish_,enrollment_;
 NSArray *__strong remaining_;
 ReplayDecision(bool publish,bool enrollment,NSArray *remaining);
 friend class JournalCandidate;
public:
 ReplayDecision(const ReplayDecision&)=delete;
 ReplayDecision&operator=(const ReplayDecision&)=delete;
 bool publishRequired()const;
 bool enrollmentRequired()const;
 NSArray *remainingFloors()const;
};
using Decision=std::shared_ptr<const ReplayDecision>;
using Candidate=std::shared_ptr<const JournalCandidate>;
NSData *Seal(NSDictionary *plan,const FSDLF1::Scope &scope,NSData *existing32ByteKey);
Candidate Open(NSData *frame,const FSDLF1::Scope &scope,NSData *existing32ByteKey);
class JournalCandidate final {
 NSData *__strong clear_;
 const FSDLF1::Scope scope_;
 JournalCandidate(NSData *clear,const FSDLF1::Scope &scope);
 friend Candidate Open(NSData*,const FSDLF1::Scope&,NSData*);
public:
 JournalCandidate(const JournalCandidate&)=delete;
 JournalCandidate&operator=(const JournalCandidate&)=delete;
 NSData *canonicalBytes()const;
 NSDictionary *plan()const;
 NSData *candidateCipher()const;
 Decision assess(NSDictionary *untrustedObservation)const;
 NSString *description()const;
};
}
