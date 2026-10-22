# 通用模块 Host C：自部署验收服务生命周期

日期：2026-10-16。Root 独立验收并合入 C r2 的十个作者文件，另有三份测试的临时目录可移植性补充。完整新模块设备运行仍待后续实施。

后续实际r1已完整双端构建、内部fixture发布及100文件HTTP校验，Root[1429成员冻结/停止审查](../../artifacts/p1-batch15b-root-actual-c-r1-review.json)保留错误入口/输入漂移/共享NDK inode历史；没有设备运行。实际发现的inspect诊断缺陷已[独立57项修复合入](b15b-generic-module-host-c-diagnostic-root-validation.md)，晚于CI r9。同身份重复发布的immutable-target冲突另在修复，原不可变规则保留。以下55项为早期截点，不据此声称重复发布或新模块运行已通过。

更新：[重复发布修复](b15b-generic-module-host-c-target-reuse-root-validation.md)已Root63/63独验合入，并由[完整CI r10](../../artifacts/p1-batch15b-root-local-ci-r10-validation.json)覆盖；准确target GET/声明比较，原POST仍409。新实际工程/包/设备另批，不改原r1或早期55项证据。

- [x] 实际平台 CLI 提供 prepare / inspect / publish / stop；管理工具留在平台仓库，生成 App 不携带后台服务、私钥或管理凭据。
- [x] prepare 在模块构建前固定公钥、scope、模块集合、四个 loopback 监听器和公开配置；exact load-only 重启保留密钥与端口。
- [x] publish 使用真实 receipt/manifest，调用实际 HTTP/SQLite 服务完成全文件上传、签名组合、配置发布、正常 generation CAS、resolve 验签和全文件下载读回。
- [x] 默认缺实际 gate 不推广；显式 simulator fixture 不等于设备或生产验收。公开输出保持 productionReady=false、clientConsumptionVerified=false。
- [x] 私有状态与 App 目录分离；控制 socket 权限、随机 nonce、指令/帧/队列上限和拥有者检查均有测试；没有 kernel peerUID 证明。
- [x] Root 独立重跑候选 **55/55、0 skip**和 strict service declaration tsc，通过后核验 **820 个归档文件**，精确合入十个作者文件。Host B 的 28 份源码保持原字节。
- [x] Root 补充三份测试，将 macOS 特定 `/private/tmp` 改为 Unix `/tmp` 的真实 canonical 路径；再实际回归 **55/55、0 skip**。此补充只在当前 macOS 执行，没有宣称 Linux runner 已运行。
- [ ] 全新生成工程、真实 Re.Pack 产物、双端 Host 构建和原生下载运行继续实施；没有以 synthetic bundle 替代这些证据。

三个新工具为 `module-host-acceptance-files.mjs`、`module-host-acceptance-lifecycle.mjs`、`module-host-acceptance-cli.mjs`。配置和发行服务只增加可信进程内可选 `existingServer`，复用控制器原本持有的精确 loopback listener；既有默认服务回归通过，生成器白名单不扩入管理器或后台代码。

Root 审查首版发现 O_EXCL 碰撞后可能误删已有 temp、有界长度检查后仍整文件读取、锁初始化异常未确保关闭 FD。修订版分别增加实际创建身份检查、limit+1 有界读取和 finally 关闭；反例包含真实临时路径碰撞/替换、写入或 fsync 故障、文件增长。首版日志保留，不重标为修订版证据。

平台 managerInputs 绑定二十份实际执行依赖的源码 SHA 和 Node/OpenSSL 版本；App receipt/input/output/manifest 单独绑定。二者不能互代，也不是 native ABI 或安装身份认证。更新工具后旧私有身份拒绝静默加载，SIGKILL 遗留锁需拥有者明确检查，不自动抢锁或换密钥。

精确 CLI 和发布顺序见 [冻结实现说明](../../artifacts/p1-batch15b-generic-host-stage-c/implementation-r2.md)。独立日志：[候选55项](../../artifacts/p1-batch15b-root-generic-host-stage-c-r2-tests.log)、[类型检查](../../artifacts/p1-batch15b-root-generic-host-stage-c-r2-types.log)、[可移植性补充55项](../../artifacts/p1-batch15b-root-generic-host-stage-c-portability-tests.log)、[合入清单](../../artifacts/p1-batch15b-root-generic-host-stage-c-r2/merge.json)。

本片测试运行真实生产 HTTP/SQLite/签名/CAS 代码，但 child bundler 明确为 synthetic fixture。服务仅为短生命周期隔离测试，未启动新的常驻验收服务，未操作设备或正式服务。跨配置服务和渠道提交不保证多服务原子事务，未知结果保留现场并拒绝虚报成功。
