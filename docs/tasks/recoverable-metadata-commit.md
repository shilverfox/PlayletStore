# B15a：原生元数据可恢复提交

状态：B15a 双端完整包、保留数据覆盖安装、正式匿名会话与 generation 8 健康回执通过；其追加 Android 前台调试失败已在 B15ar2 新包中修复并实际复验，原失败记录保留。属于 C08/C09/C10/C13/C23 的基础修复，不代表身份历史容量或 C05 全项完成。见 [B15a 原始截点](../../artifacts/p1-batch15a-validation.json) 与 [B15ar2 修复验收](../../artifacts/p1-batch15ar2-validation.json)。

## 本批目标与边界

B14 的 Android Debug、Network、Image 写入会先推进受保护版本，再发布新密文。若进程在两步之间退出，原数据无法满足新版本，启动会阻断。iOS 的 Keychain 与文件 anchor 同样需要在中断后恢复准确候选。B15a 为这两条路径补充认证且耐久的写前日志（WAL），并为每次普通 Session 写入绑定完整密文摘要。

本批保留公共 v2 Session、凭据、fence 与操作回执协议。Image 可升级私有磁盘封装，但必须先验证旧 HMAC 和原受保护版本。身份历史压缩、Storage 原生 lease、四域原生清理确认另按 [生命周期 v3 合同](session-identity-retention-v3-contract.md) 开发；不能把提交原语验收作为这些功能已完成的证据。

## 分工

| 负责人 | 文件与范围 | 当前状态 |
| --- | --- | --- |
| host_session_b13 | Android Session/Image、FoundationRecoverableCommit、原生文件 adapter、故障测试 | 源码冻结、56 项分组回归与完整包通过；隔离真实 Keystore 探针通过 |
| self_hosted_ci | iOS Session/Image、FoundationRecoverableMetadataCommit、实际读写入口故障测试 | r3 源码冻结、16 项生产入口回归与完整包通过；隔离真实 Keychain 探针通过 |
| release_diagnostic_restart | C05 深链 inbox 新共享类型、严格 client、coordinator | 共享层冻结、53 项路由回归通过；无原生 provider |
| Root | 两端审查、构建输入、集成回归、新二进制与设备验收 | 完整包与保留数据运行通过；追加前台调试失败已保留，B15ar2 修复中 |

源码、隔离探针、完整包与正式消费者分层留证。B15ar2 后续改动需要重新构建和验收，不能借用 B15a 包的证据。

## 必须保持的提交约束

1. 在原有 OS 锁内恢复未完事务，再读取、修改或发布新状态。锁顺序不得反转。
2. WAL 认证绑定安装、应用、域、事务、旧密文摘要、完整候选密文摘要及固定顺序的版本变更。凭据只在原有密文中；诊断不输出 WAL 明文。
3. 候选、schema、容量和版本绑定全部预检。先写 WAL、fsync 文件与目录，再读回认证，之后才能推进任一受保护版本。
4. 部分版本已经推进时，只接受“已推进前缀 + 未推进后缀”，且当前密文只能是准确旧值或准确候选。不得重新加密一个等价对象来替代候选。
5. 完整密文提交锚覆盖所有 Session 写入；即使 Debug/Network 元数据不变，回放旧 Session 或旧 WAL 也不能通过。
6. 重新读取密文和所有版本一致后才能删除 WAL、清理旧锚。临时文件只清理本协议准确命名的普通文件；未知文件、符号链接、未知版本组合继续阻断。
7. WAL 缺失或损坏、版本已领先却无准确候选、首次密钥创建后候选尚未耐久等无法证明的现场保持阻断。保留数据，不重置密钥或版本。

## Root 审查记录

- [x] 确认 B14 的容量反例和 floor-first 中断缺口；原始失败证据保留。
- [x] Android 首次真实 Kotlin 编译通过；iOS Session/Image 首次 SDK 对象编译通过。
- [x] 修复 Android Re.Pack 外部源码输入只包含 `.ts`、遗漏 `.tsx` 的问题；真实 Gradle inputs 检查确认 FoundationImage 和 UpgradeGuide 纳入 bundle 输入。
- [x] Android：持久 WAL 写入后的读回认证，以及磁盘损坏反例；稳定读不额外 fsync 目录。
- [x] Android：新增 helper 与全仓原生文件调用移除 API 26 的 NIO 文件接口；真实 Lint 0 errors/0 NewApi，API 34 ART 独立文件探针 13/13。不等于 API 24 设备验收。
- [x] iOS：Session 文件 anchor 与 Image legacy floor 分别约束合法版本变化，禁止任意跳号。
- [x] iOS：真实进程中断的临时文件恢复；可信 OS 容器路径别名兼容，受控路径 symlink 仍拒绝；FIFO 输入快速阻断。
- [x] 两端：逐步故障恢复、旧合法密文/WAL 重放、错误安装域、第三份密文、超限候选、并发 OS 锁反例。
- [x] 实际生产读写入口回归：Android 56 项分组回归、iOS r3 16 项；主机测试适配器不替代 Keystore/Keychain 设备证据。
- [x] 双端原生 SDK 编译与原生源码冻结；Root 核对冻结 SHA。独立 iOS r3 16/16、宿主 TS 与 React 调用方 45/45 通过。
- [x] C05 共享层冻结，新增 35 项及原路由 18 项共 53/53；strict TS、独立严格 ESLint/格式检查通过。尚无 native provider/Host 消费。
- [x] 新 runtime 与四个平台模块制品、Android/iOS 完整构建和精确二进制冻结；保留数据覆盖安装、双端 managed cold 各 9 项及 generation 8 真实 SQLite 健康记录通过。
- [x] Android 真实 Keystore 隔离进程的受保护版本切点终止恢复；iOS 独立 UIKit/真实 Keychain 的 14 次实际进程终止及 78 次独立操作验证。正式 Host 图片域无旧私有数据，不宣称已完成该域迁移。
- [x] Android 追加前台调试失败已在 B15ar2 新包修复：双端实际 693 秒跨期、Android 前台调试与冷清理通过，原始失败保留。
- [ ] iOS 系统确认框与摄像头交互验收；Mac 已锁定，等待人工解锁。

## 验收分层

生产 policy/真实文件系统/真实双进程 OS 锁测试、平台 SDK 编译、完整包构建、Keystore/Keychain 设备运行分别报告。测试中注入的受保护锚只证明提交策略，不能标为系统安全存储已验证。B14 的包、截图、runtime 和验收报告继续作为历史基线；不能改名充当 B15 证据。

当前源码证据：[Android 冻结](../../artifacts/p1-batch15a-android-metadata-commit-source.json)、[iOS r3 冻结](../../artifacts/p1-batch15-ios-metadata-commit-r3-source.json)、[Root 静态验收](../../artifacts/p1-batch15a-root-static-acceptance.json)、[真实 ART 文件探针](../../artifacts/p1-batch15a-android-file-probe/report.json)。最终统一回归 779 项、778 通过、1 项需显式 ADB 的探针跳过、0 失败；iOS r3 的 16 项和 React 调用方 45 项由 Root 独立复跑。保留首次 Lint 失败及各轮修正证据，不以测试项数计算整项完成度。

原生深链 provider 要复用此原语保存投递状态，见 [C05 inbox 合同](native-deep-link-inbox.md)。共享 wire/client 完成后，仍须开发 OS 入口、原生持久投递与实际 Host 消费，再做冷/热启动和重载验收。
