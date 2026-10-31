#import "FoundationDeepLinkInboxBootstrapFilesV1.h"
#import "FoundationDeepLinkInboxBootstrapKeysV1.h"
#import "FoundationDeepLinkInboxProcessOwnerV1.h"
#include <atomic>
#include <chrono>
#include <cstring>
#include <dirent.h>
#include <fcntl.h>
#include <map>
#include <sys/file.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <thread>
#include <unistd.h>
#include <vector>
namespace FDIBF2 {
namespace detail {
[[noreturn]] void Fail(FDIF1::ErrorCode code = FDIF1::ErrorCode::Blocked) {
  throw FDIF1::Error(code);
}
void Need(bool ok, FDIF1::ErrorCode code = FDIF1::ErrorCode::Blocked) {
  if (!ok)
    Fail(code);
}
struct FD {
  int v = -1;
  FD() = default;
  explicit FD(int x) : v(x) {}
  FD(const FD &) = delete;
  FD &operator=(const FD &) = delete;
  ~FD() { closeOnce(); }
  bool closeOnce() {
    if (v < 0)
      return true;
    int x = v;
    v = -1;
    return close(x) == 0;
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
Identity Fstat(int fd) {
  struct stat s;
  Need(fstat(fd, &s) == 0);
  return Identity(s);
}
bool Entry(int fd, const char *n, struct stat &s) {
  if (fstatat(fd, n, &s, AT_SYMLINK_NOFOLLOW) == 0)
    return true;
  if (errno == ENOENT)
    return false;
  Fail();
}
void Dir(const Identity &i, bool strict) {
  Need(S_ISDIR(i.mode) && i.uid == geteuid() &&
       (strict ? i.mode == (S_IFDIR | 0700)
               : (i.mode & (S_ISUID | S_ISGID | S_ISVTX | 0022)) == 0));
}
constexpr const char *Inbox = "foundation-deeplink-inbox-v1",
                     *Boot = "foundation-deeplink-inbox-bootstrap-v1";
constexpr const char *Names[] = {
    "bootstrap.lock",    "binding.bin",       ".binding.part",
    "inbox.lock",        "installation.id",   "inbox.enc",
    ".inbox-state.part", "inbox.prepare.enc", ".inbox-prepare.part"};
size_t Index(Leaf l) {
  auto i = (size_t)l;
  Need(i < 9);
  return i;
}
uint64_t Cap(size_t i) {
  return i == 0 || i == 3   ? 0
         : i == 1 || i == 2 ? 16384
         : i == 4           ? 36
         : i == 5 || i == 6 ? FDIF1::ActiveCap
                            : FDIF1::PrepareCap;
}
void File(const Identity &i, size_t leaf, dev_t dev, bool journal = false) {
  Need(i.dev == dev && i.uid == geteuid() && i.mode == (S_IFREG | 0600) &&
       i.links == 1 && i.size >= 0);
  auto n = (uint64_t)i.size;
  Need((leaf == 0 || leaf == 3) ? n == 0
       : leaf == 4              ? n == 36
                                : (n > 0 || (journal && (leaf == 6 || leaf == 8))) && n <= Cap(leaf));
}
struct Context {
  NSString *__strong app, *__strong home, *__strong canonical;
  std::shared_ptr<const Identity> homeID;
  bool synthetic = false, journal = false;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  std::shared_ptr<TestConfig> config;
#endif
};
std::shared_ptr<Context> Capture(NSString *home, NSString *app,
                                 bool synthetic) {
  FDIC1::App(app);
  Need(home.length > 0);
  char path[PATH_MAX];
  Need(realpath(home.fileSystemRepresentation, path) != nullptr);
  auto c = std::make_shared<Context>();
  c->app = [app copy];
  c->home = [home copy];
  c->canonical = [[NSFileManager defaultManager]
      stringWithFileSystemRepresentation:path
                                  length:strlen(path)];
  c->synthetic = synthetic;
  FD fd(
      open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
  Need(fd.v >= 0);
  auto id = Fstat(fd.v);
  Dir(id, false);
  struct stat original;
  Need(stat(home.fileSystemRepresentation, &original) == 0 &&
       id.same(Identity(original), false));
  c->homeID = std::make_shared<Identity>(id);
  Need(fd.closeOnce());
  return c;
}
struct Node {
  Leaf leaf;
  Identity identity;
  NSData *__strong bytes;
  Node(Leaf l, Identity i, NSData *b)
      : leaf(l), identity(i),
        bytes([NSData dataWithBytes:b.bytes length:b.length]) {}
};
struct State : std::enable_shared_from_this<State> {
  std::shared_ptr<const Context> context;
  FD home, library, support, boot, inbox, bootLock, inboxLock;
  std::shared_ptr<Identity> libID, supportID, bootID, inboxID, bootLockID,
      inboxLockID;
  std::shared_ptr<FDIP2::Claim> claim;
  bool active = false, finished = false, inboxHeld = false;
  std::thread::id thread;
  FDIP2::Deadline deadline;
  explicit State(std::shared_ptr<const Context> c)
      : context(std::move(c)), thread(std::this_thread::get_id()) {}
  ~State() { finish(); }
  void phase(NSString *s) const {
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
    if (context->config && context->config->phase)
      context->config->phase(s);
#else
    (void)s;
#endif
  }
  void owner() const {
    Need(active, FDIF1::ErrorCode::Closed);
    Need(thread == std::this_thread::get_id(), FDIF1::ErrorCode::Owner);
  }
  void checkHome() const {
    if (!context->synthetic)
      Need([NSHomeDirectory() isEqual:context->home] &&
           [NSBundle.mainBundle.bundleIdentifier isEqual:context->app]);
    struct stat s;
    Need(stat(context->home.fileSystemRepresentation, &s) == 0 &&
         context->homeID->same(Identity(s), false));
    Need(context->homeID->same(Fstat(home.v), false));
  }
  void checkpoint() const {
    owner();
    checkHome();
    struct Pair {
      int parent;
      const char *name;
      int fd;
      std::shared_ptr<Identity> id;
    };
    for (const auto &p : std::vector<Pair>{
             {home.v, "Library", library.v, libID},
             {library.v, "Application Support", support.v, supportID},
             {support.v, Boot, boot.v, bootID},
             {support.v, Inbox, inbox.v, inboxID}}) {
      if (p.fd < 0)
        continue;
      Need(p.id && p.id->same(Fstat(p.fd), false));
      struct stat s;
      Need(Entry(p.parent, p.name, s) && p.id->same(Identity(s), false));
    }
    if (bootLock.v >= 0) {
      Need(bootLockID && bootLockID->same(Fstat(bootLock.v), true));
      struct stat s;
      Need(Entry(boot.v, Names[0], s) && bootLockID->same(Identity(s), true));
    }
    if (inboxLock.v >= 0) {
      Need(inboxLockID && inboxLockID->same(Fstat(inboxLock.v), true));
      struct stat s;
      Need(Entry(inbox.v, Names[3], s) && inboxLockID->same(Identity(s), true));
    }
  }
  void syncDir(int fd) const {
    phase(@"dir.sync.before");
    Need(fsync(fd) == 0);
    phase(@"dir.sync.after");
  }
  uint64_t available() const {
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
    if (context->config && context->config->available != UINT64_MAX)
      return context->config->available;
#endif
    struct statfs s;
    Need(fstatfs(support.v >= 0 ? support.v : home.v, &s) == 0 &&
         s.f_bsize > 0);
    uint64_t n = (uint64_t)s.f_bavail;
    Need(n <= UINT64_MAX / (uint64_t)s.f_bsize);
    return n * (uint64_t)s.f_bsize;
  }
  void reserve(uint64_t n) const {
    Need(n <= UINT64_MAX - FDIF1::Headroom &&
             available() >= n + FDIF1::Headroom,
         FDIF1::ErrorCode::Capacity);
  }
  void openDir(int parent, const char *name, FD &fd,
               std::shared_ptr<Identity> &id, bool create, bool strict) {
    struct stat s;
    bool exists = Entry(parent, name, s);
    if (!exists) {
      Need(create);
      reserve(0);
      phase(@"mkdir.before");
      Need(mkdirat(parent, name, 0700) == 0);
      phase(@"mkdir.after");
      Need(Entry(parent, name, s));
    }
    Identity before(s);
    Dir(before, strict);
    fd.v = openat(parent, name,
                  O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    Need(fd.v >= 0 && before.same(Fstat(fd.v), false));
    id = std::make_shared<Identity>(before);
    if (!exists)
      syncDir(parent);
  }
  void lockFile(int parent, size_t leaf, FD &fd, std::shared_ptr<Identity> &id,
                bool create) {
    struct stat s;
    bool exists = Entry(parent, Names[leaf], s);
    if (!exists) {
      Need(create);
      reserve(0);
      phase(@"lock.create.before");
      fd.v = openat(parent, Names[leaf],
                    O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_NONBLOCK |
                        O_CLOEXEC,
                    0600);
      Need(fd.v >= 0);
      id = std::make_shared<Identity>(Fstat(fd.v));
      phase(@"lock.create.after");
      Need(Entry(parent, Names[leaf], s) && id->same(Identity(s), true));
    } else {
      File(Identity(s), leaf, leaf == 0 ? bootID->dev : inboxID->dev);
      fd.v = openat(parent, Names[leaf],
                    O_RDWR | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
      Need(fd.v >= 0);
      id = std::make_shared<Identity>(s);
      Need(id->same(Fstat(fd.v), true));
    }
    File(*id, leaf, leaf == 0 ? bootID->dev : inboxID->dev);
    while (flock(fd.v, LOCK_EX | LOCK_NB) != 0) {
      Need(errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR);
      if (std::chrono::steady_clock::now() >= deadline)
        Fail(FDIF1::ErrorCode::Busy);
      std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    phase(@"lock.sync.before");
    Need(fsync(fd.v) == 0);
    phase(@"lock.sync.after");
    syncDir(parent);
  }
  void begin(bool create) {
    FDIP2::RequireNoInboxOwnerOnThisThread();
    home.v = open(context->canonical.fileSystemRepresentation,
                  O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    Need(home.v >= 0);
    checkHome();
    openDir(home.v, "Library", library, libID, create, false);
    openDir(library.v, "Application Support", support, supportID, create,
            false);
    if (create) {
      struct stat existing;
      Need(!Entry(support.v, Inbox, existing));
    }
    openDir(support.v, Boot, boot, bootID, create, true);
    if (create) {
      FD fd(
          openat(boot.v, ".",
                 O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
      Need(fd.v >= 0);
      DIR *d = fdopendir(fd.v);
      Need(d != nullptr);
      fd.v = -1;
      std::unique_ptr<DIR, int (*)(DIR *)> owned(d, closedir);
      size_t count = 0;
      errno = 0;
      for (dirent *entry; (entry = readdir(d));) {
        if (strcmp(entry->d_name, ".") == 0 ||
            strcmp(entry->d_name, "..") == 0) {
          errno = 0;
          continue;
        }
        Need(++count <= 1 && strcmp(entry->d_name, Names[0]) == 0);
        struct stat st;
        Need(Entry(boot.v, Names[0], st));
        File(Identity(st), 0, bootID->dev);
        errno = 0;
      }
      Need(errno == 0);
      Need(closedir(owned.release()) == 0);
    }

    unsigned wait = 3000;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
    if (context->config)
      wait = context->config->waitMilliseconds;
#endif
    deadline =
        std::chrono::steady_clock::now() + std::chrono::milliseconds(wait);
    lockFile(boot.v, 0, bootLock, bootLockID, create);
    active = true;
    checkpoint();
    inventory();
  }
  void ensureOpenInbox(bool create) {
    if (inbox.v >= 0) {
      checkpoint();
      return;
    }
    struct stat s;
    if (!Entry(support.v, Inbox, s)) {
      if (!create)
        return;
    }
    openDir(support.v, Inbox, inbox, inboxID, create, true);
  }
  Inventory inventory() {
    checkpoint();
    ensureOpenInbox(false);
    Inventory out;
    out.hasInbox = inbox.v >= 0;
    for (int domain = 0; domain < 2; domain++) {
      int parent = domain ? inbox.v : boot.v;
      if (parent < 0)
        continue;
      FD fresh(
          openat(parent, ".",
                 O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
      Need(fresh.v >= 0);
      DIR *d = fdopendir(fresh.v);
      Need(d != nullptr);
      fresh.v = -1;
      std::unique_ptr<DIR, int (*)(DIR *)> owned(d, closedir);
      bool ok = true;
      size_t count = 0;
      errno = 0;
      for (dirent *entry; (entry = readdir(d));) {
        if (strcmp(entry->d_name, ".") == 0 ||
            strcmp(entry->d_name, "..") == 0) {
          errno = 0;
          continue;
        }
        size_t i = 9;
        for (size_t k = domain ? 3 : 0; k < (domain ? 9 : 3); k++)
          if (strcmp(entry->d_name, Names[k]) == 0)
            i = k;
        if (i == 9 || out.present[i] || ++count > (domain ? 6 : 3)) {
          ok = false;
          break;
        }
        struct stat st;
        if (!Entry(parent, Names[i], st)) {
          ok = false;
          break;
        }
        File(Identity(st), i, domain ? inboxID->dev : bootID->dev, context->journal);
        out.present[i] = true;
        out.sizes[i] = (uint64_t)st.st_size;
        if (domain)
          out.inbox += out.sizes[i];
        else
          out.sidecar += out.sizes[i];
        errno = 0;
      }
      if (errno)
        ok = false;
      if (closedir(owned.release()) != 0)
        ok = false;
      Need(ok);
      Need(out.sidecar <= 65536 && out.inbox <= FDIF1::TotalCap,
           FDIF1::ErrorCode::Capacity);
    }
    checkpoint();
    return out;
  }
  int parent(size_t i) const { return i < 3 ? boot.v : inbox.v; }
  std::shared_ptr<Node> readNode(Leaf leaf) {
    checkpoint();
    size_t i = Index(leaf);
    Need(i != 0 && i != 3);
    if (i >= 3)
      ensureOpenInbox(false);
    int dir = parent(i);
    if (dir < 0)
      return {};
    struct stat s;
    if (!Entry(dir, Names[i], s))
      return {};
    Identity id(s);
    File(id, i, i < 3 ? bootID->dev : inboxID->dev, context->journal);
    FD fd(
        openat(dir, Names[i], O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    Need(fd.v >= 0 && id.same(Fstat(fd.v), true));
    NSMutableData *bytes = [NSMutableData dataWithLength:(NSUInteger)id.size];
    size_t n = 0;
    while (n < (size_t)id.size) {
      ssize_t got = pread(fd.v, (char *)bytes.mutableBytes + n,
                          (size_t)id.size - n, (off_t)n);
      if (got < 0 && errno == EINTR)
        continue;
      Need(got > 0);
      n += (size_t)got;
    }
    Need(id.same(Fstat(fd.v), true));
    struct stat after;
    Need(Entry(dir, Names[i], after) && id.same(Identity(after), true));
    Need(fd.closeOnce());
    checkpoint();
    return std::make_shared<Node>(leaf, id, bytes);
  }
  void exact(const std::shared_ptr<const Node> &node) {
    Need((bool)node);
    auto now = readNode(node->leaf);
    Need(now && node->identity.same(now->identity, true) &&
             [node->bytes isEqual:now->bytes],
         FDIF1::ErrorCode::Conflict);
  }
  void syncNode(const std::shared_ptr<const Node> &node) {
    exact(node);
    size_t i = Index(node->leaf);
    FD fd(openat(parent(i), Names[i],
                 O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    Need(fd.v >= 0 && node->identity.same(Fstat(fd.v), true));
    phase(@"file.sync.before");
    Need(fsync(fd.v) == 0);
    phase(@"file.sync.after");
    Need(node->identity.same(Fstat(fd.v), true));
    Need(fd.closeOnce());
    exact(node);
  }
  std::shared_ptr<Node> write(Leaf leaf, NSData *bytes) {
    checkpoint();
    Need([bytes isKindOfClass:NSData.class]);
    size_t i = Index(leaf);
    Need(i == 1 || i == 2 || i == 4 || i == 5 || i == 6);
    if (i >= 3)
      Need(inboxHeld);
    auto inv = inventory();
    Need(!inv.present[i]);
    uint64_t n = bytes.length;
    Need(n > 0 && n <= Cap(i) && (i != 4 || n == 36));
    Need(i < 3 ? inv.sidecar <= 65536 - n : inv.inbox <= FDIF1::TotalCap - n,
         FDIF1::ErrorCode::Capacity);
    reserve(n);
    phase(@"write.create.before");
    FD fd(openat(parent(i), Names[i],
                 O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_NONBLOCK |
                     O_CLOEXEC,
                 0600));
    Need(fd.v >= 0);
    Identity created = Fstat(fd.v);
    Need(created.size == 0 && created.uid == geteuid() &&
         created.mode == (S_IFREG | 0600) && created.links == 1);
    phase(@"write.create.after");
    size_t wrote = 0;
    while (wrote < n) {
      size_t chunk = (size_t)n - wrote;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
      if (context->config && context->config->shortWrite)
        chunk = std::min(chunk, context->config->shortWrite);
#endif
      ssize_t got =
          pwrite(fd.v, (const char *)bytes.bytes + wrote, chunk, (off_t)wrote);
      if (got < 0 && errno == EINTR)
        continue;
      Need(got > 0);
      wrote += (size_t)got;
      phase(@"write.chunk");
    }
    Identity finishedID = Fstat(fd.v);
    Need(created.dev == finishedID.dev && created.ino == finishedID.ino &&
         created.uid == finishedID.uid && created.gid == finishedID.gid &&
         created.mode == finishedID.mode && finishedID.links == 1 &&
         (uint64_t)finishedID.size == n);
    phase(@"file.sync.before");
    Need(fsync(fd.v) == 0);
    phase(@"file.sync.after");
    Need(finishedID.same(Fstat(fd.v), true));
    struct stat path;
    Need(Entry(parent(i), Names[i], path) &&
         finishedID.same(Identity(path), true));
    Need(fd.closeOnce());
    syncDir(parent(i));
    auto node = readNode(leaf);
    Need(node && finishedID.same(node->identity, true) &&
         [node->bytes isEqual:bytes]);
    inventory();
    return node;
  }
  std::shared_ptr<Node> publish(Leaf temp, Leaf formal, NSData *bytes) {
    size_t t = Index(temp), f = Index(formal);
    Need((t == 2 && f == 1) || (t == 6 && f == 5));
    auto inv = inventory();
    Need(inv.present[t] && !inv.present[f]);
    auto source = readNode(temp);
    Need(source && [source->bytes isEqual:bytes]);
    syncNode(source);
    reserve(0);
    phase(@"rename.before");
    exact(source);
    struct stat other;
    Need(!Entry(parent(f), Names[f], other));
    Need(renameatx_np(parent(t), Names[t], parent(f), Names[f], RENAME_EXCL) ==
         0);
    phase(@"rename.after");
    syncDir(parent(f));
    Need(!Entry(parent(t), Names[t], other));
    auto node = readNode(formal);
    Need(node && source->identity.same(node->identity, true) &&
         [node->bytes isEqual:bytes]);
    inventory();
    return node;
  }
  void takeInbox(bool create) {
    checkpoint();
    ensureOpenInbox(create);
    Need(inbox.v >= 0 && !inboxHeld);
    claim = FDIP2::Acquire({inboxID->dev, inboxID->ino}, deadline);
    if (create) {
      // BOUND recovery accepts only prefixes of lock -> marker -> temp -> active.
      // A missing earlier leaf is corruption, never authorization to recreate it.
      auto inv = inventory();
      Need(!inv.present[7] && !inv.present[8] &&
           !(inv.present[5] && inv.present[6]));
      if (!inv.present[3])
        Need(!inv.present[4] && !inv.present[5] && !inv.present[6]);
      if (!inv.present[4])
        Need(!inv.present[5] && !inv.present[6]);
    }
    lockFile(inbox.v, 3, inboxLock, inboxLockID, create);
    inboxHeld = true;
    checkpoint();
    inventory();
  }
  bool finish() noexcept {
    if (finished)
      return true;
    active = false;
    bool ok = true;
    if (inboxLock.v >= 0) {
      if (flock(inboxLock.v, LOCK_UN) != 0)
        ok = false;
      if (!inboxLock.closeOnce())
        ok = false;
    }
    if (!inbox.closeOnce())
      ok = false;
    if (bootLock.v >= 0) {
      if (flock(bootLock.v, LOCK_UN) != 0)
        ok = false;
      if (!bootLock.closeOnce())
        ok = false;
    }
    for (FD *fd : {&boot, &support, &library, &home})
      if (!fd->closeOnce())
        ok = false;
    if (claim && !claim->release())
      ok = false;
    claim.reset();
    finished = true;
    return ok;
  }
  std::shared_ptr<Lease> lease() {
    return std::shared_ptr<Lease>(new Lease(shared_from_this()));
  }
};
} // namespace detail
using namespace detail;
Lease::Lease(std::shared_ptr<State> s) : state_(std::move(s)) {}
Lease::~Lease() = default;
void Lease::checkpoint() const { state_->checkpoint(); }
NSString *Lease::app() const {
  checkpoint();
  return [state_->context->app copy];
}
Inventory Lease::inventory() const { return state_->inventory(); }
NSData *Lease::read(Leaf l) const {
  auto n = state_->readNode(l);
  return n ? [NSData dataWithBytes:n->bytes.bytes length:n->bytes.length] : nil;
}
void Lease::preflightInitial(NSUInteger binding, NSUInteger frame) const {
  checkpoint();
  Need(binding > 0 && binding <= 16384 && frame > 0 &&
       frame <= FDIF1::ActiveCap);
  auto i = inventory();
  Need(i.sidecar <= 65536 - binding && i.inbox <= FDIF1::TotalCap - frame - 36,
       FDIF1::ErrorCode::Capacity);
  state_->reserve(binding + frame + 36);
}
void Lease::preflightOSEffect() const {
  inventory();
  state_->reserve(0);
}
void Lease::preflightBound(
    const std::shared_ptr<const FDIBK2::BindingProof> &p) const {
  Need((bool)p);
  NSData *raw = p->checkedBytes();
  NSData *frame = p->activeFrame();
  auto i = inventory();
  Need(!i.hasInbox && i.present[1] && !i.present[2] &&
       [read(Leaf::Binding) isEqual:raw]);
  Need(i.sidecar <= 65536 && frame.length + 36 <= FDIF1::TotalCap,
       FDIF1::ErrorCode::Capacity);
  state_->reserve(frame.length + 36);
}
struct DurableBinding::Value {
  std::weak_ptr<State> owner;
  std::shared_ptr<const Node> node;
  Value(std::shared_ptr<State> s, std::shared_ptr<const Node> n)
      : owner(s), node(std::move(n)) {}
};
DurableBinding::DurableBinding(std::shared_ptr<const Value> v)
    : value_(std::move(v)) {}
NSData *DurableBinding::checkedBytes() const {
  auto s = value_->owner.lock();
  Need((bool)s, FDIF1::ErrorCode::Closed);
  s->checkpoint();
  s->syncNode(value_->node);
  s->syncDir(s->boot.v);
  s->exact(value_->node);
  return [NSData dataWithBytes:value_->node->bytes.bytes
                        length:value_->node->bytes.length];
}
std::shared_ptr<const DurableBinding> Lease::publishBinding(
    const std::shared_ptr<const FDIBK2::BindingProof> &proof) {
  Need((bool)proof);
  NSData *raw = proof->checkedBytes();
  auto inv = inventory();
  Need(!inv.hasInbox && !inv.present[3] && !inv.present[4] && !inv.present[5] &&
       !inv.present[6] && !inv.present[7] && !inv.present[8]);
  Need(!(inv.present[1] && inv.present[2]));
  std::shared_ptr<Node> node;
  if (inv.present[1]) {
    node = state_->readNode(Leaf::Binding);
    Need([node->bytes isEqual:raw]);
  } else {
    if (!inv.present[2])
      state_->write(Leaf::BindingTemp, raw);
    else
      Need([read(Leaf::BindingTemp) isEqual:raw]);
    node = state_->publish(Leaf::BindingTemp, Leaf::Binding, raw);
  }
  auto p = std::shared_ptr<const DurableBinding>(new DurableBinding(
      std::make_shared<DurableBinding::Value>(state_, node)));
  p->checkedBytes();
  return p;
}
void Lease::withBoundInbox(
    const std::shared_ptr<const FDIBK2::BindingProof> &proof,
    const std::function<void()> &work) {
  Need(proof && (bool)work);
  proof->requireBound();
  proof->checkedBytes();
  state_->takeInbox(true);
  work();
  checkpoint();
}
void Lease::withExistingInbox(const std::function<void()> &work) {
  Need((bool)work);
  state_->takeInbox(false);
  work();
  checkpoint();
}
void Lease::installInitial(
    const std::shared_ptr<const FDIBK2::BindingProof> &proof) {
  Need((bool)proof);
  proof->requireBound();
  NSData *raw = proof->checkedBytes();
  auto scope = proof->scope();
  NSData *frame = proof->activeFrame();
  auto inv = inventory();
  Need(state_->inboxHeld && !inv.present[7] && !inv.present[8] &&
       !(inv.present[5] && inv.present[6]));
  NSData *marker = [scope.installation dataUsingEncoding:NSASCIIStringEncoding];
  Need(marker.length == 36);
  if (inv.present[4])
    Need([read(Leaf::Marker) isEqual:marker]);
  else {
    Need(!inv.present[5] && !inv.present[6]);
    state_->write(Leaf::Marker, marker);
  }
  if (inv.present[5])
    Need([read(Leaf::Active) isEqual:frame]);
  else {
    if (inv.present[6])
      Need([read(Leaf::ActiveTemp) isEqual:frame]);
    else
      state_->write(Leaf::ActiveTemp, frame);
    state_->publish(Leaf::ActiveTemp, Leaf::Active, frame);
  }
  Need([read(Leaf::Binding) isEqual:raw]);
}
struct DurableInitial::Value {
  std::weak_ptr<State> owner;
  std::shared_ptr<const Node> binding, marker, active;
  FDIC1::Scope scope;
  NSData *__strong frame;
  Value(std::shared_ptr<State> s, std::shared_ptr<const Node> b,
        std::shared_ptr<const Node> m, std::shared_ptr<const Node> a,
        const FDIC1::Scope &sc, NSData *f)
      : owner(s), binding(std::move(b)), marker(std::move(m)),
        active(std::move(a)), scope(sc),
        frame([NSData dataWithBytes:f.bytes length:f.length]) {}
};
DurableInitial::DurableInitial(std::shared_ptr<const Value> v)
    : value_(std::move(v)) {}
NSData *DurableInitial::checkedBytes() const {
  auto s = value_->owner.lock();
  Need(s && s->inboxHeld, FDIF1::ErrorCode::Closed);
  s->checkpoint();
  auto i = s->inventory();
  Need(i.present[0] && i.present[1] && !i.present[2] && i.present[3] &&
       i.present[4] && i.present[5] && !i.present[6] && !i.present[7] &&
       !i.present[8]);
  for (auto n : {value_->binding, value_->marker, value_->active})
    s->syncNode(n);
  Need(fsync(s->bootLock.v) == 0 && fsync(s->inboxLock.v) == 0);
  s->syncDir(s->boot.v);
  s->syncDir(s->inbox.v);
  s->checkpoint();
  return [NSData dataWithBytes:value_->binding->bytes.bytes
                        length:value_->binding->bytes.length];
}
void DurableInitial::checkedFor(const FDIC1::Scope &s, NSData *frame) const {
  checkedBytes();
  Need([s.appId isEqual:value_->scope.appId] &&
       [s.installation isEqual:value_->scope.installation] &&
       [s.platform isEqual:value_->scope.platform] &&
       [frame isEqual:value_->frame]);
}
std::shared_ptr<const DurableInitial> Lease::durableInitial(
    const std::shared_ptr<const FDIBK2::BindingProof> &proof) const {
  Need((bool)proof);
  proof->requireBound();
  NSData *raw = proof->checkedBytes();
  auto s = proof->scope();
  NSData *frame = proof->activeFrame();
  auto b = state_->readNode(Leaf::Binding), m = state_->readNode(Leaf::Marker),
       a = state_->readNode(Leaf::Active);
  Need(b && m && a && [b->bytes isEqual:raw] &&
       [m->bytes
           isEqual:[s.installation dataUsingEncoding:NSASCIIStringEncoding]] &&
       [a->bytes isEqual:frame]);
  auto result = std::shared_ptr<const DurableInitial>(new DurableInitial(
      std::make_shared<DurableInitial::Value>(state_, b, m, a, s, frame)));
  result->checkedBytes();
  return result;
}
Files::Files(std::shared_ptr<const Context> c) : context_(std::move(c)) {}
std::shared_ptr<Files> Files::ForCurrentApp() {
  return std::shared_ptr<Files>(new Files(
      Capture(NSHomeDirectory(), NSBundle.mainBundle.bundleIdentifier, false)));
}
std::shared_ptr<Files> Files::ForCurrentAppJournalExisting() {
  auto c = Capture(NSHomeDirectory(), NSBundle.mainBundle.bundleIdentifier, false);
  c->journal = true;
  return std::shared_ptr<Files>(new Files(c));
}
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
std::shared_ptr<Files> Files::SyntheticJournalExisting(NSString *home, NSString *app) {
  auto c = Capture(home, app, true);
  c->journal = true;
  return std::shared_ptr<Files>(new Files(c));
}
#endif
static void Run(const std::shared_ptr<const Context> &context, bool create,
                const std::function<void(std::shared_ptr<Lease>)> &work) {
  Need((bool)work);
  auto s = std::make_shared<State>(context);
  std::exception_ptr error;
  NSException *objc = nil;
  @try {
    try {
      s->begin(create);
      work(s->lease());
      s->checkpoint();
    } catch (...) {
      error = std::current_exception();
    }
  } @catch (NSException *e) {
    objc = e;
  }
  s->active = false;
  bool closed = s->finish();
  if (context->journal && !closed)
    throw FDIF1::Error(FDIF1::ErrorCode::Closed);
  if (objc)
    @throw objc;
  if (error)
    std::rethrow_exception(error);
  Need(closed);
}
void Files::lockedFreshOrUnbound(
    const std::function<void(std::shared_ptr<Lease>)> &w) {
  Run(context_, true, w);
}
void Files::lockedExisting(
    const std::function<void(std::shared_ptr<Lease>)> &w) {
  Run(context_, false, w);
}
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
std::shared_ptr<Files> Files::Synthetic(NSString *home, NSString *app,
                                        std::shared_ptr<TestConfig> config) {
  auto c = Capture(home, app, true);
  c->config = std::move(config);
  return std::shared_ptr<Files>(new Files(c));
}
#endif
} // namespace FDIBF2
