#import "FoundationDeepLinkInboxFilesV1.h"
#import "FoundationDeepLinkInboxProcessOwnerV1.h"
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <dirent.h>
#include <fcntl.h>
#include <map>
#include <mutex>
#include <set>
#include <sys/file.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <thread>
#include <unistd.h>
#include <vector>

namespace FDIF1 {
const char *Error::what() const noexcept {
  switch (code_) {
  case ErrorCode::Closed:
    return "E_CLOSED";
  case ErrorCode::Owner:
    return "E_OWNER";
  case ErrorCode::Busy:
    return "E_BUSY";
  case ErrorCode::ReadOnly:
    return "E_READ_ONLY";
  case ErrorCode::Capacity:
    return "E_CAPACITY";
  case ErrorCode::Conflict:
    return "E_CONFLICT";
  case ErrorCode::Unsupported:
    return "E_UNSUPPORTED";
  default:
    return "E_BLOCKED";
  }
}
namespace detail {
[[noreturn]] static void fail(ErrorCode code = ErrorCode::Blocked) {
  throw Error(code);
}
static void require(bool value, ErrorCode code = ErrorCode::Blocked) {
  if (!value)
    fail(code);
}
static const char *leaves[] = {"inbox.enc",         "inbox.prepare.enc",
                               ".inbox-state.part", ".inbox-prepare.part",
                               "inbox.lock",        "installation.id"};
static size_t index(Slot s) {
  auto i = static_cast<size_t>(s);
  require(i < 4);
  return i;
}
static size_t tempIndex(TempKind k) {
  require(k == TempKind::Active || k == TempKind::Prepare);
  return k == TempKind::Active ? 2 : 3;
}
static uint64_t cap(size_t i) {
  return i == 0 || i == 2 ? ActiveCap : PrepareCap;
}
struct FD {
  int value = -1;
  FD() = default;
  explicit FD(int v) : value(v) {}
  FD(const FD &) = delete;
  FD &operator=(const FD &) = delete;
  FD(FD &&o) noexcept : value(o.value) { o.value = -1; }
  ~FD() { closeOnce(); }
  bool closeOnce() noexcept {
    if (value < 0)
      return true;
    int old = value;
    value = -1;
    return close(old) == 0;
  }
};
struct Identity {
  dev_t dev;
  ino_t ino;
  uid_t uid;
  gid_t gid;
  mode_t mode;
  nlink_t links;
  off_t size;
  explicit Identity(const struct stat &s)
      : dev(s.st_dev), ino(s.st_ino), uid(s.st_uid), gid(s.st_gid),
        mode(s.st_mode), links(s.st_nlink), size(s.st_size) {}
  bool same(const Identity &o, bool file) const {
    return dev == o.dev && ino == o.ino && uid == o.uid && gid == o.gid &&
           mode == o.mode && (!file || (links == o.links && size == o.size));
  }
};
static Identity fidentity(int fd) {
  struct stat s;
  require(fstat(fd, &s) == 0);
  return Identity(s);
}
static bool entry(int fd, const char *leaf, struct stat &s) {
  if (fstatat(fd, leaf, &s, AT_SYMLINK_NOFOLLOW) == 0)
    return true;
  if (errno == ENOENT)
    return false;
  fail();
}
static void directory(const Identity &id, bool root) {
  require(S_ISDIR(id.mode) && id.uid == geteuid());
  require(root ? id.mode == (S_IFDIR | 0700)
               : ((id.mode & (S_ISUID | S_ISGID | S_ISVTX | 0022)) == 0));
}
static void regular(const Identity &id, size_t i, dev_t dev, bool journal = false) {
  require(id.mode == (S_IFREG | 0600) && id.uid == geteuid() && id.dev == dev &&
          id.links == 1 && id.size >= 0);
  uint64_t n = static_cast<uint64_t>(id.size);
  if (i == 4)
    require(n == 0);
  else if (i == 5)
    require(n == 36);
  else
    require((n >= 1 || (journal && (i == 2 || i == 3))) && n <= cap(i));
}
struct Context {
  FDIC1::Scope scope;
  NSString *home, *canonicalHome, *support, *bundle;
  bool synthetic;
  bool journal = false;
  std::shared_ptr<const Identity> homeIdentity;
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  std::shared_ptr<TestConfig> test;
#endif
  Context(const FDIC1::Scope &s)
      : scope(s.appId, s.installation, s.platform), synthetic(false) {}
};
static std::shared_ptr<Context> capture(NSString *home, NSString *support,
                                        NSString *bundle,
                                        const FDIC1::Scope &scope,
                                        bool synthetic) {
  @try {
    FDIC1::ValidScope(scope);
  } @catch (NSException *) {
    fail();
  }
  require(bundle.length && [bundle isEqual:scope.appId] && home.length &&
          support.length);
  require([support isEqual:[home stringByAppendingPathComponent:
                                     @"Library/Application Support"]]);
  char resolved[PATH_MAX];
  require(realpath(home.fileSystemRepresentation, resolved) != nullptr);
  auto c = std::make_shared<Context>(scope);
  c->home = [home copy];
  c->canonicalHome = [[NSFileManager defaultManager]
      stringWithFileSystemRepresentation:resolved
                                  length:strlen(resolved)];
  c->support = [support copy];
  c->bundle = [bundle copy];
  c->synthetic = synthetic;
  FD homeFD(open(c->canonicalHome.fileSystemRepresentation,
                 O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
  require(homeFD.value >= 0);
  Identity homeID = fidentity(homeFD.value);
  directory(homeID, false);
  struct stat original, canonical;
  require(stat(home.fileSystemRepresentation, &original) == 0 &&
          lstat(c->canonicalHome.fileSystemRepresentation, &canonical) == 0 &&
          homeID.same(Identity(original), false) &&
          homeID.same(Identity(canonical), false));
  c->homeIdentity = std::make_shared<Identity>(homeID);
  require(homeFD.closeOnce());
  return c;
}
// Single definition across all translation units, keyed by physical root (not
// expected installation).
// Shared physical-root coordination, same waiting and same-thread Busy policy.
struct State;
static thread_local State *current = nullptr;
struct Observed {
  std::weak_ptr<State> owner;
  size_t slot;
  bool present;
  std::shared_ptr<const Identity> identity;
  NSData *bytes;
};
struct State : std::enable_shared_from_this<State> {
  std::shared_ptr<const Context> context;
  std::vector<FD> parents;
  std::vector<Identity> ids;
  FD lock;
  std::shared_ptr<const Identity> lockId, markerId;
  std::atomic<bool> active{false};
  std::thread::id thread;
  bool writable = false, accessInitialized = false, reserved = false,
       finished = false;
  std::pair<dev_t, ino_t> registryKey;
  std::shared_ptr<FDIP2::Claim> processClaim;
  explicit State(std::shared_ptr<const Context> c) : context(std::move(c)) {}
  ~State() { finish(); }
  bool finish() noexcept {
    active.store(false);
    bool ok = true;
    if (lock.value >= 0) {
      if (flock(lock.value, LOCK_UN) != 0)
        ok = false;
      if (!lock.closeOnce())
        ok = false;
    }
    for (auto it = parents.rbegin(); it != parents.rend(); ++it)
      if (!it->closeOnce())
        ok = false;
    if (reserved) {
      if (!processClaim || !processClaim->release())
        ok = false;
      processClaim.reset();
      reserved = false;
    }
    finished = true;
    return ok;
  }
  int root() const { return parents.back().value; }
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  void phase(TestPhase p) {
    if (context->test && context->test->phase)
      context->test->phase(p);
  }
#endif
  void owner() {
    require(active.load(), ErrorCode::Closed);
    require(thread == std::this_thread::get_id() && current == this,
            ErrorCode::Owner);
  }
  void checkpointRaw() {
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
    phase(TestPhase::Checkpoint);
#endif
    if (!context->synthetic) {
      require([NSHomeDirectory() isEqual:context->home] &&
              [NSBundle.mainBundle.bundleIdentifier isEqual:context->bundle]);
      NSArray *paths = NSSearchPathForDirectoriesInDomains(
          NSApplicationSupportDirectory, NSUserDomainMask, YES);
      require(paths.count && [paths.firstObject isEqual:context->support]);
    }
    struct stat original, canonical;
    require(stat(context->home.fileSystemRepresentation, &original) == 0 &&
            lstat(context->canonicalHome.fileSystemRepresentation,
                  &canonical) == 0);
    require(ids[0].same(Identity(original), false) &&
            ids[0].same(Identity(canonical), false));
    const char *names[] = {"Library", "Application Support",
                           "foundation-deeplink-inbox-v1"};
    for (size_t i = 0; i < parents.size(); ++i) {
      require(ids[i].same(fidentity(parents[i].value), false));
      if (i) {
        struct stat s;
        require(entry(parents[i - 1].value, names[i - 1], s) &&
                ids[i].same(Identity(s), false));
      }
    }
    if (markerId) {
      struct stat marker;
      require(entry(root(), leaves[5], marker));
      regular(Identity(marker), 5, ids.back().dev);
      require(markerId->same(Identity(marker), true));
      FD markerFD(openat(root(), leaves[5],
                         O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
      require(markerFD.value >= 0 &&
              markerId->same(fidentity(markerFD.value), true));
      char bytes[37];
      size_t at = 0;
      while (at < sizeof(bytes)) {
        ssize_t n = ::read(markerFD.value, bytes + at, sizeof(bytes) - at);
        if (n < 0 && errno == EINTR)
          continue;
        require(n >= 0);
        if (!n)
          break;
        at += static_cast<size_t>(n);
      }
      require(at == 36 &&
              memcmp(bytes, context->scope.installation.UTF8String, 36) == 0);
      struct stat finalMarker;
      require(entry(root(), leaves[5], finalMarker) &&
              markerId->same(Identity(finalMarker), true));
      require(markerId->same(fidentity(markerFD.value), true));
      require(markerFD.closeOnce());
    }
    // Do not recurse into a potentially zero/partial in-progress TEMP.
    // Keep the access class established after locking, across all operations.
    if (accessInitialized) {
      struct stat activeStat, prepareStat;
      bool activePresent = entry(root(), leaves[0], activeStat);
      bool preparePresent = entry(root(), leaves[1], prepareStat);
      if (activePresent)
        regular(Identity(activeStat), 0, ids.back().dev);
      if (preparePresent)
        regular(Identity(prepareStat), 1, ids.back().dev);
      require(writable ? activePresent : (!activePresent && preparePresent));
    }
    if (lockId) {
      struct stat s;
      require(entry(root(), leaves[4], s));
      regular(Identity(s), 4, ids.back().dev);
      require(lockId->same(Identity(s), true) &&
              lockId->same(fidentity(lock.value), true));
    }
  }
  void check() {
    owner();
    checkpointRaw();
  }
  void writeCheck() {
    check();
    require(writable, ErrorCode::ReadOnly);
  }
  void openAnchors() {
    int fd = open(context->canonicalHome.fileSystemRepresentation,
                  O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    require(fd >= 0);
    parents.emplace_back(fd);
    ids.emplace_back(fidentity(fd));
    directory(ids.back(), false);
    require(context->homeIdentity->same(ids.back(), false));
    const char *names[] = {"Library", "Application Support",
                           "foundation-deeplink-inbox-v1"};
    for (size_t i = 0; i < 3; ++i) {
      struct stat s;
      if (!entry(parents.back().value, names[i], s))
        throw Status::Absent;
      Identity before(s);
      directory(before, i == 2);
      require(before.dev == ids[0].dev);
      int next =
          openat(parents.back().value, names[i],
                 O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
      require(next >= 0);
      parents.emplace_back(next);
      ids.emplace_back(fidentity(next));
      require(before.same(ids.back(), false));
    }
    checkpointRaw();
  }
  NSData *readLeaf(size_t i, const Identity &expected) {
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
    phase(TestPhase::Read);
#endif
    FD fd(openat(root(), leaves[i],
                 O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    require(fd.value >= 0);
    Identity initial = fidentity(fd.value);
    regular(initial, i, ids.back().dev, context->journal);
    require(expected.same(initial, true));
    NSMutableData *data =
        [NSMutableData dataWithLength:static_cast<NSUInteger>(initial.size)];
    size_t at = 0;
    while (at < data.length) {
      ssize_t n = ::read(fd.value, static_cast<char *>(data.mutableBytes) + at,
                         data.length - at);
      if (n < 0 && errno == EINTR)
        continue;
      require(n > 0);
      at += static_cast<size_t>(n);
    }
    char extra;
    ssize_t n;
    do {
      n = ::read(fd.value, &extra, 1);
    } while (n < 0 && errno == EINTR);
    require(n == 0);
    struct stat s;
    require(entry(root(), leaves[i], s) && initial.same(Identity(s), true) &&
            initial.same(fidentity(fd.value), true));
    require(fd.closeOnce());
    checkpointRaw();
    return [data copy];
  }
  Inventory inventoryRaw(bool *hasLock = nullptr, bool *hasMarker = nullptr) {
    checkpointRaw();
    FD copy(
        openat(root(), ".",
               O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    require(copy.value >= 0); // Independent directory description: dup would
                              // share readdir offset across inventories.
    DIR *dir = fdopendir(copy.value);
    require(dir != nullptr);
    copy.value = -1;
    std::set<size_t> seen;
    bool scanOK = true;
    errno = 0;
    while (dirent *e = readdir(dir)) {
      std::string name(e->d_name);
      if (name == "." || name == "..") {
        errno = 0;
        continue;
      }
      size_t i = 0;
      while (i < 6 && name != leaves[i])
        ++i;
      if (i == 6 || !seen.insert(i).second) {
        scanOK = false;
        break;
      }
      errno = 0;
    }
    if (errno != 0)
      scanOK = false;
    if (closedir(dir) != 0)
      scanOK = false;
    require(scanOK && seen.size() <= 6);
    Inventory inv;
    for (size_t i : seen) {
      struct stat s;
      require(entry(root(), leaves[i], s));
      Identity id(s);
      regular(id, i, ids.back().dev, context->journal);
      auto n = static_cast<uint64_t>(id.size);
      require(inv.total <= TotalCap - n, ErrorCode::Capacity);
      inv.total += n;
      if (i < 4) {
        inv.sizes[i] = n;
        inv.present[i] = true;
      }
      if (i == 5)
        require([readLeaf(i, id)
            isEqual:[context->scope.installation
                        dataUsingEncoding:NSASCIIStringEncoding]]);
    }
    if (hasLock)
      *hasLock = seen.count(4);
    if (hasMarker)
      *hasMarker = seen.count(5);
    checkpointRaw();
    return inv;
  }
  std::shared_ptr<const Observed> observeRaw(size_t i) {
    checkpointRaw();
    struct stat s;
    bool exists = entry(root(), leaves[i], s);
    auto obs = std::make_shared<Observed>();
    obs->owner = shared_from_this();
    obs->slot = i;
    obs->present = exists;
    obs->bytes = nil;
    if (exists) {
      Identity id(s);
      regular(id, i, ids.back().dev, context->journal);
      obs->identity = std::make_shared<Identity>(id);
      obs->bytes = readLeaf(i, id);
    }
    checkpointRaw();
    return obs;
  }
  void belongs(const std::shared_ptr<const Observed> &obs) {
    owner();
    require(obs && obs->owner.lock().get() == this && obs->slot < 4,
            ErrorCode::Owner);
  }
  void exact(const std::shared_ptr<const Observed> &obs) {
    belongs(obs);
    checkpointRaw();
    require(obs && obs->owner.lock().get() == this && obs->slot < 4,
            ErrorCode::Owner);
    auto fresh = observeRaw(obs->slot);
    require(fresh->present == obs->present, ErrorCode::Conflict);
    if (obs->present)
      require(obs->identity->same(*fresh->identity, true) &&
                  [obs->bytes isEqual:fresh->bytes],
              ErrorCode::Conflict);
  }
  void fileSync(const std::shared_ptr<const Observed> &obs) {
    exact(obs);
    require(obs->present, ErrorCode::Conflict);
    FD fd(openat(root(), leaves[obs->slot],
                 O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    require(fd.value >= 0);
    require(obs->identity->same(fidentity(fd.value), true));
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
    phase(TestPhase::FileSync);
    if (context->test && context->test->fileSyncError) {
      errno = context->test->fileSyncError;
      fail();
    }
#endif
    require(fsync(fd.value) == 0);
    require(obs->identity->same(fidentity(fd.value), true));
    require(fd.closeOnce());
    exact(obs);
  }
  void dirSync() {
    check();
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
    phase(TestPhase::DirSync);
    if (context->test && context->test->dirSyncError) {
      errno = context->test->dirSyncError;
      fail();
    }
#endif
    require(fsync(root()) == 0);
    checkpointRaw();
  }
  void acquire() {
    registryKey = {ids.back().dev, ids.back().ino};
    auto ownerThread = std::this_thread::get_id();
    unsigned milliseconds = 3000;
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
    if (context->test)
      milliseconds = context->test->waitMilliseconds;
#endif
    auto deadline = std::chrono::steady_clock::now() +
                    std::chrono::milliseconds(milliseconds);
    processClaim = FDIP2::Acquire(registryKey, deadline);
    reserved = true;
    struct stat before;
    require(entry(root(), leaves[4], before));
    regular(Identity(before), 4, ids.back().dev);
    lock.value =
        openat(root(), leaves[4], O_RDWR | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    require(lock.value >= 0);
    lockId = std::make_shared<Identity>(before);
    require(lockId->same(fidentity(lock.value), true));
    while (flock(lock.value, LOCK_EX | LOCK_NB) != 0) {
      require(errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR);
      if (std::chrono::steady_clock::now() >= deadline)
        fail(ErrorCode::Busy);
      std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    checkpointRaw();
    bool hasLock, hasMarker;
    Inventory inv = inventoryRaw(&hasLock, &hasMarker);
    require(hasLock && hasMarker && (inv.present[0] || inv.present[1]));
    struct stat marker;
    require(entry(root(), leaves[5], marker));
    markerId = std::make_shared<Identity>(marker);
    require([readLeaf(5, *markerId)
        isEqual:[context->scope.installation
                    dataUsingEncoding:NSASCIIStringEncoding]]);
    writable = inv.present[0];
    accessInitialized = true;
    checkpointRaw();
    thread = ownerThread;
  }
};
struct Access {
  static Observation observation(std::shared_ptr<const Observed> o) {
    return Observation(std::move(o));
  }
  static const std::shared_ptr<const Observed> &data(const Observation &o) {
    return o.data_;
  }
  static std::shared_ptr<Lease> lease(std::shared_ptr<State> s) {
    return std::shared_ptr<Lease>(new Lease(std::move(s)));
  }
  static std::shared_ptr<Files> files(std::shared_ptr<const Context> c) {
    return std::shared_ptr<Files>(new Files(std::move(c)));
  }
};
} // namespace detail
using namespace detail;
Observation::Observation(std::shared_ptr<const Observed> d)
    : data_(std::move(d)) {}
bool Observation::present() const { return data_->present; }
NSData *Observation::bytes() const { return [data_->bytes copy]; }
Lease::Lease(std::shared_ptr<State> s) : state_(std::move(s)) {}
Lease::~Lease() = default;
void Lease::checkpoint() { state_->check(); }
NSString *Lease::installationObserved() {
  state_->check();
  bool l, m;
  state_->inventoryRaw(&l, &m);
  require(l && m);
  return [state_->context->scope.installation copy];
}
Inventory Lease::inventory() {
  state_->check();
  bool l, m;
  auto inv = state_->inventoryRaw(&l, &m);
  require(l && m);
  return inv;
}
Observation Lease::observe(Slot slot) {
  state_->check();
  state_->inventoryRaw();
  return Access::observation(state_->observeRaw(index(slot)));
}
CapacityPlan Lease::preflightTemp(TempKind kind, uint64_t incoming) {
  state_->writeCheck();
  size_t i = tempIndex(kind);
  require(incoming >= 1 && incoming <= cap(i), ErrorCode::Capacity);
  Inventory inv = inventory();
  require(!inv.present[i], ErrorCode::Conflict);
  require(inv.total <= TotalCap - incoming, ErrorCode::Capacity);
  struct statfs fs;
  require(fstatfs(state_->root(), &fs) == 0 && fs.f_bsize > 0);
  require(static_cast<uint64_t>(fs.f_bavail) <=
          UINT64_MAX / static_cast<uint64_t>(fs.f_bsize));
  uint64_t available =
      static_cast<uint64_t>(fs.f_bavail) * static_cast<uint64_t>(fs.f_bsize);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  if (state_->context->test &&
      state_->context->test->availableOverride != UINT64_MAX)
    available = state_->context->test->availableOverride;
#endif
  require(available >= incoming + Headroom, ErrorCode::Capacity);
  state_->check();
  return {inv.total, incoming, available};
}
CapacityPlan Lease::preflightJournal(uint64_t prepared, uint64_t candidate) {
  state_->writeCheck();
  require(state_->context->journal);
  require(prepared >= 1 && prepared <= PrepareCap && candidate >= 1 && candidate <= ActiveCap, ErrorCode::Capacity);
  auto inv = inventory();
  require(inv.present[0] && !inv.present[1] && !inv.present[2] && !inv.present[3], ErrorCode::Conflict);
  require(inv.total <= TotalCap - prepared && inv.total + prepared <= TotalCap - candidate, ErrorCode::Capacity);
  // The two stages coexist with original active and formal WAL. Not a reservation.
  const uint64_t incoming = prepared + candidate;
  struct statfs fs;
  require(fstatfs(state_->root(), &fs) == 0 && fs.f_bsize > 0);
  require(static_cast<uint64_t>(fs.f_bavail) <= UINT64_MAX / static_cast<uint64_t>(fs.f_bsize));
  uint64_t available = static_cast<uint64_t>(fs.f_bavail) * static_cast<uint64_t>(fs.f_bsize);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  if (state_->context->test && state_->context->test->availableOverride != UINT64_MAX)
    available = state_->context->test->availableOverride;
#endif
  require(available >= incoming + Headroom, ErrorCode::Capacity);
  state_->check();
  return {inv.total, incoming, available};
}
CapacityPlan Lease::preflightJournalAfterUnpreparedDiscard(const Observation &scratch, uint64_t prepared, uint64_t candidate) {
  state_->writeCheck();
  require(state_->context->journal);
  require(prepared >= 1 && prepared <= PrepareCap && candidate >= 1 && candidate <= ActiveCap, ErrorCode::Capacity);
  auto observed = detail::Access::data(scratch);
  state_->belongs(observed); require(observed->slot == 3 && observed->present, ErrorCode::Conflict);
  state_->exact(observed);
  auto inv = inventory();
  require(inv.present[0] && !inv.present[1] && !inv.present[2] && inv.present[3], ErrorCode::Conflict);
  require(inv.total <= TotalCap - prepared && inv.total + prepared <= TotalCap - candidate, ErrorCode::Capacity);
  // Include the still-present exact scratch; no future-free-space credit.
  const uint64_t incoming = prepared + candidate;
  struct statfs fs;
  require(fstatfs(state_->root(), &fs) == 0 && fs.f_bsize > 0);
  require(static_cast<uint64_t>(fs.f_bavail) <= UINT64_MAX / static_cast<uint64_t>(fs.f_bsize));
  uint64_t available = static_cast<uint64_t>(fs.f_bavail) * static_cast<uint64_t>(fs.f_bsize);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  if (state_->context->test && state_->context->test->availableOverride != UINT64_MAX)
    available = state_->context->test->availableOverride;
#endif
  require(available >= incoming + Headroom, ErrorCode::Capacity);
  state_->exact(observed); state_->check();
  return {inv.total, incoming, available};
}
Observation Lease::writeExclusiveTemp(TempKind kind, NSData *raw) {
  state_->writeCheck();
  require([raw isKindOfClass:NSData.class]);
  NSData *bytes = [raw copy];
  preflightTemp(kind, bytes.length);
  size_t i = tempIndex(kind);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  state_->phase(TestPhase::BeforeWrite);
#endif
  state_->check();
  FD fd(openat(
      state_->root(), leaves[i],
      O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC, 0600));
  require(fd.value >= 0,
          errno == EEXIST ? ErrorCode::Conflict : ErrorCode::Blocked);
  Identity created = fidentity(fd.value);
  require(created.mode == (S_IFREG | 0600) && created.uid == geteuid() &&
          created.links == 1 && created.dev == state_->ids.back().dev &&
          created.size == 0);
  size_t at = 0;
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  bool injectedInterrupt = false;
#endif
  while (at < bytes.length) {
    size_t count = bytes.length - at;
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
    state_->phase(TestPhase::Write);
    if (state_->context->test) {
      if (state_->context->test->firstWriteEINTR && !injectedInterrupt) {
        injectedInterrupt = true;
        continue;
      }
      if (state_->context->test->shortWriteChunk)
        count = std::min(count, state_->context->test->shortWriteChunk);
    }
#endif
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
    if (state_->context->test && state_->context->test->writeError &&
        at >= state_->context->test->writeErrorAfterBytes) {
      errno = state_->context->test->writeError;
      fail();
    }
#endif
    ssize_t n =
        write(fd.value, static_cast<const char *>(bytes.bytes) + at, count);
    if (n < 0 && errno == EINTR)
      continue;
    require(n > 0);
    at += static_cast<size_t>(n);
  }
  Identity complete = fidentity(fd.value);
  require(created.same(complete, false) && complete.links == 1 &&
          complete.size == static_cast<off_t>(bytes.length));
  regular(complete, i, state_->ids.back().dev, state_->context->journal);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  state_->phase(TestPhase::FileSync);
  if (state_->context->test && state_->context->test->fileSyncError) {
    errno = state_->context->test->fileSyncError;
    fail();
  }
#endif
  require(fsync(fd.value) == 0);
  require(fd.closeOnce());
  auto observed = state_->observeRaw(i);
  require(observed->present && complete.same(*observed->identity, true) &&
          [observed->bytes isEqual:bytes]);
  state_->dirSync();
  state_->exact(observed);
  inventory();
  return Access::observation(observed);
}
Observation Lease::publishExact(TempKind kind, const Observation &temp,
                                const Observation &oldFormal) {
  auto t = Access::data(temp), old = Access::data(oldFormal);
  state_->belongs(t);
  state_->belongs(old);
  state_->writeCheck();
  size_t i = tempIndex(kind), target = i - 2;
  require(t->slot == i && old->slot == target && t->present,
          ErrorCode::Conflict);
  state_->exact(t);
  state_->exact(old);
  inventory();
  state_->fileSync(t);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  state_->phase(TestPhase::BeforeRename);
#endif
  state_->exact(t);
  state_->exact(old);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  state_->phase(TestPhase::RenameSyscall);
  if (state_->context->test && state_->context->test->renameError) {
    errno = state_->context->test->renameError;
    fail(errno == ENOTSUP ? ErrorCode::Unsupported : ErrorCode::Blocked);
  }
#endif
  int result =
      old->present
          ? renameat(state_->root(), leaves[i], state_->root(), leaves[target])
          : renameatx_np(state_->root(), leaves[i], state_->root(),
                         leaves[target], RENAME_EXCL);
  if (result != 0)
    fail(errno == ENOTSUP || errno == EINVAL ? ErrorCode::Unsupported
                                             : ErrorCode::Conflict);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  state_->phase(TestPhase::AfterRename);
#endif
  state_->checkpointRaw();
  auto final = state_->observeRaw(target);
  require(final->present && t->identity->same(*final->identity, true) &&
          [t->bytes isEqual:final->bytes]);
  require(!state_->observeRaw(i)->present);
  state_->fileSync(final);
  state_->dirSync();
  state_->exact(final);
  inventory();
  return Access::observation(final);
}
void Lease::syncExact(const Observation &fresh) {
  auto o = Access::data(fresh);
  state_->belongs(o);
  state_->writeCheck();
  state_->exact(o);
  state_->fileSync(o);
  state_->dirSync();
  state_->exact(o);
  inventory();
}
void Lease::removeExact(const Observation &fresh) {
  auto o = Access::data(fresh);
  state_->belongs(o);
  state_->writeCheck();
  require(o->slot != 0 && o->slot < 4, ErrorCode::Conflict);
  state_->exact(o);
  inventory();
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  state_->phase(TestPhase::BeforeUnlink);
#endif
  state_->exact(o);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  if (state_->context->test && state_->context->test->unlinkError) {
    errno = state_->context->test->unlinkError;
    fail();
  }
#endif
  if (o->present)
    require(unlinkat(state_->root(), leaves[o->slot], 0) == 0);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  state_->phase(TestPhase::AfterUnlink);
#endif
  state_->dirSync();
  require(!state_->observeRaw(o->slot)->present, ErrorCode::Conflict);
  inventory();
}
void Lease::syncParent() {
  state_->writeCheck();
  state_->dirSync();
  inventory();
}
Files::Files(std::shared_ptr<const Context> c) : context_(std::move(c)) {}
Files::~Files() = default;
std::shared_ptr<Files>
Files::ForCurrentAppExisting(const FDIC1::Scope &expected) {
  NSArray *paths = NSSearchPathForDirectoriesInDomains(
      NSApplicationSupportDirectory, NSUserDomainMask, YES);
  require(paths.count > 0);
  return Access::files(capture(NSHomeDirectory(), paths.firstObject,
                               NSBundle.mainBundle.bundleIdentifier, expected,
                               false));
}
std::shared_ptr<Files> Files::ForCurrentAppJournalExisting(const FDIC1::Scope &expected) {
  NSArray *paths = NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES);
  require(paths.count > 0);
  auto c = capture(NSHomeDirectory(), paths.firstObject, NSBundle.mainBundle.bundleIdentifier, expected, false);
  c->journal = true;
  return Access::files(c);
}
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
std::shared_ptr<Files> Files::SyntheticJournalExisting(NSString *home, NSString *app, const FDIC1::Scope &expected, std::shared_ptr<TestConfig> config) {
  auto c = capture(home, [home stringByAppendingPathComponent:@"Library/Application Support"], app, expected, true);
  c->journal = true;
  c->test = std::move(config);
  return Access::files(c);
}
#endif
Inspection Files::inspectExisting() const noexcept {
  auto s = std::make_shared<State>(context_);
  Inspection result;
  @try {
    try {
      s->openAnchors();
      bool l, m;
      result.inventory = s->inventoryRaw(&l, &m);
      result.status =
          !l || !m ||
                  (!result.inventory.present[0] && !result.inventory.present[1])
              ? Status::Incomplete
          : result.inventory.present[0] ? Status::ReadableActive
                                        : Status::ReadablePrepareOnly;
    } catch (Status absent) {
      result.status = absent;
    } catch (...) {
      result.status = Status::Blocked;
    }
  } @catch (NSException *) {
    result.status = Status::Blocked;
  }
  if (!s->finish())
    result.status = Status::Blocked;
  return result;
}
void Files::withExistingLease(
    const std::function<void(std::shared_ptr<Lease>)> &work) const {
  require(static_cast<bool>(work));
  auto s = std::make_shared<State>(context_);
  State *previous = current;
  std::exception_ptr error;
  NSException *objcError = nil;
  @try {
    try {
      s->openAnchors();
      s->acquire();
      current = s.get();
      s->active.store(true);
      work(Access::lease(s));
      s->check();
      s->inventoryRaw();
    } catch (Status) {
      error = std::make_exception_ptr(Error(ErrorCode::Blocked));
    } catch (...) {
      error = std::current_exception();
    }
  } @catch (NSException *e) {
    objcError = e;
  }
  // Check bound parents/lock even after callback failure; preserve its primary
  // error. Failure here cannot prevent invalidation, fd cleanup or registry
  // release.
  @
  try {
    try {
      if (!s->parents.empty())
        s->checkpointRaw();
    } catch (...) {
      if (!error && !objcError)
        error = std::current_exception();
    }
  } @catch (NSException *e) {
    if (!error && !objcError)
      objcError = e;
  }
  // Invalidate before cleanup even if callback retained the shared_ptr or
  // raised.
  s->active.store(false);
  current = previous;
  bool closed = s->finish();
  // Journal caller defers work errors; preserve an actual physical close
  // failure even when entry or final checkpoint had already failed.
  if (context_->journal && !closed)
    fail(ErrorCode::Closed);
  if (objcError)
    @throw objcError;
  if (error)
    std::rethrow_exception(error);
  require(closed);
}
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
std::shared_ptr<Files>
TestAccess::OpenSyntheticExisting(NSString *home, NSString *bundleId,
                                  const FDIC1::Scope &expected,
                                  std::shared_ptr<TestConfig> config) {
  auto c = capture(
      home,
      [home stringByAppendingPathComponent:@"Library/Application Support"],
      bundleId, expected, true);
  c->test = std::move(config);
  return Access::files(c);
}
#endif
} // namespace FDIF1
