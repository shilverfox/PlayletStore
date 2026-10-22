#pragma once
#import "FoundationDeepLinkInboxCodecV1.h"
// Pure scope/structure. This is not an OS observation or Session owner lease.
namespace FSDLF1 {
struct Scope final {
 NSString *const appId, *const sessionInstallation, *const inboxInstallation;
 Scope(NSString *a,NSString *s,NSString *i):appId([a copy]),sessionInstallation([s copy]),inboxInstallation([i copy]){}
};
void ValidateScope(const Scope &s);
NSData *EnrollmentPayload(const Scope &s,NSString *enrollmentId,NSString *initialDLRDigest);
NSString *Namespace(const Scope &s);
// Structural helpers shared only by new pure commit TU; none performs IO.
namespace detail {
NSData *Bytes(NSData *raw);
NSData *Canonical(id value,NSUInteger limit);
NSDictionary *Parse(NSData *raw,NSUInteger limit);
NSString *Hash(NSData *raw);
NSString *Hex(id value);
id Binding(id value);
void Vector(NSArray *rows,NSString *beforeHash,NSString *candidateHash,NSDictionary *enrollment,NSDictionary *projection);
}
}
