#import "FoundationDeepLinkInboxStoreJournalV2.h"
namespace FDISJ2 {
Status JournalObservation::status()const{return status_;}
NSData *JournalObservation::canonicalBytes()const{return [NSData dataWithBytes:canonical_.bytes length:canonical_.length];}
NSDictionary *JournalObservation::ledger()const{return FDISC2::DecodeProjection(canonicalBytes(),scope_);}
uint64_t JournalObservation::version()const{return [ledger()[@"version"]unsignedLongLongValue];}
NSString *JournalObservation::frameHash()const{return [hash_ copy];}
NSString *JournalObservation::description()const{return @"StoreJournalObservation(at-physically-closed-operation-not-authority)";}
std::shared_ptr<Journal> Journal::ForCurrentApp(){return std::shared_ptr<Journal>(new Journal(FDIH3::HeadWriter::ForJournal()));}
std::shared_ptr<const JournalObservation> Journal::commitSuccessor(NSDictionary*v)const{return writer_->commitStore(v);}
std::shared_ptr<const JournalObservation> Journal::recoverExisting()const{return writer_->recoverStore();}
std::shared_ptr<const JournalObservation> Journal::migrateExisting()const{return writer_->migrateStore();}
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
std::shared_ptr<Journal> Journal::Synthetic(NSString*h,NSString*a,FDIO2::Keychain::CopyPort c,FDIO2::Keychain::AddPort add,FDIO2::Keychain::RandomPort r,FDIO2::Keychain::DeletePort d,std::shared_ptr<FDIF1::TestConfig> config){return std::shared_ptr<Journal>(new Journal(FDIH3::HeadWriter::SyntheticJournal(h,a,std::move(c),std::move(add),std::move(r),std::move(d),std::move(config))));}
#endif
}
