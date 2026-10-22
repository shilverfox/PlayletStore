#import "FoundationDeepLinkInboxFilesV1.h"
#include <atomic>
#include <fcntl.h>
#include <fstream>
#include <iostream>
#include <optional>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>
#include <vector>
using namespace FDIF1;
extern char **environ;
extern bool C05CrossTUReentry(NSString *, const FDIC1::Scope &);
static NSString *const BID = @"org.example.synthetic.inbox";
static NSString *const IID = @"12345678-1234-1234-1234-123456789abc";
static FDIC1::Scope scope() { return FDIC1::Scope(BID, IID, @"ios"); }
static void check(bool b) {
  if (!b)
    throw std::runtime_error("E_TEST_ASSERT");
}
static NSData *data(size_t n, char c = 'x') {
  return [NSData dataWithBytes:std::string(n, c).data() length:n];
}
static bool rejects(std::function<void()> work,
                    std::optional<ErrorCode> code = {}) {
  try {
    work();
  } catch (const Error &e) {
    return !code || e.code() == *code;
  }
  return false;
}
struct Fixture {
  NSString *home, *support, *root;
  std::shared_ptr<TestConfig> config = std::make_shared<TestConfig>();
  Fixture(bool active = true, bool prepare = false) {
    char p[] = "/private/tmp/c05-inbox-files-native-XXXXXX";
    check(mkdtemp(p));
    home = [NSString stringWithUTF8String:p];
    auto mkdir = [&](NSString *path) {
      check(::mkdir(path.fileSystemRepresentation, 0700) == 0);
    };
    mkdir([home stringByAppendingPathComponent:@"Library"]);
    support =
        [home stringByAppendingPathComponent:@"Library/Application Support"];
    mkdir(support);
    root = [support
        stringByAppendingPathComponent:@"foundation-deeplink-inbox-v1"];
    mkdir(root);
    put("inbox.lock", [NSData data]);
    put("installation.id", [IID dataUsingEncoding:NSASCIIStringEncoding]);
    if (active)
      put("inbox.enc", data(11, 'a'));
    if (prepare)
      put("inbox.prepare.enc", data(13, 'p'));
  }
  ~Fixture() {
    [[NSFileManager defaultManager] removeItemAtPath:home error:nil];
  }
  NSString *path(const char *name) const {
    return [root
        stringByAppendingPathComponent:[NSString stringWithUTF8String:name]];
  }
  void put(const char *name, NSData *bytes, mode_t mode = 0600) {
    int fd = open(path(name).fileSystemRepresentation,
                  O_WRONLY | O_CREAT | O_TRUNC, mode);
    check(fd >= 0);
    const char *p = static_cast<const char *>(bytes.bytes);
    size_t at = 0;
    while (at < bytes.length) {
      auto n = write(fd, p + at, bytes.length - at);
      check(n > 0);
      at += n;
    }
    check(close(fd) == 0);
    check(chmod(path(name).fileSystemRepresentation, mode) == 0);
  }
  void remove(const char *name) {
    check(unlink(path(name).fileSystemRepresentation) == 0);
  }
  NSData *get(const char *name) {
    return [NSData dataWithContentsOfFile:path(name)];
  }
  std::shared_ptr<Files> files() {
    return TestAccess::OpenSyntheticExisting(home, BID, scope(), config);
  }
};
static gid_t alternateGroup() {
  int n = getgroups(0, nullptr);
  check(n > 0);
  std::vector<gid_t> groups(static_cast<size_t>(n));
  check(getgroups(n, groups.data()) == n);
  for (auto g : groups)
    if (g != getegid())
      return g;
  throw std::runtime_error("E_TEST_ALTERNATE_GROUP_REQUIRED");
}
static int fdCount() {
  int count = 0;
  for (int i = 0; i < 1024; i++)
    if (fcntl(i, F_GETFD) >= 0)
      count++;
  return count;
}
int main(int argc, char **argv) {
  @autoreleasepool {
    if (argc == 3 && !strcmp(argv[1], "--check-no-inbox-fds")) {
      NSString *home = [NSString stringWithUTF8String:argv[2]];
      NSArray *names = @[
        home, [home stringByAppendingPathComponent:@"Library"],
        [home stringByAppendingPathComponent:@"Library/Application Support"],
        [home stringByAppendingPathComponent:
                  @"Library/Application Support/foundation-deeplink-inbox-v1"],
        [home stringByAppendingPathComponent:
                  @"Library/Application "
                  @"Support/foundation-deeplink-inbox-v1/inbox.lock"]
      ];
      for (NSString *path in names) {
        struct stat target;
        check(stat(path.fileSystemRepresentation, &target) == 0);
        for (int fd = 3; fd < 1024; fd++) {
          struct stat actual;
          if (fstat(fd, &actual) == 0 && target.st_dev == actual.st_dev &&
              target.st_ino == actual.st_ino)
            return 3;
        }
      }
      return 0;
    }
    if (argc == 3) {
      NSString *home = [NSString stringWithUTF8String:argv[2]];
      auto cfg = std::make_shared<TestConfig>();
      cfg->waitMilliseconds = 120;
      auto f = TestAccess::OpenSyntheticExisting(home, BID, scope(), cfg);
      if (!strcmp(argv[1], "--hold")) {
        f->withExistingLease([](auto lease) {
          lease->checkpoint();
          std::cout << "locked\n" << std::flush;
          std::string line;
          std::getline(std::cin, line);
        });
        return 0;
      }
      bool busy = rejects(
          [&] { f->withExistingLease([](auto l) { l->checkpoint(); }); },
          ErrorCode::Busy);
      std::cout << (busy ? "busy" : "acquired") << "\n";
      return 0;
    }
    NSMutableArray *passed = [NSMutableArray array],
                   *failed = [NSMutableArray array];
    auto test = [&](NSString *name, std::function<void()> work) {
      @try {
        try {
          work();
          [passed addObject:name];
        } catch (...) {
          [failed addObject:name];
        }
      } @catch (NSException *) {
        [failed addObject:name];
      }
    };
    test(@"production-no-bundle-no-fallback",
         [] { check(rejects([] { Files::ForCurrentAppExisting(scope()); })); });
    test(@"active-inventory-marker-copy", [] {
      Fixture f;
      auto files = f.files();
      check(files->inspectExisting().status == Status::ReadableActive);
      files->withExistingLease([&](auto l) {
        check([l->installationObserved() isEqual:IID]);
        auto a = l->observe(Slot::Active);
        check(a.present() && [a.bytes() isEqual:f.get("inbox.enc")]);
        auto inv = l->inventory();
        check(inv.total == 47 && inv.present[0]);
      });
    });
    test(@"missing-root-inspect-zero-create", [] {
      Fixture f;
      check([[NSFileManager defaultManager] removeItemAtPath:f.root error:nil]);
      check(f.files()->inspectExisting().status == Status::Absent);
      check(rejects([&] { f.files()->withExistingLease([](auto) {}); }));
      check(![[NSFileManager defaultManager] fileExistsAtPath:f.root]);
    });
    for (const char *name : {"inbox.lock", "installation.id"})
      test([@"missing-no-create-" stringByAppendingString:@(name)], [=] {
        Fixture f;
        f.remove(name);
        auto fs = f.files();
        check(fs->inspectExisting().status == Status::Incomplete);
        check(rejects([&] { fs->withExistingLease([](auto) {}); }));
        check(![[NSFileManager defaultManager] fileExistsAtPath:f.path(name)]);
      });
    test(@"only-temp-incomplete-no-lease", [] {
      Fixture f(false);
      f.put(".inbox-state.part", data(2));
      check(f.files()->inspectExisting().status == Status::Incomplete);
      check(rejects([&] { f.files()->withExistingLease([](auto) {}); }));
    });
    for (int op = 0; op < 7; op++)
      test([NSString stringWithFormat:@"prepare-only-mutation-%d", op], [=] {
        Fixture f(false, true);
        auto before = f.get("inbox.prepare.enc");
        f.files()->withExistingLease([&](auto l) {
          auto p = l->observe(Slot::Prepare), t = l->observe(Slot::PrepareTemp);
          check(l->inventory().total == 49);
          check(rejects(
              [&] {
                switch (op) {
                case 0:
                  l->preflightTemp(TempKind::Active, 2);
                  break;
                case 1:
                  l->writeExclusiveTemp(TempKind::Active, data(2));
                  break;
                case 2:
                  l->publishExact(TempKind::Prepare, t, p);
                  break;
                case 3:
                  l->syncExact(p);
                  break;
                case 4:
                  l->removeExact(p);
                  break;
                case 5:
                  l->removeExact(t);
                  break;
                case 6:
                  l->syncParent();
                }
              },
              ErrorCode::ReadOnly));
        });
        check([before isEqual:f.get("inbox.prepare.enc")]);
      });
    test(@"escaped-handle-closed-zero-io", [] {
      Fixture f;
      std::shared_ptr<Lease> saved;
      f.files()->withExistingLease([&](auto l) { saved = l; });
      int calls = 0;
      f.config->phase = [&](auto) { calls++; };
      check(rejects([&] { saved->checkpoint(); }, ErrorCode::Closed));
      check(rejects([&] { saved->observe(Slot::Active); }, ErrorCode::Closed));
      check(calls == 0);
    });
    test(@"cross-thread-owner-zero-io", [] {
      Fixture f;
      f.files()->withExistingLease([&](auto l) {
        int calls = 0;
        f.config->phase = [&](auto) { calls++; };
        bool refused = false;
        std::thread t([&] {
          refused = rejects([&] { l->checkpoint(); }, ErrorCode::Owner);
        });
        t.join();
        f.config->phase = {};
        check(refused && calls == 0);
      });
    });
    test(@"old-observation-other-lease-rejected-fresh-replay", [] {
      Fixture f;
      std::optional<Observation> old;
      f.files()->withExistingLease(
          [&](auto l) { old = l->observe(Slot::Active); });
      f.files()->withExistingLease([&](auto l) {
        check(rejects([&] { l->syncExact(*old); }, ErrorCode::Owner));
        int fs = 0, ds = 0;
        f.config->phase = [&](auto p) {
          if (p == TestPhase::FileSync)
            fs++;
          if (p == TestPhase::DirSync)
            ds++;
        };
        l->syncExact(l->observe(Slot::Active));
        f.config->phase = {};
        check(fs == 1 && ds == 1);
      });
    });
    test(@"same-root-cross-instance-reentry", [] {
      Fixture f;
      f.files()->withExistingLease([&](auto) {
        check(rejects([&] { f.files()->withExistingLease([](auto) {}); },
                      ErrorCode::Busy));
      });
    });
    test(@"same-root-cross-TU-registry", [] {
      Fixture f;
      f.files()->withExistingLease(
          [&](auto) { check(C05CrossTUReentry(f.home, scope())); });
    });
    test(@"thread-contention-bounded-and-reacquire", [] {
      Fixture f;
      auto fs = f.files();
      f.config->waitMilliseconds = 40;
      fs->withExistingLease([&](auto) {
        bool busy = false;
        std::thread t([&] {
          busy = rejects([&] { fs->withExistingLease([](auto) {}); },
                         ErrorCode::Busy);
        });
        t.join();
        check(busy);
      });
      fs->withExistingLease([](auto l) { l->checkpoint(); });
    });
    test(@"callback-cpp-exception-closes-and-unlocks", [] {
      Fixture f;
      std::shared_ptr<Lease> escaped;
      try {
        f.files()->withExistingLease([&](auto l) {
          escaped = l;
          throw std::runtime_error("caller");
        });
      } catch (const std::runtime_error &e) {
        check(!strcmp(e.what(), "caller"));
      }
      check(rejects([&] { escaped->checkpoint(); }, ErrorCode::Closed));
      f.files()->withExistingLease([](auto) {});
    });
    test(@"callback-objc-exception-closes-and-unlocks", [] {
      Fixture f;
      std::shared_ptr<Lease> escaped;
      @try {
        f.files()->withExistingLease([&](auto l) {
          escaped = l;
          @throw [NSException exceptionWithName:@"SyntheticCaller"
                                         reason:nil
                                       userInfo:nil];
        });
        check(false);
      } @catch (NSException *e) {
        check([e.name isEqual:@"SyntheticCaller"]);
      }
      check(rejects([&] { escaped->checkpoint(); }, ErrorCode::Closed));
      f.files()->withExistingLease([](auto) {});
    });
    for (const char *name : {".DS_Store", "INBOX.enc", "unknown", "nested"})
      test([@"unknown-blocked-" stringByAppendingString:@(name)], [=] {
        Fixture f;
        if (!strcmp(name, "INBOX.enc"))
          f.remove("inbox.enc");
        f.put(name, data(1));
        check(f.files()->inspectExisting().status == Status::Blocked);
      });
    for (mode_t mode : {0644, 0400, 0660, 04600, 02600, 01600})
      test([NSString stringWithFormat:@"file-fullmode-%o", mode], [=] {
        Fixture f;
        check(chown(f.path("inbox.enc").fileSystemRepresentation, (uid_t)-1,
                    getegid()) == 0);
        check(chmod(f.path("inbox.enc").fileSystemRepresentation, mode) == 0);
        check(f.files()->inspectExisting().status == Status::Blocked);
      });
    for (mode_t mode : {0755, 0770, 01700})
      test([NSString stringWithFormat:@"root-fullmode-%o", mode], [=] {
        Fixture f;
        check(chmod(f.root.fileSystemRepresentation, mode) == 0);
        check(f.files()->inspectExisting().status == Status::Blocked);
        check(chmod(f.root.fileSystemRepresentation, 0700) == 0);
      });
    test(@"support-group-writable-blocked", [] {
      Fixture f;
      check(chmod(f.support.fileSystemRepresentation, 0770) == 0);
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    test(@"leaf-symlink-no-follow", [] {
      Fixture f;
      f.remove("inbox.enc");
      check(symlink("installation.id",
                    f.path("inbox.enc").fileSystemRepresentation) == 0);
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    test(@"leaf-hardlink-blocked", [] {
      Fixture f;
      f.remove("inbox.enc");
      check(link(f.path("installation.id").fileSystemRepresentation,
                 f.path("inbox.enc").fileSystemRepresentation) == 0);
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    test(@"leaf-fifo-no-block", [] {
      Fixture f;
      f.remove("inbox.enc");
      check(mkfifo(f.path("inbox.enc").fileSystemRepresentation, 0600) == 0);
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    test(@"leaf-socket-blocked", [] {
      Fixture f;
      f.remove("inbox.enc");
      int fd = socket(AF_UNIX, SOCK_STREAM, 0);
      check(fd >= 0);
      sockaddr_un a{};
      a.sun_family = AF_UNIX;
      strlcpy(a.sun_path, f.path("inbox.enc").fileSystemRepresentation,
              sizeof a.sun_path);
      check(bind(fd, (sockaddr *)&a, sizeof a) == 0);
      check(f.files()->inspectExisting().status == Status::Blocked);
      check(close(fd) == 0);
    });
    test(@"parent-symlink-blocked", [] {
      Fixture f;
      NSString *old =
          [f.home stringByAppendingPathComponent:@"support-original"];
      check(rename(f.support.fileSystemRepresentation,
                   old.fileSystemRepresentation) == 0);
      check(symlink(old.fileSystemRepresentation,
                    f.support.fileSystemRepresentation) == 0);
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    test(@"root-symlink-blocked", [] {
      Fixture f;
      NSString *old =
          [f.support stringByAppendingPathComponent:@"root-original"];
      check(rename(f.root.fileSystemRepresentation,
                   old.fileSystemRepresentation) == 0);
      check(symlink(old.fileSystemRepresentation,
                    f.root.fileSystemRepresentation) == 0);
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    test(@"scope-bundle-platform-and-marker", [] {
      Fixture f;
      check(rejects([&] {
        TestAccess::OpenSyntheticExisting(f.home, @"other", scope());
      }));
      check(rejects([&] {
        TestAccess::OpenSyntheticExisting(f.home, BID,
                                          FDIC1::Scope(BID, IID, @"android"));
      }));
      f.put("installation.id", [@"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
                                   dataUsingEncoding:NSASCIIStringEncoding]);
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    for (const char *name : {"inbox.lock", "installation.id"})
      test([@"held-identity-swap-" stringByAppendingString:@(name)], [=] {
        Fixture f;
        check(rejects([&] {
          f.files()->withExistingLease([&](auto l) {
            NSData *b = f.get(name);
            f.remove(name);
            f.put(name, b);
            l->checkpoint();
          });
        }));
      });
    test(@"held-parent-replacement-blocked", [] {
      Fixture f;
      check(rejects([&] {
        f.files()->withExistingLease([&](auto l) {
          NSString *old =
              [f.support stringByAppendingPathComponent:@"displaced"];
          check(rename(f.root.fileSystemRepresentation,
                       old.fileSystemRepresentation) == 0);
          check(mkdir(f.root.fileSystemRepresentation, 0700) == 0);
          l->checkpoint();
        });
      }));
    });
    test(@"exclusive-temp-short-write-and-eintr", [] {
      Fixture f;
      f.config->shortWriteChunk = 3;
      f.config->firstWriteEINTR = true;
      f.files()->withExistingLease([&](auto l) {
        auto t = l->writeExclusiveTemp(TempKind::Active, data(71, 'z'));
        check(t.present() && [t.bytes() isEqual:data(71, 'z')]);
        check(rejects([&] { l->writeExclusiveTemp(TempKind::Active, data(2)); },
                      ErrorCode::Conflict));
      });
    });
    test(@"publish-existing-and-absent", [] {
      Fixture f;
      f.files()->withExistingLease([&](auto l) {
        auto a = l->observe(Slot::Active);
        auto t = l->writeExclusiveTemp(TempKind::Active, data(7, 'b'));
        auto next = l->publishExact(TempKind::Active, t, a);
        check([next.bytes() isEqual:data(7, 'b')]);
        auto p = l->observe(Slot::Prepare);
        check(!p.present());
        auto pt = l->writeExclusiveTemp(TempKind::Prepare, data(9, 'c'));
        auto pn = l->publishExact(TempKind::Prepare, pt, p);
        check([pn.bytes() isEqual:data(9, 'c')]);
        check(!l->observe(Slot::PrepareTemp).present());
      });
    });
    test(@"publish-old-bytes-changed-conflict", [] {
      Fixture f;
      f.files()->withExistingLease([&](auto l) {
        auto a = l->observe(Slot::Active);
        auto t = l->writeExclusiveTemp(TempKind::Active, data(3));
        f.put("inbox.enc", data(11, 'n'));
        check(rejects([&] { l->publishExact(TempKind::Active, t, a); },
                      ErrorCode::Conflict));
      });
      check([f.get(".inbox-state.part") isEqual:data(3)]);
    });
    test(@"publish-expected-absent-no-overwrite", [] {
      Fixture f;
      f.files()->withExistingLease([&](auto l) {
        auto p = l->observe(Slot::Prepare),
             t = l->writeExclusiveTemp(TempKind::Prepare, data(3));
        f.put("inbox.prepare.enc", data(8, 'k'));
        check(rejects([&] { l->publishExact(TempKind::Prepare, t, p); },
                      ErrorCode::Conflict));
      });
      check([f.get("inbox.prepare.enc") isEqual:data(8, 'k')]);
    });
    test(@"remove-never-active", [] {
      Fixture f;
      f.files()->withExistingLease([&](auto l) {
        check(rejects([&] { l->removeExact(l->observe(Slot::Active)); },
                      ErrorCode::Conflict));
      });
    });
    test(@"remove-present-and-fresh-absent-sync", [] {
      Fixture f(true, true);
      std::optional<Observation> old;
      f.files()->withExistingLease([&](auto l) {
        old = l->observe(Slot::Prepare);
        l->removeExact(*old);
      });
      f.files()->withExistingLease([&](auto l) {
        check(rejects([&] { l->removeExact(*old); }, ErrorCode::Owner));
        int sync = 0;
        f.config->phase = [&](auto p) {
          if (p == TestPhase::DirSync)
            sync++;
        };
        auto absent = l->observe(Slot::Prepare);
        check(!absent.present());
        l->removeExact(absent);
        f.config->phase = {};
        check(sync == 1);
      });
    });
    for (size_t i = 0; i < 4; i++)
      for (int delta : {-1, 0, 1})
        test([NSString stringWithFormat:@"leaf-cap-%zu-%d", i, delta], [=] {
          Fixture f;
          const char *names[] = {"inbox.enc", "inbox.prepare.enc",
                                 ".inbox-state.part", ".inbox-prepare.part"};
          size_t cap = i % 2 ? PrepareCap : ActiveCap;
          f.put(names[i], data(cap + delta));
          check(f.files()->inspectExisting().status ==
                (delta <= 0 ? Status::ReadableActive : Status::Blocked));
        });
    for (const char *name : {"inbox.enc", "inbox.prepare.enc",
                             ".inbox-state.part", ".inbox-prepare.part"})
      test([@"zero-leaf-" stringByAppendingString:@(name)], [=] {
        Fixture f;
        f.put(name, data(0));
        check(f.files()->inspectExisting().status == Status::Blocked);
      });
    for (int delta : {0, 1})
      test([NSString stringWithFormat:@"total-cap-%d", delta], [=] {
        Fixture f;
        f.put("inbox.enc", data(ActiveCap));
        f.put("inbox.prepare.enc", data(PrepareCap));
        f.put(".inbox-state.part", data(ActiveCap));
        f.put(".inbox-prepare.part",
              data(TotalCap - 36 - 2 * ActiveCap - PrepareCap + delta));
        check(f.files()->inspectExisting().status ==
              (delta ? Status::Blocked : Status::ReadableActive));
      });
    for (int delta : {-1, 0, 1})
      test([NSString stringWithFormat:@"available-headroom-%d", delta], [=] {
        Fixture f;
        f.config->availableOverride = 17 + Headroom + delta;
        f.files()->withExistingLease([&](auto l) {
          if (delta < 0)
            check(rejects([&] { l->preflightTemp(TempKind::Active, 17); },
                          ErrorCode::Capacity));
          else
            check(l->preflightTemp(TempKind::Active, 17).incoming == 17);
        });
      });
    test(@"peak-total-counts-formal-and-other-temp", [] {
      Fixture f;
      f.put("inbox.enc", data(ActiveCap));
      f.put("inbox.prepare.enc", data(PrepareCap));
      f.put(".inbox-prepare.part", data(PrepareCap));
      check(f.files()->inspectExisting().status == Status::ReadableActive);
      f.files()->withExistingLease([&](auto l) {
        check(rejects(
            [&] {
              l->preflightTemp(TempKind::Active,
                               TotalCap - (ActiveCap + 2 * PrepareCap + 36) +
                                   1);
            },
            ErrorCode::Capacity));
      });
    });
    for (auto phase :
         {TestPhase::Write, TestPhase::FileSync, TestPhase::DirSync})
      test([NSString stringWithFormat:@"temp-fault-retains-%d", (int)phase],
           [=] {
             Fixture f;
             bool armed = true;
             f.config->phase = [&](auto p) {
               if (armed && p == phase) {
                 armed = false;
                 throw Error(ErrorCode::Blocked);
               }
             };
             check(rejects([&] {
               f.files()->withExistingLease([&](auto l) {
                 l->writeExclusiveTemp(TempKind::Active, data(19));
               });
             }));
             check([[NSFileManager defaultManager]
                 fileExistsAtPath:f.path(".inbox-state.part")]);
             check([f.get("inbox.enc") isEqual:data(11, 'a')]);
           });
    for (auto phase :
         {TestPhase::BeforeRename, TestPhase::AfterRename, TestPhase::DirSync})
      test([NSString stringWithFormat:@"publish-fault-unknown-%d", (int)phase],
           [=] {
             Fixture f;
             check(rejects([&] {
               f.files()->withExistingLease([&](auto l) {
                 auto old = l->observe(Slot::Active),
                      t = l->writeExclusiveTemp(TempKind::Active, data(6, 'z'));
                 f.config->phase = [&](auto p) {
                   if (p == phase)
                     throw Error(ErrorCode::Blocked);
                 };
                 l->publishExact(TempKind::Active, t, old);
               });
             }));
             f.config->phase = {};
             check([f.get("inbox.enc") isEqual:phase == TestPhase::BeforeRename
                                                   ? data(11, 'a')
                                                   : data(6, 'z')]);
             f.files()->withExistingLease(
                 [&](auto l) { l->syncExact(l->observe(Slot::Active)); });
           });
    for (auto phase :
         {TestPhase::BeforeUnlink, TestPhase::AfterUnlink, TestPhase::DirSync})
      test([NSString
               stringWithFormat:@"cleanup-fault-retry-fresh-%d", (int)phase],
           [=] {
             Fixture f(true, true);
             check(rejects([&] {
               f.files()->withExistingLease([&](auto l) {
                 auto p = l->observe(Slot::Prepare);
                 f.config->phase = [&](auto p) {
                   if (p == phase)
                     throw Error(ErrorCode::Blocked);
                 };
                 l->removeExact(p);
               });
             }));
             f.config->phase = {};
             check((f.get("inbox.prepare.enc") != nil) ==
                   (phase == TestPhase::BeforeUnlink));
             f.files()->withExistingLease(
                 [&](auto l) { l->removeExact(l->observe(Slot::Prepare)); });
             check(!f.get("inbox.prepare.enc"));
           });
    test(@"repeated-inventory-no-shared-dir-offset-or-fd-leak", [] {
      Fixture f;
      int before = fdCount();
      for (int i = 0; i < 40; i++)
        f.files()->withExistingLease([](auto l) {
          for (int j = 0; j < 5; j++)
            check(l->inventory().total == 47);
        });
      check(fdCount() == before);
    });
    test(@"errors-fixed-no-path-payload", [] {
      Fixture f;
      f.put("private-name", data(1));
      try {
        f.files()->withExistingLease([](auto) {});
        check(false);
      } catch (const Error &e) {
        check(!strcmp(e.what(), "E_BLOCKED"));
      }
    });

    test(@"marker-inplace-scope-change-blocked", [] {
      Fixture f;
      check(rejects([&] {
        f.files()->withExistingLease([&](auto l) {
          f.put("installation.id",
                [@"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
                    dataUsingEncoding:NSASCIIStringEncoding]);
          l->checkpoint();
        });
      }));
    });
    test(@"exclusive-rename-real-syscall-rejects-racing-target", [] {
      Fixture f;
      f.files()->withExistingLease([&](auto l) {
        auto p = l->observe(Slot::Prepare),
             t = l->writeExclusiveTemp(TempKind::Prepare, data(5, 't'));
        f.config->phase = [&](auto p) {
          if (p == TestPhase::RenameSyscall)
            f.put("inbox.prepare.enc", data(7, 'r'));
        };
        check(rejects([&] { l->publishExact(TempKind::Prepare, t, p); },
                      ErrorCode::Conflict));
        f.config->phase = {};
      });
      check([f.get("inbox.prepare.enc") isEqual:data(7, 'r')]);
      check([f.get(".inbox-prepare.part") isEqual:data(5, 't')]);
    });
    for (int code : {ENOSPC, EDQUOT, EIO})
      test(
          [NSString stringWithFormat:@"modeled-write-errno-%d-partial-retained",
                                     code],
          [=] {
            Fixture f;
            f.config->shortWriteChunk = 3;
            f.config->writeErrorAfterBytes = 3;
            f.config->writeError = code;
            check(rejects([&] {
              f.files()->withExistingLease([&](auto l) {
                l->writeExclusiveTemp(TempKind::Active, data(19));
              });
            }));
            check(f.get(".inbox-state.part").length == 3);
            check([f.get("inbox.enc") isEqual:data(11, 'a')]);
          });
    for (int kind = 0; kind < 4; kind++)
      test([NSString stringWithFormat:@"modeled-syscall-error-%d", kind], [=] {
        Fixture f(true, true);
        check(rejects([&] {
          f.files()->withExistingLease([&](auto l) {
            auto t = l->writeExclusiveTemp(TempKind::Active, data(5));
            auto old = l->observe(Slot::Active);
            if (kind == 0) {
              f.config->fileSyncError = EIO;
              l->syncExact(old);
            }
            if (kind == 1) {
              f.config->dirSyncError = EIO;
              l->syncParent();
            }
            if (kind == 2) {
              f.config->renameError = ENOTSUP;
              l->publishExact(TempKind::Active, t, old);
            }
            if (kind == 3) {
              f.config->unlinkError = EIO;
              l->removeExact(l->observe(Slot::Prepare));
            }
          });
        }));
        check([f.get("inbox.enc") isEqual:data(11, 'a')]);
        check(f.get(".inbox-state.part").length == 5);
        check(f.get("inbox.prepare.enc").length == 13);
      });
    test(@"closed-all-methods-zero-io", [] {
      Fixture f;
      std::shared_ptr<Lease> saved;
      std::optional<Observation> active, temp;
      f.files()->withExistingLease([&](auto l) {
        saved = l;
        active = l->observe(Slot::Active);
        temp = l->observe(Slot::ActiveTemp);
      });
      int calls = 0;
      f.config->phase = [&](auto) { calls++; };
      for (int op = 0; op < 9; op++)
        check(rejects(
            [&] {
              switch (op) {
              case 0:
                saved->checkpoint();
                break;
              case 1:
                saved->installationObserved();
                break;
              case 2:
                saved->inventory();
                break;
              case 3:
                saved->observe(Slot::Active);
                break;
              case 4:
                saved->preflightTemp(TempKind::Active, 1);
                break;
              case 5:
                saved->writeExclusiveTemp(TempKind::Active, data(1));
                break;
              case 6:
                saved->publishExact(TempKind::Active, *temp, *active);
                break;
              case 7:
                saved->syncExact(*active);
                break;
              case 8:
                saved->removeExact(*temp);
                break;
              }
            },
            ErrorCode::Closed));
      check(calls == 0);
    });
    test(@"prior-lease-observation-rejected-before-io", [] {
      Fixture f;
      std::optional<Observation> old;
      f.files()->withExistingLease(
          [&](auto l) { old = l->observe(Slot::Active); });
      f.files()->withExistingLease([&](auto l) {
        int calls = 0;
        f.config->phase = [&](auto) { calls++; };
        check(rejects([&] { l->syncExact(*old); }, ErrorCode::Owner));
        f.config->phase = {};
        check(calls == 0);
      });
    });

    test(@"held-root-gid-change-blocked", [] {
      Fixture f;
      check(chown(f.root.fileSystemRepresentation, (uid_t)-1, getegid()) == 0);
      check(rejects([&] {
        f.files()->withExistingLease([&](auto l) {
          check(chown(f.root.fileSystemRepresentation, (uid_t)-1,
                      alternateGroup()) == 0);
          l->checkpoint();
        });
      }));
    });
    test(@"held-leaf-gid-change-conflicts", [] {
      Fixture f;
      check(chown(f.path("inbox.enc").fileSystemRepresentation, (uid_t)-1,
                  getegid()) == 0);
      f.files()->withExistingLease([&](auto l) {
        auto before = l->observe(Slot::Active);
        check(chown(f.path("inbox.enc").fileSystemRepresentation, (uid_t)-1,
                    12) == 0);
        check(rejects([&] { l->syncExact(before); }, ErrorCode::Conflict));
      });
    });
    test(@"read-race-fifo-nonblocking", [] {
      Fixture f;
      check(rejects([&] {
        f.files()->withExistingLease([&](auto l) {
          bool changed = false;
          int reads = 0;
          f.config->phase = [&](auto p) {
            if (p == TestPhase::Read && ++reads == 2 && !changed) {
              changed = true;
              f.remove("inbox.enc");
              check(mkfifo(f.path("inbox.enc").fileSystemRepresentation,
                           0600) == 0);
            }
          };
          l->observe(Slot::Active);
        });
      }));
    });
    test(@"temp-preopen-symlink-exclusive-no-target-write", [] {
      Fixture f;
      f.config->phase = [&](auto p) {
        if (p == TestPhase::BeforeWrite)
          check(symlink("installation.id",
                        f.path(".inbox-state.part").fileSystemRepresentation) ==
                0);
      };
      check(rejects([&] {
        f.files()->withExistingLease(
            [&](auto l) { l->writeExclusiveTemp(TempKind::Active, data(9)); });
      }));
      check([f.get("installation.id")
          isEqual:[IID dataUsingEncoding:NSASCIIStringEncoding]]);
    });
    test(@"defensive-input-and-observed-bytes", [] {
      Fixture f;
      NSMutableData *raw = [data(5, 'a') mutableCopy];
      f.files()->withExistingLease([&](auto l) {
        f.config->phase = [&](auto p) {
          if (p == TestPhase::BeforeWrite)
            memset(raw.mutableBytes, 'b', raw.length);
        };
        auto t = l->writeExclusiveTemp(TempKind::Active, raw);
        f.config->phase = {};
        check([t.bytes() isEqual:data(5, 'a')]);
        NSMutableData *copy = [t.bytes() mutableCopy];
        memset(copy.mutableBytes, 'z', copy.length);
        check([t.bytes() isEqual:data(5, 'a')]);
      });
    });
    test(@"nested-other-root-restores-callback-owner", [] {
      Fixture a, b;
      a.files()->withExistingLease([&](auto outer) {
        b.files()->withExistingLease([](auto inner) { inner->checkpoint(); });
        outer->checkpoint();
      });
    });
    test(@"preflight-slot-lower-upper-bounds", [] {
      Fixture f;
      f.files()->withExistingLease([&](auto l) {
        for (auto k : {TempKind::Active, TempKind::Prepare}) {
          check(rejects([&] { l->preflightTemp(k, 0); }, ErrorCode::Capacity));
          check(rejects(
              [&] {
                l->preflightTemp(
                    k, (k == TempKind::Active ? ActiveCap : PrepareCap) + 1);
              },
              ErrorCode::Capacity));
        }
      });
    });

    test(@"created-temp-same-bytes-inode-swap-rejected", [] {
      Fixture f;
      bool swapped = false;
      f.config->phase = [&](auto p) {
        if (p == TestPhase::FileSync && !swapped) {
          swapped = true;
          f.remove(".inbox-state.part");
          f.put(".inbox-state.part", data(9, 's'));
        }
      };
      check(rejects([&] {
        f.files()->withExistingLease([&](auto l) {
          l->writeExclusiveTemp(TempKind::Active, data(9, 's'));
        });
      }));
      check(swapped);
      check([f.get(".inbox-state.part") isEqual:data(9, 's')]);
    });
    test(@"rw-active-disappears-write-before-create-rejected", [] {
      Fixture f;
      check(rejects([&] {
        f.files()->withExistingLease([&](auto l) {
          f.remove("inbox.enc");
          l->writeExclusiveTemp(TempKind::Active, data(9));
        });
      }));
      check(!f.get(".inbox-state.part"));
    });
    test(@"ro-active-appears-access-upgrade-rejected", [] {
      Fixture f(false, true);
      check(rejects([&] {
        f.files()->withExistingLease([&](auto l) {
          f.put("inbox.enc", data(7));
          l->observe(Slot::Prepare);
        });
      }));
    });
    test(@"ro-prepare-disappears-access-invalid-rejected", [] {
      Fixture f(false, true);
      check(rejects([&] {
        f.files()->withExistingLease([&](auto l) {
          f.remove("inbox.prepare.enc");
          l->checkpoint();
        });
      }));
    });
    test(@"exception-final-check-primary-preserved-and-fds-released", [] {
      Fixture f;
      int before = fdCount(), checks = 0;
      f.config->phase = [&](auto p) {
        if (p == TestPhase::Checkpoint)
          checks++;
      };
      int whenThrow = 0;
      bool primary = false;
      try {
        f.files()->withExistingLease([&](auto) {
          NSString *old =
              [f.support stringByAppendingPathComponent:@"displaced"];
          check(rename(f.root.fileSystemRepresentation,
                       old.fileSystemRepresentation) == 0);
          check(mkdir(f.root.fileSystemRepresentation, 0700) == 0);
          whenThrow = checks;
          throw std::runtime_error("caller-primary");
        });
      } catch (const std::runtime_error &e) {
        primary = !strcmp(e.what(), "caller-primary");
      }
      check(primary && checks > whenThrow && fdCount() == before);
    });

    for (size_t count : {0, 35, 37})
      test([NSString stringWithFormat:@"marker-exact-length-%zu", count], [=] {
        Fixture f;
        f.put("installation.id", data(count));
        check(f.files()->inspectExisting().status == Status::Blocked);
      });
    test(@"lock-must-remain-zero", [] {
      Fixture f;
      f.put("inbox.lock", data(1));
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    test(@"known-leaf-directory-blocked", [] {
      Fixture f;
      f.remove("inbox.enc");
      check(mkdir(f.path("inbox.enc").fileSystemRepresentation, 0700) == 0);
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    test(@"parent-special-fullmode-blocked", [] {
      Fixture f;
      check(chmod([f.home stringByAppendingPathComponent:@"Library"]
                      .fileSystemRepresentation,
                  01700) == 0);
      check(f.files()->inspectExisting().status == Status::Blocked);
    });
    test(@"absent-cleanup-cannot-delete-later-file", [] {
      Fixture f;
      f.files()->withExistingLease([&](auto l) {
        auto absent = l->observe(Slot::Prepare);
        f.put("inbox.prepare.enc", data(7, 'a'));
        check(rejects([&] { l->removeExact(absent); }, ErrorCode::Conflict));
      });
      check([f.get("inbox.prepare.enc") isEqual:data(7, 'a')]);
    });

    test(@"captured-home-inode-cannot-be-recaptured-after-factory", [] {
      Fixture f;
      auto files = f.files();
      NSString *old = [f.home stringByAppendingString:@".original"];
      check(rename(f.home.fileSystemRepresentation,
                   old.fileSystemRepresentation) == 0);
      check(mkdir(f.home.fileSystemRepresentation, 0700) == 0);
      bool blocked = files->inspectExisting().status == Status::Blocked;
      check(rmdir(f.home.fileSystemRepresentation) == 0);
      check(rename(old.fileSystemRepresentation,
                   f.home.fileSystemRepresentation) == 0);
      check(blocked);
    });

    test(@"all-private-descriptors-close-on-independent-exec", [&] {
      Fixture f;
      f.files()->withExistingLease([&](auto l) {
        l->checkpoint();
        pid_t child;
        char *arguments[] = {
            argv[0], const_cast<char *>("--check-no-inbox-fds"),
            const_cast<char *>(f.home.fileSystemRepresentation), nullptr};
        check(posix_spawn(&child, argv[0], nullptr, nullptr, arguments,
                          environ) == 0);
        int status;
        check(waitpid(child, &status, 0) == child && WIFEXITED(status) &&
              WEXITSTATUS(status) == 0);
      });
    });
    NSDictionary *result = @{
      @"runtime" : @"macOS-Foundation-real-POSIX;not-iOS-AppUID",
      @"syntheticContext" : @YES,
      @"ioAuthenticationOrWAL" : @NO,
      @"providerOrSessionReady" : @NO,
      @"passed" : @(passed.count),
      @"failed" : failed,
      @"cases" : passed
    };
    NSData *json =
        [NSJSONSerialization dataWithJSONObject:result
                                        options:NSJSONWritingSortedKeys
                                          error:nil];
    std::cout.write((const char *)json.bytes, json.length);
    std::cout << "\n";
    return failed.count ? 1 : 0;
  }
}
