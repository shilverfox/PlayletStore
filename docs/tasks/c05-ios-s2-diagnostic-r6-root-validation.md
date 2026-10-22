# iOS S2 R6 初始化异常诊断探针

2026-10-20。R5 已实际启动，但在 INITIALIZE 返回 `E_PROBE_CPP_UNKNOWN`。其 `-25300` 与 namespaceCount=0 来自初始化前；具体原因和是否已有部分效果均未确定。旧实例及全部 UNKNOWN 保留。

- [x] 仅在 ProbeNative.mm 的 INITIALIZE 表达式附近增加 Objective-C 异常转换，使用原 SafeReason 固定错误码；其余39个文件、22个历史原生输入、PBX、报告合同和默认 EnabledNO 保持。
- [x] Root 精确验证40文件归档与唯一代码差异；独审新目录实跑原21项、异常21项/84次边界及13项报告测试通过，真实 Keychain 调用为0。
- [x] 新40文件归档单次标准 Xcode Simulator 双架构构建成功，耗时5.281秒；源码未变，自有进程组退出。
- [x] Root 独立核验430代码页、6架构slice的权限与资源封装、26个Clang对象。模拟权限仍为本App准确三项，主程序宿主XML/DER为{}；原计划宿主get-task-allow预期差异继续单列。
- [x] 完整Swift/链接及9条官方只读签名检查通过，190份独审证据经Root逐SHA核对；最终产物回执接受本次准确空宿主权限差异。
- [x] 新实例单次启动，21条命令闭合，旧34实例六轮保护通过；自有控制器进程组已退出。
- [ ] 初始化明确返回`E_INBOX_KEY_STATE_BLOCKED`并停止，cold/fault未执行。只读本新实例固定文件根元数据，发现bootstrap目录及0字节锁、Inbox不存在；该事实不能证明Keychain无部分效果。后续仅做安全属性诊断，不猜测放宽原生门禁。

新版归档SHA256：`d634e4898e0d46d9f2e22cc7f94d32dc109e7b3e8591d15c5f4ce325844c329b`。诊断仅恢复被丢失的固定错误分类，不增加原生查询、原始reason/userInfo、密钥导出、业务授权或成功条件。

一次旧回归执行错误导致另一作者运行Crypto三个SDK编译/链接及Files三个SDK对象目标。整批时间与本R6构建重叠；Files具体SDK区间仅有推断，原记录保留且不计验收。自有错误回归组已停止，Root只读核对为空。本R6源码、对象和输出路径分别核验，不声称全机SDK独占。后续回归已改为精确主机测试白名单。

[Root源码核验](../../artifacts/p1-c05-ios-s2-r6-source-root-r2/validation.json) · [实际SDK结果](../../artifacts/p1-c05-ios-s2-r6-sdk-root-r1/result.json) · [Root产物核验](../../artifacts/p1-c05-ios-s2-r6-artifact-root-r1/validation.json) · [SDK误执行审计](../../artifacts/p1-c05-ios-s3c-author-sdk-command-audit-root-r1/readonly-observation.json) · [R5原结果](c05-ios-s2-xcode-simulator-root-validation.md)

[最终产物接受回执](../../artifacts/p1-c05-ios-s2-r6-artifact-root-acceptance-r1/validation.json) · [实际运行结果](../../artifacts/p1-c05-ios-s2-r6-runtime-root-r1/root-outcome.json) · [本实例只读文件前缀](../../artifacts/p1-c05-ios-s2-r6-readonly-prefix-root-r1/observation.json)。失败实例`477E2550-0CE2-4CB5-B91F-096166F10A01`保留，未再次启动或修改。

Root 完整归档：`artifacts/p1-c05-ios-s2-diagnostic-r6-root-source-and-evidence.tgz`，SHA256 `4d9b7b426172019af3c2bcbcece35806c65370b8743e65fdad2a51abd9f8c05f`，712 份证据及 1 份清单。
