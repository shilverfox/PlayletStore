#pragma once
#import "FoundationDeepLinkInboxCodecV1.h"
#include <array>
#include <cstdint>
#include <exception>
#include <functional>
#include <memory>

// Private physical IO only. No bootstrap, authentication, WAL, Session or
// bridge.
namespace FDIH3 { namespace detail { struct Access; } }
namespace FDIF1 {
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
struct TestConfig;
#endif
constexpr uint64_t ActiveCap = 786432, PrepareCap = 1572864;
constexpr uint64_t TotalCap = 4194304, Headroom = 65536;
enum class Slot { Active, Prepare, ActiveTemp, PrepareTemp };
enum class TempKind { Active, Prepare };
enum class Status {
  Absent,
  Incomplete,
  Blocked,
  ReadablePrepareOnly,
  ReadableActive
};
enum class ErrorCode {
  Blocked,
  Closed,
  Owner,
  Busy,
  ReadOnly,
  Capacity,
  Conflict,
  Unsupported
};
class Error final : public std::exception {
public:
  explicit Error(ErrorCode code) noexcept : code_(code) {}
  ErrorCode code() const noexcept { return code_; }
  const char *what() const noexcept override;

private:
  ErrorCode code_;
};
struct Inventory {
  std::array<uint64_t, 4> sizes{};
  std::array<bool, 4> present{};
  uint64_t total = 0;
};
struct Inspection {
  Status status = Status::Blocked;
  Inventory inventory;
};
struct CapacityPlan {
  uint64_t current = 0, incoming = 0, available = 0;
};
namespace detail {
struct State;
struct Context;
struct Observed;
struct Access;
} // namespace detail
// Opaque, same-lease observation. Absence is observed, never caller-asserted.
class Observation final {
public:
  Observation(const Observation &) = default;
  Observation &operator=(const Observation &) = default;
  bool present() const;
  NSData *bytes() const; // defensive copy; nil only for observed absence
private:
  explicit Observation(std::shared_ptr<const detail::Observed> data);
  std::shared_ptr<const detail::Observed> data_;
  friend struct detail::Access;
};
class Lease final {
public:
  ~Lease();
  Lease(const Lease &) = delete;
  Lease &operator=(const Lease &) = delete;
  void checkpoint();
  NSString *installationObserved();
  Inventory inventory();
  Observation observe(Slot slot);
  CapacityPlan preflightTemp(TempKind kind, uint64_t incoming);
  Observation writeExclusiveTemp(TempKind kind, NSData *bytes);
  Observation publishExact(TempKind kind, const Observation &temp,
                           const Observation &oldFormal);
  void syncExact(const Observation &fresh);
  void removeExact(const Observation &fresh); // PREPARE or either TEMP,
                                              // including fresh absence
  void syncParent();

private:
  CapacityPlan preflightJournal(uint64_t prepared, uint64_t candidate);
  CapacityPlan preflightJournalAfterUnpreparedDiscard(const Observation &scratch, uint64_t prepared, uint64_t candidate);
  friend struct FDIH3::detail::Access;
  explicit Lease(std::shared_ptr<detail::State> state);
  std::shared_ptr<detail::State> state_;
  friend struct detail::Access;
};
class Files final {
public:
  Files(const Files &) = delete;
  Files &operator=(const Files &) = delete;
  ~Files();
  static std::shared_ptr<Files>
  ForCurrentAppExisting(const FDIC1::Scope &expected);
  Inspection inspectExisting() const noexcept;
  // Retained handles stay valid after callback return, but become closed before
  // fd release.
  void withExistingLease(
      const std::function<void(std::shared_ptr<Lease>)> &work) const;

private:
  static std::shared_ptr<Files> ForCurrentAppJournalExisting(const FDIC1::Scope &);
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
  static std::shared_ptr<Files> SyntheticJournalExisting(NSString *, NSString *, const FDIC1::Scope &, std::shared_ptr<TestConfig>);
#endif
  friend struct FDIH3::detail::Access;
  explicit Files(std::shared_ptr<const detail::Context> context);
  std::shared_ptr<const detail::Context> context_;
  friend struct detail::Access;
};
#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND
// Explicit synthetic macOS FS backend, absent from the production
// interface/build.
enum class TestPhase {
  Checkpoint,
  Read,
  BeforeWrite,
  Write,
  FileSync,
  DirSync,
  BeforeRename,
  RenameSyscall,
  AfterRename,
  BeforeUnlink,
  AfterUnlink
};
struct TestConfig {
  std::function<void(TestPhase)> phase;
  uint64_t availableOverride = UINT64_MAX;
  size_t shortWriteChunk = 0;
  bool firstWriteEINTR = false;
  int writeError = 0, fileSyncError = 0, dirSyncError = 0, renameError = 0,
      unlinkError = 0;
  size_t writeErrorAfterBytes = 0;
  unsigned waitMilliseconds = 3000;
};
struct TestAccess final {
  static std::shared_ptr<Files>
  OpenSyntheticExisting(NSString *home, NSString *bundleId,
                        const FDIC1::Scope &expected,
                        std::shared_ptr<TestConfig> config = {});
};
#endif
} // namespace FDIF1
