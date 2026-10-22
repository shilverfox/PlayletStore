# B15b 密钥入主：Root 实施决策

本页收敛 [初始提案](b15b-candidate-key-enrollment-proposal.md) 与 [iOS 独立审查](b15b-ios-candidate-key-enrollment-review.md)，作为后续实现输入。不是已完成的功能验收；生产 Session、Boot、Host 和密钥自动入主均未因此开放。旧 core、codec、credential canonical、prepared commit 的 exact 格式和预算不改。

## 定位、信任与权限

- 首片只支持可信稳定 schema2→schema3 的首次 composite 入主，既有 schema3 无 latch 仍 blocked；fresh 也先建立原有真实 durable v2 anonymous source。source 保留完整原生 cipher/floors，不用 generation 或 JS 回执替代。
- `appHash=SHA256(TEXT(actualBinaryAppId))`，`scopeHash=SHA256(TEXT(actualBinaryAppId)||TEXT(verifiedInstallation))`；TEXT 沿用 [possession 规范](b15b-candidate-key-possession-v1.md)。Android candidate alias 固定为 `foundation.session.candidate.hmac.v1.<appHash>.<scopeHash>`；三个 add-only marker alias 前缀仍按初始提案固定 appHash。没有按 keyId 任意换 locator 的入口。
- iOS candidate key 的 service 固定为 `foundation.session.candidate.hmac.v1.<appHash>`、account 固定为 `<scopeHash>`；latch service=`foundation.session.candidate.enrollment.v1.<appHash>`、account=`state`。每次操作显式精确 class/service/account/group/synchronizable=false，拒 default group fallback。key/latch 均为 WhenUnlockedThisDeviceOnly；key 是独立随机 32B，不借 installation.secret。
- iOS 必须显式配置可信且自协议启用起固定的 access group。最终签名产物实际 entitlement/application-identifier/App ID prefix 必须由构建/发行门禁验证，与 compiled exact group 对应。未配置或无该证据不能启用生产入主。无公开 iOS entitlement 枚举 API 的限制不得用 SecTask/csops 私有 API 绕过；`errSecItemNotFound` 不单独证明 group 已获授权。
- 历史 group、App ID prefix、app locator 无迁移协议不得改变；新版合法 G2 的查询/Add 也无法发现不可见旧 G1，这是发布门禁责任。显式 Add 的权限/未知错误全部 blocked，duplicate 只重读核同一对象，不能 delete/recreate。
- iOS discovery 只查 exact appHash key service 与 group，ReturnAttributes、数值 MatchLimit=2、不指定 account。0/1/2 分别为候选 absence/唯一 scope 待核/多 scope blocked；所有错误 blocked。然后精确读取唯一 account，不批量 ReturnData，不枚举 SecureStore 其它 service，不回退 MatchLimitAll。latch 使用 exact service/account。

## 顺序和恢复

采用原提案 exact P/R/latch 字段与 `INTENT < key < R < BOUND < exact Session3 publish < FINAL < normal credential mint` 顺序。新生成 keyId/enrollmentTransactionId/sessionTransactionId 使用小写原生 UUID；原 sourceFloors 内历史事务字符串原样保留。possession 采用独立冻结规范，17 组公开 golden 已由 Node 与 Python 独立复算。

Boot 必须在创建新 service/key/installation 之前发现 app-fixed latch/key；存在历史 scope 而 SessionRoot/secret/P/R 丢失时 blocked，不能先建新 Boot 身份再在 Session 后置拒绝。已有未完计划在同一次 attach bump 之前恢复，不能第二次 attach 或回退 fence 来迎合旧计划。

INTENT 未 BOUND 的首次绑定恢复仅限原提案第7节全部证据成立。R 若存在只验证，不覆盖；已有 BOUND 后 key/P/R 丢失或变化终生 load-only blocked。key handle 不交给可绕过 native wrapper 的业务路径。BOUND 仅允许私有 possession 与这次准确 C 的发布，正常 credential mint 每次必须 FINAL，并另验业务 current/pending/fence/expiry/四域准入。

当前 composite 会在目标验证后 GC C。若 C 已删除、FINAL 尚未落，只在 P/R/BOUND、key possession、**准确初始 target cipher hash、inner tx、完整 after floors/anchor 与 asset 关系**均经过 native stable loader 验证时补同一 FINAL；不重建或再次发布 C。仍处 before/prefix 且需要发布时 C 缺失必须 blocked。FINAL 后正常 successor 可提高受保护 commit version；等于初始版本必须 exact 初始 hash/tx，更高版本必须真实稳定 loader 和单调受保护提交验证，不能只看 generation。

任何新 orchestrator 在 C 耐久前必须有发布门禁，不能直接调用会自动发布的旧 helper 后再补 BOUND。纯 private adapter 的测试成功不自动开放生产入口；密钥 provider 的底层 SecItem/KeyStore 成功也不是 source/C/Session 授权证明。

## 字节和实施分工

P 完整 sealed≤65536B、R 完整 sealed≤8192B、iOS latch 编码内容≤4096B；P/R 正式文件及各一个 atomic temp 的未来预留准确为 **147456B**。在写 C/P 或推进 OS INTENT/key/floor 之前，该预留必须纳入现有 16MiB framework-owned 峰值，并避免对已存在同一固定文件双计。所有其它现存 owned temp 按实际计费；不增 C、Session、普通 WAL 上限，不声称覆盖 Keychain 系统数据库物理块。

原生子任务可以分别实现严格 possession helper、OS key/latch provider、准确 P/R 编码与 source/C orchestrator，再集成 Boot/Session/producer。每层都要有实际 native 负例、源码哈希和明确证据边界。未集成 orchestrator/发行配置前，不 export React、不启用 capabilities、不创建正式 App key、不迁移正式数据。最终需要真实 Keystore/Keychain、真实 SDK 产物和准确故障切点验证，主机模型不替代端上证据。
