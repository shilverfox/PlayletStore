# B15b iOS retention r3：FINAL 严格现场与 GC 耐久重试

r1/r2源与日志保留，不回填旧验收。本片只修改 private retained collect/glue 与新负例；原 FMC/FNC、provider、sidecars、FSP3及wire/容量/生产默认开关均不变。

## 严格 FINAL 现场

独立本机真实native probe证实：r2在完整FINAL/GC后重新放回原认证 staged C时返回成功并留下该orphan；没有再次发布或 OS授权绕过，但违反严格合法阶段。证据 `artifacts/p1-batch15b-ios-final-staged-peer-probe.log` 保留。r3只要实际OS FINAL且staged C非空就blocked并保留，不adopt、不publish、不自动删除。FINAL后真正无C/WAL冷分支仍只永久P/R+actual FINAL+真实稳定successor，不要求旧Craw。

## GC 同步重试

旧FMCRemove默认源码未改。新private collect使用准确bytes验证后的unlink和 `FSCR1CleanupParents`：捕获真实root/engine两parent的dev/ino/owner/exact0700，同步目录fd时还fstat核同inode；每次sync前后重新核完整父链。inner被unlink后总是显式sync root，即使重试时inner已缺；outer同理总是显式sync engine。任何失败/未知都抛错并保留剩余现场，不能拿absence表示已durable。

FINAL无C cold resume也在实际provider FINAL+key possession+真实stable-v3校验后，通过同provider锁内的显式collection action重sync两个parent，前后核inner/outer/staged absence。它复用现有 `withBoundCompositePublication` 的实际FINAL分支；publish/completion回调明确throw，遇意外非FINAL不可能假运行。纯readonly readers/getters保持无此写入路径。

## 新回归与证据

在原全链14项上加4项：

- FINAL+原认证C orphan严格拒绝、原bytes保留。
- inner/outer实际unlink后，root/engine fsync分别失败或实际sync后未知；新进程在root/engine重sync切点强杀仍不能提前返回成功，之后重试完成。
- 无C/WAL FINAL新进程仍经过实际两目录sync，readonly OS phase getter不受这些sync注入影响。
- cleanup sync后source/destination parent换inode或symlink，native拒绝，不穿越被换的目录继续删除。

注入的是新private路径的真实fsync调用/返回值，测试没有修改默认FMC算法。没有声称观察到真实断电丢失。已有P/R formal重sync与C promotion双parent重sync r2回归继续保留。

本片新跑全链18+retained4；r2其余provider30/action5/PR14/FSP315的实际生产输入未变，可逐SHA引用，不为凑数重复。所有边界仍是实际Objective-C++/SwiftCrypto/FS+SecItem主机模型与iPhoneOS SDK对象编译，不计真实设备Keychain、生产启用或四域完成。

源清单与新/复用日志逐项指纹见 `artifacts/p1-batch15b-ios-candidate-enrollment-retention-source-r3.json`。Boot/Session下一片仅有独立declaration header和 [只读计划](b15b-ios-candidate-enrollment-boot-session-plan.md)，当前Boot/Session源码尚未改动。
