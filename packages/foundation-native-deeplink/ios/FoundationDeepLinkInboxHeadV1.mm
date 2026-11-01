#import "FoundationDeepLinkInboxHeadV1.h"
#import "FoundationDeepLinkInboxJournalV1.h"
#import "FoundationDeepLinkInboxStoreJournalV2.h"
#import "FoundationDeepLinkInboxNamespaceV1.h"
#import <CommonCrypto/CommonHMAC.h>
#include <thread>
namespace FDIH3 {
namespace {
[[noreturn]] void Fail(ErrorCode c = ErrorCode::Blocked) {
  throw Error(c);
}
void Need(bool b, ErrorCode c = ErrorCode::Blocked) {
  if (!b)
    Fail(c);
}
NSData *Copy(NSData *d) {
  return [NSData dataWithBytes:d.bytes length:d.length];
}
bool Equal(NSData *a, NSData *b) {
  if (!a || !b || a.length != b.length)
    return false;
  uint8_t x = 0;
  for (NSUInteger i = 0; i < a.length; i++)
    x |= ((const uint8_t *)a.bytes)[i] ^ ((const uint8_t *)b.bytes)[i];
  return x == 0;
}
void Put(NSMutableData *out, NSData *b) {
  Need(b.length <= UINT32_MAX);
  uint8_t p[] = {(uint8_t)(b.length >> 24), (uint8_t)(b.length >> 16), (uint8_t)(b.length >> 8),
                 (uint8_t)b.length};
  [out appendBytes:p length:4];
  [out appendData:b];
}
NSString *Account(NSString *app, NSString *installation, const FDIK2::Head &h) {
  return [NSString stringWithFormat:@"%@.head.%@.%llu.%@.%@", FDIO2::Base(app), installation,
                                    (unsigned long long)h.version, h.digest, h.transaction];
}
bool HeadEqual(const FDIK2::Head &h, uint64_t v, NSData *frame, NSString *tx) {
  return h.version == v && [h.digest isEqual:FDIB2::Hash(frame)] && [h.transaction isEqual:tx];
}
}
const char *Error::what() const noexcept {
  switch (code_) {
  case ErrorCode::Blocked:
    return "E_INBOX_HEAD_BLOCKED";
  case ErrorCode::RecoveryRequired:
    return "E_INBOX_RECOVERY_REQUIRED";
  case ErrorCode::Unknown:
    return "E_INBOX_HEAD_UNKNOWN";
  case ErrorCode::Capacity:
    return "E_INBOX_CAPACITY";
  }
  return "E_INBOX_HEAD_BLOCKED";
}
namespace detail {
struct Owner {
  NSString *__strong app, *__strong home;
  std::shared_ptr<FDIBF2::Files> bootstrap;
  std::shared_ptr<FDIO2::Keychain> chain;
  std::shared_ptr<FDIK2::KeyProvider> provider;
  bool synthetic = false;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  std::shared_ptr<FDIF1::TestConfig> fileConfig;
#endif
};
struct Read {
  std::shared_ptr<FDIN3::Parsed> parsed;
  NSMutableDictionary<NSString *, NSData *> *__strong material = [NSMutableDictionary dictionary];
  NSMutableDictionary<NSString *, NSData *> *__strong tags = [NSMutableDictionary dictionary];
};
struct State {
  std::shared_ptr<const Owner> owner;
  std::shared_ptr<FDIBF2::Lease> bootstrap;
  std::shared_ptr<FDIF1::Lease> files;
  FDIC1::Scope scope;
  NSData *__strong binding;
  bool live = true, effectStarted = false, poisoned = false;
  std::thread::id thread = std::this_thread::get_id();
  State(std::shared_ptr<const Owner> o, std::shared_ptr<FDIBF2::Lease> b,
        std::shared_ptr<FDIF1::Lease> f, const FDIC1::Scope &s, NSData *raw)
      : owner(std::move(o)), bootstrap(std::move(b)), files(std::move(f)), scope(s),
        binding(Copy(raw)) {
  }
  void check() const {
    Need(live && !poisoned && thread == std::this_thread::get_id());
    bootstrap->checkpoint();
    files->checkpoint();
    auto inv = bootstrap->inventory();
    Need(inv.present[0] && inv.present[1] && !inv.present[2]);
    Need(Equal(bootstrap->read(FDIBF2::Leaf::Binding), binding));
    Need([files->installationObserved() isEqual:scope.installation]);
  }
};
struct Access {
  static std::shared_ptr<const Owner> native(bool journal = false) {
    auto o = std::make_shared<Owner>();
    o->app = [NSBundle.mainBundle.bundleIdentifier copy];
    FDIC1::App(o->app);
    o->bootstrap =
        journal ? FDIBF2::Files::ForCurrentAppJournalExisting() : FDIBF2::Files::ForCurrentApp();
    o->chain = FDIO2::Keychain::ForCurrentApp();
    o->provider = FDIK2::KeyProvider::ForCurrentApp();
    return o;
  }
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<const Owner>
  synthetic(NSString *home, NSString *app, FDIO2::Keychain::CopyPort copy,
            FDIO2::Keychain::AddPort add, FDIO2::Keychain::RandomPort random,
            FDIO2::Keychain::DeletePort remove, std::shared_ptr<FDIF1::TestConfig> config,
            bool journal = false) {
    auto o = std::make_shared<Owner>();
    FDIC1::App(app);
    o->app = [app copy];
    o->home = [home copy];
    o->synthetic = true;
    o->fileConfig = std::move(config);
    o->bootstrap = journal ? FDIBF2::Files::SyntheticJournalExisting(home, app)
                           : FDIBF2::Files::Synthetic(home, app);
    o->provider = FDIK2::KeyProvider::SyntheticForApp(app, copy);
    o->chain = FDIO2::Keychain::SyntheticForOrdinary(app, std::move(copy), std::move(add),
                                                     std::move(random), std::move(remove));
    return o;
  }
#endif
  static Read read(State &s) {
    s.check();
    Read out;
    out.parsed = FDIN3::Parse(s.owner->app, s.owner->chain->discoverAttributes());
    auto &p = *out.parsed;
    Need(p.installation && [p.installation isEqual:s.scope.installation] && p.complete &&
         p.headReady);
    for (NSString *name in p.attrs) {
      s.check();
      auto loaded = s.owner->chain->loadExact(name, p.attrs[name]);
      out.material[name] = loaded[@"material"];
      NSString *role = [[[name substringFromIndex:FDIO2::Base(s.owner->app).length + 1]
          componentsSeparatedByString:@"."] firstObject];
      if ([role hasPrefix:@"head"]) {
        static const char domain[] = "foundation-deeplink-inbox-head-possession-v1";
        NSMutableData *input = [NSMutableData dataWithBytes:domain length:sizeof(domain)];
        Put(input, [role dataUsingEncoding:NSASCIIStringEncoding]);
        Put(input, [name dataUsingEncoding:NSASCIIStringEncoding]);
        uint8_t mac[32];
        NSData *key = out.material[name];
        Need(key.length == 32);
        CCHmac(kCCHmacAlgSHA256, key.bytes, key.length, input.bytes, input.length, mac);
        out.tags[name] = [NSData dataWithBytes:mac length:32];
      }
    }
    s.check();
    return out;
  }
  static bool same(const Read &a, const Read &b) {
    if (![a.parsed->attrs isEqual:b.parsed->attrs] || a.material.count != b.material.count ||
        a.tags.count != b.tags.count)
      return false;
    for (NSString *n in a.material)
      if (!Equal(a.material[n], b.material[n]))
        return false;
    for (NSString *n in a.tags)
      if (!Equal(a.tags[n], b.tags[n]))
        return false;
    return true;
  }
  static Read stable(State &s) {
    auto a = read(s), b = read(s);
    Need(same(a, b));
    return b;
  }
  static NSData *aes(const State &s, const Read &r) {
    NSData *key = r.material[
        [FDIO2::Base(s.scope.appId) stringByAppendingFormat:@".aes.%@", s.scope.installation]];
    Need(key.length == 32);
    return key;
  }
  static void binding(State &s, const Read &r) {
    auto b = FDIB2::Decode(s.binding, s.scope);
    Need([b->rawHash() isEqual:r.parsed->bound] && [b->rawHash() isEqual:r.parsed->complete]);
    s.owner->provider->openBoundInitial(s.binding);
    Need(same(r, read(s)));
  }
  static void run(const std::shared_ptr<const Owner> &o,
                  const std::function<void(std::shared_ptr<State>)> &work) {
    Need((bool)work);
    auto pre = o->provider->observeExisting();
    Need(pre.phase() == FDIK2::Phase::Completed && pre.inboxInstallation());
    FDIC1::Scope scope(o->app, pre.inboxInstallation(), @"ios");
    std::shared_ptr<State> actual;
    @try {
      try {
        o->bootstrap->lockedExisting([&](std::shared_ptr<FDIBF2::Lease> boot) {
          NSData *raw = boot->read(FDIBF2::Leaf::Binding);
          Need(raw != nil);
          std::shared_ptr<FDIF1::Files> f;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
          if (o->synthetic)
            f = FDIF1::TestAccess::OpenSyntheticExisting(o->home, o->app, scope, o->fileConfig);
          else
#endif
            f = FDIF1::Files::ForCurrentAppExisting(scope);
          f->withExistingLease([&](std::shared_ptr<FDIF1::Lease> lease) {
            auto s = std::make_shared<State>(o, boot, lease, scope, raw);
            actual = s;
            @try {
              try {
                auto r = stable(*s);
                binding(*s, r);
                work(s);
                s->check();
              } catch (...) {
                s->live = false;
                throw;
              }
            } @finally {
              s->live = false;
            }
          });
        });
        if (actual && actual->poisoned)
          Fail(ErrorCode::Unknown);
      } catch (...) {
        if (actual && actual->effectStarted)
          Fail(ErrorCode::Unknown);
        throw;
      }
    } @catch (NSException *e) {
      if (actual && actual->effectStarted)
        Fail(ErrorCode::Unknown);
      @throw e;
    }
  }
  static std::shared_ptr<WriterContext> context(std::shared_ptr<State> s) {
    return std::shared_ptr<WriterContext>(new WriterContext(std::move(s)));
  }
  static bool nonLegacy(NSData *d) {
    if (d.length < 5)
      return false;
    const uint8_t *p = (const uint8_t *)d.bytes;
    return p[0] == 'F' && p[1] == 'D' && p[2] == 'I' && (p[3] == 'B' || p[3] == 'P') && p[4] != 1;
  }
  static void legacyBarrier(State &s) {
    s.check();
    for (auto slot : {FDIF1::Slot::Active, FDIF1::Slot::Prepare, FDIF1::Slot::ActiveTemp,
                      FDIF1::Slot::PrepareTemp}) {
      auto x = s.files->observe(slot);
      if (x.present() && nonLegacy(x.bytes()))
        Fail(ErrorCode::RecoveryRequired);
    }
  }
  static std::shared_ptr<const ExistingCurrentObservation> load(const ExistingLoader &o) {
    std::shared_ptr<const ExistingCurrentObservation> result;
    run(o.owner_, [&](std::shared_ptr<State> s) {
      legacyBarrier(*s);
      auto r = stable(*s);
      auto inv = s->files->inventory();
      Need(inv.present[0]);
      Need(r.parsed->heads.size() == 1 && !inv.present[1] && !inv.present[2] && !inv.present[3],
           ErrorCode::RecoveryRequired);
      auto active = s->files->observe(FDIF1::Slot::Active);
      Need(active.present());
      auto opened = FDIE1::OpenActive(active.bytes(), s->scope, aes(*s, r));
      uint64_t v = [opened->ledger()[@"version"] unsignedLongLongValue];
      Need(r.parsed->heads[0].version == v &&
           [r.parsed->heads[0].digest isEqual:opened->frameHash()]);
      Need(same(r, read(*s)));
      binding(*s, r);
      auto current = s->files->observe(FDIF1::Slot::Active);
      Need(Equal(current.bytes(), active.bytes()));
      auto again = FDIE1::OpenActive(current.bytes(), s->scope, aes(*s, r));
      Need(Equal(opened->canonicalBytes(), again->canonicalBytes()));
      Need(same(r, read(*s)));
      s->check();
      result = std::shared_ptr<const ExistingCurrentObservation>(
          new ExistingCurrentObservation(s->scope, again->canonicalBytes()));
    });
    Need((bool)result);
    return result;
  }
  struct Transaction {
    FDIF1::Observation prepare, active;
    FDIPE3::Candidate candidate;
    Read protectedState;
    bool beforeSingle = false, pair = false, afterSingle = false, activeAfter = false;
    Transaction(FDIF1::Observation p, FDIF1::Observation a)
        : prepare(std::move(p)), active(std::move(a)) {
    }
  };
  static Transaction transaction(State &s, bool journal = false) {
    s.check();
    auto inv = s.files->inventory();
    Need(inv.present[0] && inv.present[1] && !inv.present[3]);
    Transaction t(s.files->observe(FDIF1::Slot::Prepare), s.files->observe(FDIF1::Slot::Active));
    Need(t.prepare.present() && t.active.present());
    t.protectedState = stable(s);
    binding(s, t.protectedState);
    t.candidate = FDIPE3::OpenPrepared(t.prepare.bytes(), s.scope, aes(s, t.protectedState));
    Need(same(t.protectedState, read(s)));
    auto c = t.candidate;
    auto &heads = t.protectedState.parsed->heads;
    auto before = [&](const FDIK2::Head &h) {
      return h.version == c->beforeVersion() && [h.digest isEqual:FDIB2::Hash(c->beforeFrame())];
    };
    auto after = [&](const FDIK2::Head &h) {
      return HeadEqual(h, c->afterVersion(), c->candidateFrame(), c->transactionId());
    };
    t.beforeSingle = heads.size() == 1 && before(heads[0]);
    t.afterSingle = heads.size() == 1 && after(heads[0]);
    t.pair = heads.size() == 2 && before(heads[0]) && after(heads[1]);
    Need(t.beforeSingle || t.afterSingle || t.pair);
    t.activeAfter = Equal(t.active.bytes(), c->candidateFrame());
    Need(t.activeAfter || Equal(t.active.bytes(), c->beforeFrame()));
    Need(!t.beforeSingle || (!t.activeAfter && !inv.present[2]));
    if (inv.present[2]) {
      Need(!t.beforeSingle);
      if (!journal) {
        Need(!t.activeAfter);
        auto temp = s.files->observe(FDIF1::Slot::ActiveTemp);
        Need(Equal(temp.bytes(), c->candidateFrame()));
      }
    }
    // An exact original frame is retained; never reseal or guess transaction id.
    s.files->syncExact(t.prepare);
    s.files->syncParent();
    Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()));
    Need(Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()));
    Need(same(t.protectedState, read(s)));
    return t;
  }
  static void exactDelta(const Read &before, const Read &after, NSString *name, bool added) {
    Need(added ? (before.parsed->attrs[name] == nil && after.parsed->attrs[name] != nil &&
                  after.material.count == before.material.count + 1)
               : (before.parsed->attrs[name] != nil && after.parsed->attrs[name] == nil &&
                  after.material.count + 1 == before.material.count),
         ErrorCode::Unknown);
    const Read &retained = added ? before : after;
    const Read &other = added ? after : before;
    for (NSString *n in retained.material) {
      Need([retained.parsed->attrs[n] isEqual:other.parsed->attrs[n]] &&
               Equal(retained.material[n], other.material[n]),
           ErrorCode::Unknown);
      if (retained.tags[n])
        Need(Equal(retained.tags[n], other.tags[n]), ErrorCode::Unknown);
    }
    if (added)
      Need(after.tags[name].length == 32, ErrorCode::Unknown);
  }
  static void advance(State &s) {
    legacyBarrier(s);
    auto t = transaction(s);
    auto c = t.candidate;
    if (!t.activeAfter && !s.files->inventory().present[2])
      s.files->preflightTemp(FDIF1::TempKind::Active, c->candidateFrame().length);
    if (!t.beforeSingle) {
      s.check();
      return;
    }
    s.bootstrap->preflightOSEffect();
    Need(same(t.protectedState, stable(s)));
    Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()) &&
         Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()));
    // Preserve the same durable formal observation across all intervening
    // namespace reads. Equal bytes in a replacement inode are insufficient.
    s.files->syncExact(t.prepare);
    s.files->syncParent();
    FDIK2::Head after{c->afterVersion(), FDIB2::Hash(c->candidateFrame()), c->transactionId()};
    NSString *name = Account(s.scope.appId, s.scope.installation, after);
    // Any error after native effect begins is unknown. It must never cause
    // reseal/retry/delete; the next owner re-reads actual OS and formal WAL.
    @try {
      try {
        s.check();
        s.effectStarted = true;
        s.owner->chain->appendIndependent(name);
        auto changed = stable(s);
        exactDelta(t.protectedState, changed, name, true);
        Need(changed.parsed->heads.size() == 2 &&
                 HeadEqual(changed.parsed->heads[1], c->afterVersion(), c->candidateFrame(),
                           c->transactionId()),
             ErrorCode::Unknown);
        Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()) &&
                 Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()),
             ErrorCode::Unknown);
        s.check();
      } catch (...) {
        s.poisoned = true;
        Fail(ErrorCode::Unknown);
      }
    } @catch (NSException *) {
      s.poisoned = true;
      Fail(ErrorCode::Unknown);
    }
  }
  static void collect(State &s) {
    legacyBarrier(s);
    auto t = transaction(s);
    auto c = t.candidate;
    Need(t.activeAfter && !s.files->inventory().present[2] && !t.beforeSingle);
    // Actual candidate durability/readback is required before deleting the
    // only predecessor. No caller-provided durable boolean or predicate.
    s.files->syncExact(t.active);
    s.files->syncParent();
    auto active = FDIE1::OpenActive(t.active.bytes(), s.scope, aes(s, t.protectedState));
    Need(Equal(active->canonicalBytes(), c->candidateCanonicalBytes()));
    Need(same(t.protectedState, stable(s)));
    if (t.afterSingle) {
      s.check();
      return;
    }
    NSString *name =
        Account(s.scope.appId, s.scope.installation, t.protectedState.parsed->heads[0]);
    Need(t.protectedState.parsed->heads[0].version == c->beforeVersion());
    s.bootstrap->preflightOSEffect();
    Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()) &&
         Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()));
    s.files->syncExact(t.prepare);
    s.files->syncExact(t.active);
    s.files->syncParent();
    @try {
      try {
        s.check();
        s.effectStarted = true;
        s.owner->chain->removeExactHead(name, t.protectedState.parsed->attrs[name],
                                        t.protectedState.material[name]);
        auto changed = stable(s);
        exactDelta(t.protectedState, changed, name, false);
        Need(changed.parsed->heads.size() == 1 &&
                 HeadEqual(changed.parsed->heads[0], c->afterVersion(), c->candidateFrame(),
                           c->transactionId()),
             ErrorCode::Unknown);
        Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()) &&
                 Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()),
             ErrorCode::Unknown);
        s.check();
      } catch (...) {
        s.poisoned = true;
        Fail(ErrorCode::Unknown);
      }
    } @catch (NSException *) {
      s.poisoned = true;
      Fail(ErrorCode::Unknown);
    }
  }
  struct StoreTransaction {
    FDIF1::Observation prepare, active;
    FDISPE2::Candidate candidate;
    Read protectedState;
    bool beforeSingle = false, pair = false, afterSingle = false, activeAfter = false;
    StoreTransaction(FDIF1::Observation p, FDIF1::Observation a)
        : prepare(std::move(p)), active(std::move(a)) {
    }
  };
  static StoreTransaction storeTransaction(State &s, bool journal = false) {
    s.check();
    auto inv = s.files->inventory();
    Need(inv.present[0] && inv.present[1] && !inv.present[3]);
    StoreTransaction t(s.files->observe(FDIF1::Slot::Prepare),
                       s.files->observe(FDIF1::Slot::Active));
    Need(t.prepare.present() && t.active.present());
    t.protectedState = stable(s);
    binding(s, t.protectedState);
    t.candidate = FDISPE2::OpenPrepared(t.prepare.bytes(), s.scope, aes(s, t.protectedState));
    Need(t.candidate->reference().mode != 2, ErrorCode::RecoveryRequired);
    Need(same(t.protectedState, read(s)));
    auto c = t.candidate;
    auto &heads = t.protectedState.parsed->heads;
    auto before = [&](const FDIK2::Head &h) {
      return h.version == c->beforeVersion() && [h.digest isEqual:FDIB2::Hash(c->beforeFrame())];
    };
    auto after = [&](const FDIK2::Head &h) {
      return HeadEqual(h, c->afterVersion(), c->candidateFrame(), c->transactionId());
    };
    t.beforeSingle = heads.size() == 1 && before(heads[0]);
    t.afterSingle = heads.size() == 1 && after(heads[0]);
    t.pair = heads.size() == 2 && before(heads[0]) && after(heads[1]);
    Need(t.beforeSingle || t.afterSingle || t.pair);
    t.activeAfter = Equal(t.active.bytes(), c->candidateFrame());
    Need(t.activeAfter || Equal(t.active.bytes(), c->beforeFrame()));
    Need(!t.beforeSingle || (!t.activeAfter && !inv.present[2]));
    if (inv.present[2]) {
      Need(!t.beforeSingle);
      if (!journal) {
        Need(!t.activeAfter);
        auto temp = s.files->observe(FDIF1::Slot::ActiveTemp);
        Need(Equal(temp.bytes(), c->candidateFrame()));
      }
    }
    // An exact original frame is retained; never reseal or guess transaction id.
    s.files->syncExact(t.prepare);
    s.files->syncParent();
    Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()));
    Need(Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()));
    Need(same(t.protectedState, read(s)));
    return t;
  }
  static void storeAdvance(State &s) {
    auto t = storeTransaction(s);
    auto c = t.candidate;
    if (!t.activeAfter && !s.files->inventory().present[2])
      s.files->preflightTemp(FDIF1::TempKind::Active, c->candidateFrame().length);
    if (!t.beforeSingle) {
      s.check();
      return;
    }
    s.bootstrap->preflightOSEffect();
    Need(same(t.protectedState, stable(s)));
    Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()) &&
         Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()));
    // Preserve the same durable formal observation across all intervening
    // namespace reads. Equal bytes in a replacement inode are insufficient.
    s.files->syncExact(t.prepare);
    s.files->syncParent();
    FDIK2::Head after{c->afterVersion(), FDIB2::Hash(c->candidateFrame()), c->transactionId()};
    NSString *name = Account(s.scope.appId, s.scope.installation, after);
    // Any error after native effect begins is unknown. It must never cause
    // reseal/retry/delete; the next owner re-reads actual OS and formal WAL.
    @try {
      try {
        s.check();
        s.effectStarted = true;
        s.owner->chain->appendIndependent(name);
        auto changed = stable(s);
        exactDelta(t.protectedState, changed, name, true);
        Need(changed.parsed->heads.size() == 2 &&
                 HeadEqual(changed.parsed->heads[1], c->afterVersion(), c->candidateFrame(),
                           c->transactionId()),
             ErrorCode::Unknown);
        Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()) &&
                 Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()),
             ErrorCode::Unknown);
        s.check();
      } catch (...) {
        s.poisoned = true;
        Fail(ErrorCode::Unknown);
      }
    } @catch (NSException *) {
      s.poisoned = true;
      Fail(ErrorCode::Unknown);
    }
  }
  static void storeCollect(State &s) {
    auto t = storeTransaction(s);
    auto c = t.candidate;
    Need(t.activeAfter && !s.files->inventory().present[2] && !t.beforeSingle);
    // Actual candidate durability/readback is required before deleting the
    // only predecessor. No caller-provided durable boolean or predicate.
    s.files->syncExact(t.active);
    s.files->syncParent();
    auto active = FDISE2::OpenActive(t.active.bytes(), s.scope, aes(s, t.protectedState));
    Need(Equal(active->canonicalBytes(), c->candidateCanonicalBytes()));
    Need(same(t.protectedState, stable(s)));
    if (t.afterSingle) {
      s.check();
      return;
    }
    NSString *name =
        Account(s.scope.appId, s.scope.installation, t.protectedState.parsed->heads[0]);
    Need(t.protectedState.parsed->heads[0].version == c->beforeVersion());
    s.bootstrap->preflightOSEffect();
    Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()) &&
         Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()));
    s.files->syncExact(t.prepare);
    s.files->syncExact(t.active);
    s.files->syncParent();
    @try {
      try {
        s.check();
        s.effectStarted = true;
        s.owner->chain->removeExactHead(name, t.protectedState.parsed->attrs[name],
                                        t.protectedState.material[name]);
        auto changed = stable(s);
        exactDelta(t.protectedState, changed, name, false);
        Need(changed.parsed->heads.size() == 1 &&
                 HeadEqual(changed.parsed->heads[0], c->afterVersion(), c->candidateFrame(),
                           c->transactionId()),
             ErrorCode::Unknown);
        Need(Equal(s.files->observe(FDIF1::Slot::Prepare).bytes(), t.prepare.bytes()) &&
                 Equal(s.files->observe(FDIF1::Slot::Active).bytes(), t.active.bytes()),
             ErrorCode::Unknown);
        s.check();
      } catch (...) {
        s.poisoned = true;
        Fail(ErrorCode::Unknown);
      }
    } @catch (NSException *) {
      s.poisoned = true;
      Fail(ErrorCode::Unknown);
    }
  }
  struct JournalProgress {
    bool observedPair = false, observedW = false, mutation = false, localStable = false,
         finalFailure = false, legacyV2 = false;
  };
  struct JournalValue {
    FDIJ3::Status status = FDIJ3::Status::Stable;
    NSData *__strong canonical = nil;
    NSString *__strong hash = nil;
  };
  [[noreturn]] static void journalFail(FDIJ3::ErrorCode e = FDIJ3::ErrorCode::Blocked) {
    throw FDIJ3::Error(e);
  }
  static void journalMutation(State &s, JournalProgress &p) {
    s.check();
    p.mutation = true;
    s.effectStarted = true;
  }
  struct JournalStable {
    Read protectedState;
    FDIF1::Observation active;
    FDIE1::Candidate opened;
    JournalStable(Read r, FDIF1::Observation a, FDIE1::Candidate o)
        : protectedState(std::move(r)), active(std::move(a)), opened(std::move(o)) {
    }
  };
  static JournalStable journalStable(State &s, JournalProgress &p, bool allowPrepareTemp = false) {
    auto r = stable(s);
    binding(s, r);
    auto inv = s.files->inventory();
    if (inv.present[1]) {
      auto w = s.files->observe(FDIF1::Slot::Prepare);
      if (w.present())
        p.observedW = true;
      journalFail(FDIJ3::ErrorCode::RecoveryRequired);
    }
    if (r.parsed->heads.size() != 1 || inv.present[2] || (!allowPrepareTemp && inv.present[3]))
      journalFail(FDIJ3::ErrorCode::RecoveryRequired);
    auto active = s.files->observe(FDIF1::Slot::Active);
    Need(active.present());
    auto opened = FDIE1::OpenActive(active.bytes(), s.scope, aes(s, r));
    Need(r.parsed->heads[0].version == [opened->ledger()[@"version"] unsignedLongLongValue] &&
         [r.parsed->heads[0].digest isEqual:opened->frameHash()]);
    auto again = FDIE1::OpenActive(active.bytes(), s.scope, aes(s, r));
    Need(Equal(opened->canonicalBytes(), again->canonicalBytes()) && same(r, read(s)));
    Need(Equal(s.files->observe(FDIF1::Slot::Active).bytes(), active.bytes()));
    binding(s, r);
    s.check();
    return JournalStable(std::move(r), active, std::move(opened));
  }
  static JournalValue journalResult(State &s, JournalProgress &p, FDIJ3::Status status) {
    auto final = journalStable(s, p);
    return {status, final.opened->canonicalBytes(), final.opened->frameHash()};
  }
  static JournalValue journalRecover(State &s, JournalProgress &p) {
    s.check();
    auto w = s.files->observe(FDIF1::Slot::Prepare);
    if (!w.present()) {
      auto current = journalStable(s, p, true);
      auto temp = s.files->observe(FDIF1::Slot::PrepareTemp);
      if (!temp.present())
        return journalResult(s, p, FDIJ3::Status::Stable);
      Need(same(current.protectedState, read(s)));
      Need(Equal(s.files->observe(FDIF1::Slot::Active).bytes(), current.active.bytes()));
      // Unprepared scratch is never adopted. Exact same-lease identity/bytes.
      s.files->syncExact(current.active);
      journalMutation(s, p);
      s.files->removeExact(temp);
      s.files->syncParent();
      return journalResult(s, p, FDIJ3::Status::DiscardedUnprepared);
    }
    p.observedW = true;
    s.files->syncExact(w);
    auto t = transaction(s, true);
    auto temp = s.files->observe(FDIF1::Slot::ActiveTemp);
    if (temp.present() && (t.activeAfter || !Equal(temp.bytes(), t.candidate->candidateFrame()))) {
      // Only exact authenticated WAL + actual after head + exact before/after
      // active permits bounded scratch cleanup. Ordinary S3b remains strict.
      Need(!t.beforeSingle && (t.pair || t.afterSingle));
      Need(same(t.protectedState, read(s)));
      s.files->syncExact(w);
      s.files->syncExact(t.active);
      journalMutation(s, p);
      s.files->removeExact(temp);
      s.files->syncParent();
    }
    s.files->syncExact(w);
    journalMutation(s, p);
    advance(s);
    t = transaction(s);
    Need(Equal(t.prepare.bytes(), w.bytes()));
    s.files->syncExact(w);
    if (!t.activeAfter) {
      temp = s.files->observe(FDIF1::Slot::ActiveTemp);
      if (!temp.present()) {
        journalMutation(s, p);
        temp = s.files->writeExclusiveTemp(FDIF1::TempKind::Active, t.candidate->candidateFrame());
      }
      Need(Equal(temp.bytes(), t.candidate->candidateFrame()));
      Need(same(t.protectedState, read(s)));
      s.files->syncExact(w);
      journalMutation(s, p);
      s.files->publishExact(FDIF1::TempKind::Active, temp, t.active);
    }
    s.files->syncExact(w);
    journalMutation(s, p);
    collect(s);
    t = transaction(s);
    Need(t.afterSingle && t.activeAfter && !s.files->inventory().present[2]);
    Need(Equal(t.prepare.bytes(), w.bytes()));
    s.files->syncExact(w);
    s.files->syncExact(t.active);
    s.files->syncParent();
    Need(same(t.protectedState, read(s)));
    journalMutation(s, p);
    s.files->removeExact(w);
    s.files->syncParent();
    auto done = journalResult(s, p, FDIJ3::Status::Committed);
    Need([done.hash isEqual:FDIB2::Hash(t.candidate->candidateFrame())]);
    Need([FDIC1::Decode(done.canonical, s.scope)[@"version"] unsignedLongLongValue] ==
         t.candidate->afterVersion());
    return done;
  }
  static JournalValue journalCommit(State &s, JournalProgress &p, NSDictionary *candidate) {
    auto current = journalStable(s, p);
    p.localStable = true;
    NSData *canonical = nil;
    NSDictionary *frozen = nil;
    @try {
      canonical = FDIC1::Encode(candidate, s.scope);
      frozen = FDIC1::Decode(canonical, s.scope);
      FDIC1::ValidateSuccessor(current.opened->ledger(), frozen, s.scope);
    } @catch (NSException *e) {
      if ([e.name isEqual:FDIC1::Error] && [e.reason isEqual:@"E_CAPACITY"])
        journalFail(FDIJ3::ErrorCode::Capacity);
      if ([e.name isEqual:FDIC1::Error])
        journalFail(FDIJ3::ErrorCode::InvalidRequest);
      @throw e;
    }
    NSUInteger candidateSize = canonical.length + 38;
    NSUInteger preparedSize = FDIPC3::FixedBytes +
                              [s.scope.appId lengthOfBytesUsingEncoding:NSASCIIStringEncoding] +
                              current.active.bytes().length + candidateSize + 38;
    if (current.protectedState.parsed->attrs.count >= 9)
      journalFail(FDIJ3::ErrorCode::Capacity);
    s.files->preflightJournal(preparedSize, candidateSize);
    Need(same(current.protectedState, read(s)));
    Need(Equal(s.files->observe(FDIF1::Slot::Active).bytes(), current.active.bytes()));
    NSData *after = FDIE1::SealActive(frozen, s.scope, aes(s, current.protectedState));
    NSString *tx = NSUUID.UUID.UUIDString.lowercaseString;
    NSData *prepared = FDIPE3::SealPrepared(current.active.bytes(), after, s.scope, tx,
                                            aes(s, current.protectedState));
    Need(after.length == candidateSize && prepared.length == preparedSize);
    auto verified = FDIPE3::OpenPrepared(prepared, s.scope, aes(s, current.protectedState));
    Need(Equal(verified->candidateFrame(), after));
    Need(same(current.protectedState, read(s)));
    // Preserve the original authenticated active inode as well as its bytes.
    s.files->syncExact(current.active);
    auto noW = s.files->observe(FDIF1::Slot::Prepare);
    Need(!noW.present());
    journalMutation(s, p);
    auto tmp = s.files->writeExclusiveTemp(FDIF1::TempKind::Prepare, prepared);
    Need(same(current.protectedState, read(s)));
    s.files->syncExact(current.active);
    journalMutation(s, p);
    s.files->publishExact(FDIF1::TempKind::Prepare, tmp, noW);
    auto done = journalRecover(s, p);
    Need(done.status == FDIJ3::Status::Committed && [done.hash isEqual:FDIB2::Hash(after)]);
    return done;
  }
  struct StoreStable {
    Read protectedState;
    FDIF1::Observation active;
    FDISE2::Candidate opened;
    StoreStable(Read r, FDIF1::Observation a, FDISE2::Candidate o)
        : protectedState(std::move(r)), active(std::move(a)), opened(std::move(o)) {
    }
  };
  static StoreStable storeStable(State &s, JournalProgress &p, bool allowPrepareTemp = false) {
    auto r = stable(s);
    binding(s, r);
    auto inv = s.files->inventory();
    if (inv.present[1]) {
      auto w = s.files->observe(FDIF1::Slot::Prepare);
      if (w.present())
        p.observedW = true;
      journalFail(FDIJ3::ErrorCode::RecoveryRequired);
    }
    if (r.parsed->heads.size() != 1 || inv.present[2] || (!allowPrepareTemp && inv.present[3]))
      journalFail(FDIJ3::ErrorCode::RecoveryRequired);
    auto active = s.files->observe(FDIF1::Slot::Active);
    Need(active.present());
    auto opened = FDISE2::OpenActive(active.bytes(), s.scope, aes(s, r));
    Need(r.parsed->heads[0].version == [opened->ledger()[@"version"] unsignedLongLongValue] &&
         [r.parsed->heads[0].digest isEqual:opened->frameHash()]);
    auto again = FDISE2::OpenActive(active.bytes(), s.scope, aes(s, r));
    Need(Equal(opened->canonicalBytes(), again->canonicalBytes()) && same(r, read(s)));
    Need(Equal(s.files->observe(FDIF1::Slot::Active).bytes(), active.bytes()));
    binding(s, r);
    s.check();
    return StoreStable(std::move(r), active, std::move(opened));
  }
  static JournalValue storeResult(State &s, JournalProgress &p, FDIJ3::Status status) {
    auto final = storeStable(s, p);
    return {status, final.opened->canonicalBytes(), final.opened->frameHash()};
  }
  static JournalValue storeRecover(State &s, JournalProgress &p) {
    s.check();
    auto w = s.files->observe(FDIF1::Slot::Prepare);
    if (!w.present()) {
      auto current = storeStable(s, p, true);
      auto temp = s.files->observe(FDIF1::Slot::PrepareTemp);
      if (!temp.present())
        return storeResult(s, p, FDIJ3::Status::Stable);
      Need(same(current.protectedState, read(s)));
      Need(Equal(s.files->observe(FDIF1::Slot::Active).bytes(), current.active.bytes()));
      // Unprepared scratch is never adopted. Exact same-lease identity/bytes.
      s.files->syncExact(current.active);
      journalMutation(s, p);
      s.files->removeExact(temp);
      s.files->syncParent();
      return storeResult(s, p, FDIJ3::Status::DiscardedUnprepared);
    }
    p.observedW = true;
    s.files->syncExact(w);
    auto t = storeTransaction(s, true);
    auto temp = s.files->observe(FDIF1::Slot::ActiveTemp);
    if (temp.present() && (t.activeAfter || !Equal(temp.bytes(), t.candidate->candidateFrame()))) {
      // Only exact authenticated WAL + actual after head + exact before/after
      // active permits bounded scratch cleanup. Ordinary S3b remains strict.
      Need(!t.beforeSingle && (t.pair || t.afterSingle));
      Need(same(t.protectedState, read(s)));
      s.files->syncExact(w);
      s.files->syncExact(t.active);
      journalMutation(s, p);
      s.files->removeExact(temp);
      s.files->syncParent();
    }
    s.files->syncExact(w);
    journalMutation(s, p);
    storeAdvance(s);
    t = storeTransaction(s);
    Need(Equal(t.prepare.bytes(), w.bytes()));
    s.files->syncExact(w);
    if (!t.activeAfter) {
      temp = s.files->observe(FDIF1::Slot::ActiveTemp);
      if (!temp.present()) {
        journalMutation(s, p);
        temp = s.files->writeExclusiveTemp(FDIF1::TempKind::Active, t.candidate->candidateFrame());
      }
      Need(Equal(temp.bytes(), t.candidate->candidateFrame()));
      Need(same(t.protectedState, read(s)));
      s.files->syncExact(w);
      journalMutation(s, p);
      s.files->publishExact(FDIF1::TempKind::Active, temp, t.active);
    }
    s.files->syncExact(w);
    journalMutation(s, p);
    storeCollect(s);
    t = storeTransaction(s);
    Need(t.afterSingle && t.activeAfter && !s.files->inventory().present[2]);
    Need(Equal(t.prepare.bytes(), w.bytes()));
    s.files->syncExact(w);
    s.files->syncExact(t.active);
    s.files->syncParent();
    Need(same(t.protectedState, read(s)));
    journalMutation(s, p);
    s.files->removeExact(w);
    s.files->syncParent();
    auto done = storeResult(s, p, FDIJ3::Status::Committed);
    Need([done.hash isEqual:FDIB2::Hash(t.candidate->candidateFrame())]);
    Need([FDISC2::DecodeProjection(done.canonical, s.scope)[@"version"] unsignedLongLongValue] ==
         t.candidate->afterVersion());
    return done;
  }
  static JournalValue storeWrite(State &s, JournalProgress &p, NSDictionary *candidate,
                                 const FDIF1::Observation &sourceActive, Read protectedState,
                                 uint8_t mode, const FDIF1::Observation *scratch = nullptr) {
    p.localStable = true;
    Need(sourceActive.present());
    NSData *before = sourceActive.bytes();
    s.files->syncExact(sourceActive);
    NSData *canonical = nil;
    NSDictionary *frozen = nil;
    @try {
      canonical = FDISC2::EncodeProjection(candidate, s.scope);
      frozen = FDISC2::DecodeProjection(canonical, s.scope);
    } @catch (NSException *e) {
      if ([e.name isEqual:FDIC1::Error] && [e.reason isEqual:@"E_CAPACITY"])
        journalFail(FDIJ3::ErrorCode::Capacity);
      if ([e.name isEqual:FDIC1::Error])
        journalFail(FDIJ3::ErrorCode::InvalidRequest);
      @throw e;
    }
    NSUInteger candidateSize = canonical.length + 38;
    NSUInteger preparedSize = FDISPC2::FixedBytes +
                              [s.scope.appId lengthOfBytesUsingEncoding:NSASCIIStringEncoding] +
                              before.length + candidateSize + 38;
    if (protectedState.parsed->attrs.count >= 9)
      journalFail(FDIJ3::ErrorCode::Capacity);
    if (scratch)
      s.files->preflightJournalAfterUnpreparedDiscard(*scratch, preparedSize, candidateSize);
    else
      s.files->preflightJournal(preparedSize, candidateSize);
    Need(same(protectedState, read(s)));
    Need(Equal(s.files->observe(FDIF1::Slot::Active).bytes(), before));
    NSData *after = FDISE2::SealActive(frozen, s.scope, aes(s, protectedState));
    NSString *tx = NSUUID.UUID.UUIDString.lowercaseString;
    NSData *prepared = nil;
    try {
      prepared =
          FDISPE2::SealPrepared(before, after, s.scope, tx, aes(s, protectedState),
                                FDISPC2::Reference(mode, 0, [NSMutableData dataWithLength:32]));
    } catch (const FDISPC2::Error &e) {
      journalFail(e.code() == FDISPC2::ErrorCode::Capacity ? FDIJ3::ErrorCode::Capacity
                                                           : FDIJ3::ErrorCode::InvalidRequest);
    }

    Need(after.length == candidateSize && prepared.length == preparedSize);
    auto verified = FDISPE2::OpenPrepared(prepared, s.scope, aes(s, protectedState));
    Need(Equal(verified->candidateFrame(), after));
    Need(same(protectedState, read(s)));
    // Preserve the original authenticated active inode as well as its bytes.
    s.files->syncExact(sourceActive);
    if (scratch) {
      s.files->preflightJournalAfterUnpreparedDiscard(*scratch, prepared.length, after.length);
      s.files->syncExact(sourceActive);
      journalMutation(s, p);
      s.files->removeExact(*scratch);
      s.files->syncParent();
    }
    s.files->preflightJournal(prepared.length, after.length);
    Need(same(protectedState, read(s)));
    s.files->syncExact(sourceActive);
    auto noW = s.files->observe(FDIF1::Slot::Prepare);
    Need(!noW.present());
    journalMutation(s, p);
    auto tmp = s.files->writeExclusiveTemp(FDIF1::TempKind::Prepare, prepared);
    Need(same(protectedState, read(s)));
    s.files->syncExact(sourceActive);
    journalMutation(s, p);
    s.files->publishExact(FDIF1::TempKind::Prepare, tmp, noW);
    auto done = storeRecover(s, p);
    Need(done.status == FDIJ3::Status::Committed && [done.hash isEqual:FDIB2::Hash(after)]);
    return done;
  }
  static JournalValue storeCommit(State &s, JournalProgress &p, NSDictionary *candidate) {
    auto current = storeStable(s, p);
    return storeWrite(s, p, candidate, current.active, current.protectedState, 0);
  }
  static JournalValue storeMigrate(State &s, JournalProgress &p) {
    s.check();
    auto w = s.files->observe(FDIF1::Slot::Prepare);
    if (w.present()) {
      if (nonLegacy(w.bytes()))
        return storeRecover(s, p);
      Need(w.bytes().length >= 5 && ((const uint8_t *)w.bytes().bytes)[4] == 1);
      journalRecover(s, p);
    }
    auto active = s.files->observe(FDIF1::Slot::Active);
    Need(active.present());
    if (nonLegacy(active.bytes()))
      return storeRecover(s, p);
    Need(active.bytes().length >= 5 && ((const uint8_t *)active.bytes().bytes)[4] == 1);
    auto old = journalStable(s, p, true);
    auto temp = s.files->observe(FDIF1::Slot::PrepareTemp);
    NSMutableDictionary *next = [FDIC1::Copy(old.opened->ledger()) mutableCopy];
    uint64_t beforeVersion = FDIC1::UInt(next[@"version"]);
    Need(beforeVersion < FDIC1::Max);
    next[@"formatVersion"] = @2;
    next[@"purpose"] = @"native-deep-link-inbox-projection-v2";
    next[@"version"] = @(beforeVersion + 1);
    next[@"projection"] = NSNull.null;
    NSMutableArray *records = [NSMutableArray new];
    for (NSDictionary *r in next[@"records"]) {
      NSMutableDictionary *x = [r mutableCopy];
      x[@"envelope"] = NSNull.null;
      [records addObject:x];
    }
    next[@"records"] = records;
    return storeWrite(s, p, next, old.active, old.protectedState, 1,
                      temp.present() ? &temp : nullptr);
  }
  static std::shared_ptr<const FDISJ2::JournalObservation>
  storeRun(const std::shared_ptr<const Owner> &o, NSDictionary *candidate, bool recovering,
           bool migrating) {
    JournalProgress p;
    JournalValue value;
    bool haveValue = false;
    std::shared_ptr<State> actual;
    std::exception_ptr workError;
    NSException *__strong workObjc = nil;
    bool bootReturned = false;
    @try {
      try {
        // Actual provider observation, retained even if later lease entry fails.
        auto heads = o->provider->observeHeadsExisting();
        p.observedPair = heads->stage() == FDIK2::HeadStage::ReadyPair;
        Need(heads->stage() == FDIK2::HeadStage::ReadySingle || p.observedPair);
        auto pre = o->provider->observeExisting();
        Need(pre.phase() == FDIK2::Phase::Completed && pre.inboxInstallation());
        FDIC1::Scope scope(o->app, pre.inboxInstallation(), @"ios");
        o->bootstrap->lockedExisting([&](std::shared_ptr<FDIBF2::Lease> boot) {
          bool innerReturned = false;
          @try {
            try {
              NSData *raw = boot->read(FDIBF2::Leaf::Binding);
              Need(raw != nil);
              std::shared_ptr<FDIF1::Files> f;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
              if (o->synthetic)
                f = FDIF1::Files::SyntheticJournalExisting(o->home, o->app, scope, o->fileConfig);
              else
#endif
                f = FDIF1::Files::ForCurrentAppJournalExisting(scope);
              f->withExistingLease([&](std::shared_ptr<FDIF1::Lease> lease) {
                auto s = std::make_shared<State>(o, boot, lease, scope, raw);
                actual = s;
                @try {
                  try {
                    auto r = stable(*s);
                    binding(*s, r);
                    value = migrating    ? storeMigrate(*s, p)
                            : recovering ? storeRecover(*s, p)
                                         : storeCommit(*s, p, candidate);
                    s->check();
                    haveValue = true;
                  } catch (...) {
                    workError = std::current_exception();
                  }
                } @catch (NSException *e) {
                  workObjc = e;
                }
                // Defer error until both physical wrappers perform final checks/close.
                s->live = false;
                innerReturned = true;
              });
            } catch (...) {
              if (innerReturned)
                p.finalFailure = true;
              workError = std::current_exception();
            }
          } @catch (NSException *e) {
            if (innerReturned)
              p.finalFailure = true;
            workObjc = e;
          }
          bootReturned = true;
        });
      } catch (...) {
        if (bootReturned)
          p.finalFailure = true;
        workError = std::current_exception();
      }
    } @catch (NSException *e) {
      if (bootReturned)
        p.finalFailure = true;
      workObjc = e;
    }
    if (actual && (actual->effectStarted || actual->poisoned))
      p.mutation = true;
    if (workError || workObjc || !haveValue || p.finalFailure) {
      if (p.finalFailure || p.mutation)
        journalFail(FDIJ3::ErrorCode::Unknown);
      if (p.legacyV2)
        journalFail(FDIJ3::ErrorCode::RecoveryRequired);
      // Normal complete pending rejection is distinct from failed recovery.
      if (workError && !workObjc) {
        try {
          std::rethrow_exception(workError);
        } catch (const FDIJ3::Error &e) {
          if (e.code() == FDIJ3::ErrorCode::RecoveryRequired && !recovering)
            journalFail(e.code());
          if (!p.observedW && !p.observedPair && p.localStable &&
              (e.code() == FDIJ3::ErrorCode::InvalidRequest ||
               e.code() == FDIJ3::ErrorCode::Capacity))
            journalFail(e.code());
        } catch (const FDIF1::Error &e) {
          if (e.code() == FDIF1::ErrorCode::Closed)
            journalFail(FDIJ3::ErrorCode::Unknown);
          if (!p.observedW && !p.observedPair && p.localStable &&
              e.code() == FDIF1::ErrorCode::Capacity)
            journalFail(FDIJ3::ErrorCode::Capacity);
        } catch (...) {
        }
      }
      if (p.observedW || p.observedPair)
        journalFail(FDIJ3::ErrorCode::Unknown);
      journalFail();
    }
    Need(actual != nullptr);
    // No Observation exists until inner and outer physical closure succeeded.
    return std::shared_ptr<const FDISJ2::JournalObservation>(
        new FDISJ2::JournalObservation(actual->scope, value.status, value.canonical, value.hash));
  }
  static std::shared_ptr<const FDIJ3::JournalObservation>
  journalRun(const std::shared_ptr<const Owner> &o, NSDictionary *candidate, bool recovering) {
    JournalProgress p;
    JournalValue value;
    bool haveValue = false;
    std::shared_ptr<State> actual;
    std::exception_ptr workError;
    NSException *__strong workObjc = nil;
    bool bootReturned = false;
    @try {
      try {
        // Actual provider observation, retained even if later lease entry fails.
        auto heads = o->provider->observeHeadsExisting();
        p.observedPair = heads->stage() == FDIK2::HeadStage::ReadyPair;
        Need(heads->stage() == FDIK2::HeadStage::ReadySingle || p.observedPair);
        auto pre = o->provider->observeExisting();
        Need(pre.phase() == FDIK2::Phase::Completed && pre.inboxInstallation());
        FDIC1::Scope scope(o->app, pre.inboxInstallation(), @"ios");
        o->bootstrap->lockedExisting([&](std::shared_ptr<FDIBF2::Lease> boot) {
          bool innerReturned = false;
          @try {
            try {
              NSData *raw = boot->read(FDIBF2::Leaf::Binding);
              Need(raw != nil);
              std::shared_ptr<FDIF1::Files> f;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
              if (o->synthetic)
                f = FDIF1::Files::SyntheticJournalExisting(o->home, o->app, scope, o->fileConfig);
              else
#endif
                f = FDIF1::Files::ForCurrentAppJournalExisting(scope);
              f->withExistingLease([&](std::shared_ptr<FDIF1::Lease> lease) {
                auto s = std::make_shared<State>(o, boot, lease, scope, raw);
                actual = s;
                @try {
                  try {
                    auto r = stable(*s);
                    binding(*s, r);
                    try {
                      legacyBarrier(*s);
                    } catch (const Error &e) {
                      if (e.code() == ErrorCode::RecoveryRequired) {
                        p.legacyV2 = true;
                        journalFail(FDIJ3::ErrorCode::RecoveryRequired);
                      }
                      throw;
                    }
                    value = recovering ? journalRecover(*s, p) : journalCommit(*s, p, candidate);
                    s->check();
                    haveValue = true;
                  } catch (...) {
                    workError = std::current_exception();
                  }
                } @catch (NSException *e) {
                  workObjc = e;
                }
                // Defer error until both physical wrappers perform final checks/close.
                s->live = false;
                innerReturned = true;
              });
            } catch (...) {
              if (innerReturned)
                p.finalFailure = true;
              workError = std::current_exception();
            }
          } @catch (NSException *e) {
            if (innerReturned)
              p.finalFailure = true;
            workObjc = e;
          }
          bootReturned = true;
        });
      } catch (...) {
        if (bootReturned)
          p.finalFailure = true;
        workError = std::current_exception();
      }
    } @catch (NSException *e) {
      if (bootReturned)
        p.finalFailure = true;
      workObjc = e;
    }
    if (actual && (actual->effectStarted || actual->poisoned))
      p.mutation = true;
    if (workError || workObjc || !haveValue || p.finalFailure) {
      if (p.finalFailure || p.mutation)
        journalFail(FDIJ3::ErrorCode::Unknown);
      if (p.legacyV2)
        journalFail(FDIJ3::ErrorCode::RecoveryRequired);
      // Normal complete pending rejection is distinct from failed recovery.
      if (workError && !workObjc) {
        try {
          std::rethrow_exception(workError);
        } catch (const FDIJ3::Error &e) {
          if (e.code() == FDIJ3::ErrorCode::RecoveryRequired && !recovering)
            journalFail(e.code());
          if (!p.observedW && !p.observedPair && p.localStable &&
              (e.code() == FDIJ3::ErrorCode::InvalidRequest ||
               e.code() == FDIJ3::ErrorCode::Capacity))
            journalFail(e.code());
        } catch (const FDIF1::Error &e) {
          if (e.code() == FDIF1::ErrorCode::Closed)
            journalFail(FDIJ3::ErrorCode::Unknown);
          if (!p.observedW && !p.observedPair && p.localStable &&
              e.code() == FDIF1::ErrorCode::Capacity)
            journalFail(FDIJ3::ErrorCode::Capacity);
        } catch (...) {
        }
      }
      if (p.observedW || p.observedPair)
        journalFail(FDIJ3::ErrorCode::Unknown);
      journalFail();
    }
    Need(actual != nullptr);
    // No Observation exists until inner and outer physical closure succeeded.
    return std::shared_ptr<const FDIJ3::JournalObservation>(
        new FDIJ3::JournalObservation(actual->scope, value.status, value.canonical, value.hash));
  }
};
}
ExistingCurrentObservation::ExistingCurrentObservation(const FDIC1::Scope &s, NSData *d)
    : scope_(s), canonical_(Copy(d)) {
}
NSData *ExistingCurrentObservation::canonicalBytes() const {
  return Copy(canonical_);
}
NSDictionary *ExistingCurrentObservation::ledger() const {
  return FDIC1::Decode(canonical_, scope_);
}
NSString *ExistingCurrentObservation::description() const {
  return @"ExistingCurrentObservation(at-locked-read-not-grant)";
}
WriterContext::WriterContext(std::shared_ptr<detail::State> s) : state_(std::move(s)) {
}
void WriterContext::advancePrepared() {
  detail::Access::advance(*state_);
}
void WriterContext::collectPredecessor() {
  detail::Access::collect(*state_);
}
HeadWriter::HeadWriter(std::shared_ptr<const detail::Owner> o) : owner_(std::move(o)) {
}
ExistingLoader::ExistingLoader(std::shared_ptr<const detail::Owner> o) : owner_(std::move(o)) {
}
std::shared_ptr<HeadWriter> HeadWriter::ForJournal() {
  return std::shared_ptr<HeadWriter>(new HeadWriter(detail::Access::native(true)));
}
std::shared_ptr<const FDIJ3::JournalObservation>
HeadWriter::commitJournal(NSDictionary *candidate) const {
  @autoreleasepool {
    return detail::Access::journalRun(owner_, candidate, false);
  }
}
std::shared_ptr<const FDIJ3::JournalObservation> HeadWriter::recoverJournal() const {
  @autoreleasepool {
    return detail::Access::journalRun(owner_, nil, true);
  }
}
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
std::shared_ptr<HeadWriter>
HeadWriter::SyntheticJournal(NSString *h, NSString *a, FDIO2::Keychain::CopyPort c,
                             FDIO2::Keychain::AddPort add, FDIO2::Keychain::RandomPort r,
                             FDIO2::Keychain::DeletePort d,
                             std::shared_ptr<FDIF1::TestConfig> config) {
  return std::shared_ptr<HeadWriter>(new HeadWriter(detail::Access::synthetic(
      h, a, std::move(c), std::move(add), std::move(r), std::move(d), std::move(config), true)));
}
#endif
std::shared_ptr<HeadWriter> HeadWriter::ForCurrentApp() {
  return std::shared_ptr<HeadWriter>(new HeadWriter(detail::Access::native()));
}
std::shared_ptr<ExistingLoader> ExistingLoader::ForCurrentApp() {
  return std::shared_ptr<ExistingLoader>(new ExistingLoader(detail::Access::native()));
}
void HeadWriter::withExistingWritable(
    const std::function<void(std::shared_ptr<WriterContext>)> &work) const {
  @autoreleasepool {
    Need((bool)work);
    detail::Access::run(owner_, [&](std::shared_ptr<detail::State> s) {
      work(detail::Access::context(std::move(s)));
    });
  }
}
std::shared_ptr<const ExistingCurrentObservation> ExistingLoader::loadExisting() const {
  @autoreleasepool {
    return detail::Access::load(*this);
  }
}
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
std::shared_ptr<HeadWriter>
HeadWriter::Synthetic(NSString *h, NSString *a, FDIO2::Keychain::CopyPort c,
                      FDIO2::Keychain::AddPort add, FDIO2::Keychain::RandomPort r,
                      FDIO2::Keychain::DeletePort d, std::shared_ptr<FDIF1::TestConfig> config) {
  return std::shared_ptr<HeadWriter>(new HeadWriter(detail::Access::synthetic(
      h, a, std::move(c), std::move(add), std::move(r), std::move(d), std::move(config))));
}
std::shared_ptr<ExistingLoader>
ExistingLoader::Synthetic(NSString *h, NSString *a, FDIO2::Keychain::CopyPort c,
                          FDIO2::Keychain::AddPort add, FDIO2::Keychain::RandomPort r,
                          FDIO2::Keychain::DeletePort d,
                          std::shared_ptr<FDIF1::TestConfig> config) {
  return std::shared_ptr<ExistingLoader>(new ExistingLoader(detail::Access::synthetic(
      h, a, std::move(c), std::move(add), std::move(r), std::move(d), std::move(config))));
}
#endif
}

namespace FDIH3 {
std::shared_ptr<const FDISJ2::JournalObservation> HeadWriter::commitStore(NSDictionary *c) const {
  @autoreleasepool {
    return detail::Access::storeRun(owner_, c, false, false);
  }
}
std::shared_ptr<const FDISJ2::JournalObservation> HeadWriter::recoverStore() const {
  @autoreleasepool {
    return detail::Access::storeRun(owner_, nil, true, false);
  }
}
std::shared_ptr<const FDISJ2::JournalObservation> HeadWriter::migrateStore() const {
  @autoreleasepool {
    return detail::Access::storeRun(owner_, nil, false, true);
  }
}
}
