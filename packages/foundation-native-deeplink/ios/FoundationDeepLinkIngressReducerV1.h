#pragma once
#import "FoundationDeepLinkInboxCodecV1.h"
// Pure native-private decisions. Closed types describe future adapter
// preconditions, never prove a MAC/OS callback/Session identity exists.
namespace FDIR1 {
enum class Code {
  Invalid,
  Capacity,
  ClockRollback,
  AmbiguousRecreation,
  Expired,
  Terminal,
  UnknownEnvelope,
  CounterExhausted
};
class Envelope {
  NSString *platform_, *app_, *install_, *token_, *episode_;
  unsigned long long seq_, received_, expiry_;
  Envelope(const FDIC1::Scope &s, NSString *t, unsigned long long q, NSString *e,
           unsigned long long r, unsigned long long x)
      : platform_([s.platform copy]), app_([s.appId copy]), install_([s.installation copy]),
        token_([t copy]), episode_([e copy]), seq_(q), received_(r), expiry_(x) {}

public:
  // Structure only. MAC/authentication implementation is deliberately absent.
  static Envelope FromNativeAdapter(const FDIC1::Scope &s, NSString *token, unsigned long long seq,
                                    NSString *episode, unsigned long long received,
                                    unsigned long long expiry) {
    FDIC1::ValidScope(s);
    FDIC1::UUID(token);
    FDIC1::UUID(episode);
    FDIC1::Check(seq >= 1 && seq <= FDIC1::Max && received <= FDIC1::Max && expiry <= FDIC1::Max &&
                 expiry > received && expiry - received <= FDIC1::MaxTTL);
    return Envelope(s, token, seq, episode, received, expiry);
  }
  NSString *platform() const { return platform_; }
  NSString *app() const { return app_; }
  NSString *install() const { return install_; }
  NSString *token() const { return token_; }
  NSString *episode() const { return episode_; }
  unsigned long long seq() const { return seq_; }
  unsigned long long received() const { return received_; }
  unsigned long long expiry() const { return expiry_; }
  NSString *Description() const {
    return @"AdapterAuthenticatedReference(private;MAC-not-implemented)";
  }
};
class Evidence {
public:
  enum class Kind {
    ConfirmedOpen,
    RetainedReference,
    ProvisionalLaunch,
    RNReloadSavedLaunch,
    KnownEpisodeWithoutHandle,
    UnauthenticatedReference
  };

private:
  Kind kind_;
  NSString *link_ = nil, *boot_ = nil, *episode_ = nil;
  NSDictionary *source_ = nil;
  Envelope *envelope_ = nullptr;
  explicit Evidence(Kind kind) : kind_(kind) {}

public:
  Evidence(const Evidence &o)
      : kind_(o.kind_), link_(o.link_), boot_(o.boot_), episode_(o.episode_), source_(o.source_),
        envelope_(o.envelope_ ? new Envelope(*o.envelope_) : nullptr) {}
  Evidence &operator=(const Evidence &) = delete;
  ~Evidence() { delete envelope_; }
  static Evidence ConfirmedOpen(NSString *link, NSString *boot, NSString *episode,
                                NSDictionary *source) {
    Evidence e(Kind::ConfirmedOpen);
    e.link_ = [link copy];
    e.boot_ = [boot copy];
    e.episode_ = [episode copy];
    e.source_ = FDIC1::Copy(source);
    return e;
  }
  static Evidence RetainedReference(const Envelope &reference) {
    Evidence e(Kind::RetainedReference);
    e.envelope_ = new Envelope(reference);
    return e;
  }
  static Evidence Ambiguous(Kind kind) {
    FDIC1::Check(kind == Kind::ProvisionalLaunch || kind == Kind::RNReloadSavedLaunch ||
                 kind == Kind::KnownEpisodeWithoutHandle || kind == Kind::UnauthenticatedReference);
    return Evidence(kind);
  }
  Kind kind() const { return kind_; }
  NSString *link() const { return link_; }
  NSString *boot() const { return boot_; }
  NSString *episode() const { return episode_; }
  NSDictionary *source() const { return FDIC1::Copy(source_); }
  const Envelope &reference() const {
    FDIC1::Check(envelope_ != nullptr);
    return *envelope_;
  }
  NSString *Description() const { return @"NativeIngressEvidence(private;adapter-not-wired)"; }
};
class Decision {
public:
  enum class Kind { CreateInstruction, RestoreReference, Blocked };

private:
  Kind kind_;
  Code code_ = Code::Invalid;
  unsigned long long version_ = 0, seq_ = 0, received_ = 0, expiry_ = 0;
  NSString *token_ = nil, *episode_ = nil, *link_ = nil, *boot_ = nil;
  NSDictionary *source_ = nil;
  explicit Decision(Kind kind) : kind_(kind) {}

public:
  static Decision Blocked(Code code) {
    Decision d(Kind::Blocked);
    d.code_ = code;
    return d;
  }
  static Decision Restore(NSString *token, unsigned long long seq, NSString *episode) {
    Decision d(Kind::RestoreReference);
    d.token_ = [token copy];
    d.seq_ = seq;
    d.episode_ = [episode copy];
    return d;
  }
  static Decision Create(unsigned long long version, unsigned long long seq,
                         unsigned long long received, NSString *boot, NSString *episode,
                         NSString *link, NSDictionary *source) {
    Decision d(Kind::CreateInstruction);
    d.version_ = version;
    d.seq_ = seq;
    d.received_ = received;
    d.expiry_ = received + FDIC1::MaxTTL;
    d.boot_ = [boot copy];
    d.episode_ = [episode copy];
    d.link_ = [link copy];
    d.source_ = FDIC1::Copy(source);
    return d;
  }
  Kind kind() const { return kind_; }
  Code code() const { return code_; }
  unsigned long long expectedVersion() const { return version_; }
  unsigned long long seq() const { return seq_; }
  unsigned long long received() const { return received_; }
  unsigned long long expiry() const { return expiry_; }
  NSString *token() const { return token_; }
  NSString *episode() const { return episode_; }
  NSString *boot() const { return boot_; }
  NSString *PrivateLink() const {
    FDIC1::Check(kind_ == Kind::CreateInstruction);
    return [link_ copy];
  }
  NSDictionary *Source() const {
    FDIC1::Check(kind_ == Kind::CreateInstruction);
    return FDIC1::Copy(source_);
  }
  NSString *Description() const {
    return kind_ == Kind::CreateInstruction  ? @"CreateInstruction(private;not-persisted)"
           : kind_ == Kind::RestoreReference ? @"RestoreReference(private;no-consumption-authority)"
                                             : @"Blocked(private-error-code)";
  }
};
static inline Decision Decide(NSDictionary *ledger, const FDIC1::Scope &scope, const Evidence &e,
                              unsigned long long now) {
  @try {
    FDIC1::Sizes size = FDIC1::Validate(ledger, scope);
    FDIC1::Check(now <= FDIC1::Max);
    unsigned long long floor = FDIC1::UInt(ledger[@"timeFloor"]);
    if (now < floor)
      return Decision::Blocked(Code::ClockRollback);
    if (e.kind() == Evidence::Kind::ConfirmedOpen) {
      FDIC1::ValidatePrivateLink(e.link());
      FDIC1::Id(e.boot());
      FDIC1::UUID(e.episode());
      NSDictionary *source = e.source();
      FDIC1::Source(source, scope, e.boot());
      for (NSDictionary *episode in ledger[@"episodes"])
        if ([episode[@"episodeId"] isEqual:e.episode()])
          return Decision::Blocked(Code::Invalid);
      if (size.records >= FDIC1::MaxRecords || size.pending >= FDIC1::MaxPending)
        return Decision::Blocked(Code::Capacity);
      unsigned long long version = FDIC1::UInt(ledger[@"version"], 1),
                         seq = FDIC1::UInt(ledger[@"nextIngressSeq"], 1);
      if (version == FDIC1::Max || seq == FDIC1::Max || now > FDIC1::Max - FDIC1::MaxTTL)
        return Decision::Blocked(Code::CounterExhausted);
      // Future native store must mint token and recheck CAS/exact encoded capacity
      // inside its authority locks. This instruction reserves or persists nothing.
      return Decision::Create(version, seq, now, e.boot(), e.episode(), e.link(), source);
    }
    if (e.kind() != Evidence::Kind::RetainedReference)
      return Decision::Blocked(Code::AmbiguousRecreation);
    const Envelope &a = e.reference();
    if (![a.platform() isEqual:scope.platform] || ![a.app() isEqual:scope.appId] ||
        ![a.install() isEqual:scope.installation])
      return Decision::Blocked(Code::UnknownEnvelope);
    if (a.expiry() <= now)
      return Decision::Blocked(Code::Expired);
    NSDictionary *row = nil;
    for (NSDictionary *r in ledger[@"records"])
      if ([r[@"deliveryToken"] isEqual:a.token()])
        row = r;
    if (!row)
      return Decision::Blocked(Code::UnknownEnvelope);
    if (FDIC1::UInt(row[@"ingressSeq"]) != a.seq() || ![row[@"episodeId"] isEqual:a.episode()] ||
        FDIC1::UInt(row[@"receivedAt"]) != a.received() ||
        FDIC1::UInt(row[@"expiresAt"]) != a.expiry())
      return Decision::Blocked(Code::UnknownEnvelope);
    // Complete codec validation already proved the exact bidirectional episode.
    if (![row[@"state"][@"kind"] isEqual:@"pending"])
      return Decision::Blocked(Code::Terminal);
    return Decision::Restore(row[@"deliveryToken"], FDIC1::UInt(row[@"ingressSeq"]),
                             row[@"episodeId"]);
  } @catch (NSException *error) {
    return Decision::Blocked(
        [error.name isEqual:FDIC1::Error] && [error.reason isEqual:@"E_CAPACITY"] ? Code::Capacity
                                                                                  : Code::Invalid);
  }
}
} // namespace FDIR1
