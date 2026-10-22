#pragma once
#import "FoundationDeepLinkInboxJournalV1.h"
#import "FoundationDeepLinkInboxStorePreparedCryptoV2.h"
#import "FoundationDeepLinkInboxStoreCodecV2.h"
// Existing-material complete V2 ingress Journal, never Session/Current/parent authority.
namespace FDISJ2 {
using Error=FDIJ3::Error;using ErrorCode=FDIJ3::ErrorCode;using Status=FDIJ3::Status;
class JournalObservation final {
 const FDIC1::Scope scope_;const Status status_;
 NSData *__strong canonical_;NSString *__strong hash_;
 JournalObservation(const FDIC1::Scope&s,Status status,NSData*c,NSString*h):scope_(s.appId,s.installation,s.platform),status_(status),canonical_([NSData dataWithBytes:c.bytes length:c.length]),hash_([h copy]){}
 friend struct FDIH3::detail::Access;
public:
 JournalObservation(const JournalObservation&)=delete;JournalObservation&operator=(const JournalObservation&)=delete;
 Status status()const;NSData *canonicalBytes()const;NSDictionary *ledger()const;uint64_t version()const;NSString *frameHash()const;NSString *description()const;
};
class Journal final {
 std::shared_ptr<FDIH3::HeadWriter> writer_;
 explicit Journal(std::shared_ptr<FDIH3::HeadWriter> w):writer_(std::move(w)){}
public:
 static std::shared_ptr<Journal> ForCurrentApp();
 std::shared_ptr<const JournalObservation> migrateExisting()const;
 std::shared_ptr<const JournalObservation> recoverExisting()const;
 std::shared_ptr<const JournalObservation> commitSuccessor(NSDictionary *)const;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
 static std::shared_ptr<Journal> Synthetic(NSString *,NSString *,FDIO2::Keychain::CopyPort,FDIO2::Keychain::AddPort,FDIO2::Keychain::RandomPort,FDIO2::Keychain::DeletePort,std::shared_ptr<FDIF1::TestConfig> = {});
#endif
};
}
