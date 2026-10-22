# 鸿蒙安全存储与诊断界面：总控验收

当前已安装 Root R6 新包通过基础复验：CI r26/1,032输入；API23首次、冷启动和同进程前后台恢复，HUKS、Files、元数据、HTTP200及OS锁竞争均通过。HAP `f67dce73b93867c5150b117002a7c28c72d6ae7bba6a2f7e9f8de5e9bb0384f0`。AppInfo实际读取与冷持久化、原生签名策略私有HUKS/绘制/最终健康仍待，正式执行保持关闭。见[R6总控验收](harmony-app-info-lock-root-validation.md)。以下保留R5及更早独立范围。

当前接续 R5（2026-10-18）：文件锁已修复并合入，兼容 API23 实测 13900010 与既有 13900034，保留有界重试。销毁时会逐一尝试 unlock/close，保留首个异常并防止重复关闭；close 失败仅保证尝试，不宣称物理关闭。独立实际类主机测试 10/10；原源码反例 6/10、仅竞争码修复 8/10，完整修复 10/10。

[精确三文件与独立验证](../../artifacts/p1-harmony-files-lock-root-validation-r2/integration.json) · [CI r24](../../artifacts/p1-batch15b-root-local-ci-r24-validation.json)：1,025 输入稳定，Node 1,143 pass / 723 skip / 0 fail，React七组与类型/lint通过。R5 全新目录双 ABI HAP 已通过（SHA256 `c5dfd6315b8c4816a06ba8fc28fc67bcaa6bde39f790a96657b794d741d71cd8`），官方更新安装保留 UID20020073；同一包首次 PID28939/冷启动 PID29000，实际 OS 锁竞争、HUKS 0/1024/65536及超限拒绝、网络HTTP200、Files/SHA256/路径拒绝、元数据均通过。图片字体、安全区已复核。仅模拟器，不证明真机硬件安全级别；正式远程模块和原生健康准入仍待。

[R5实际设备结果](../../artifacts/p1-harmony-files-lock-device-root-r5/validation.json) · [R5同源构建](../../artifacts/p1-harmony-files-lock-integrated-build-root-r5/validation.json)。以下 R4 实测与历史失败均保留原范围。

当前 R4 设备验收（2026-10-18）：空 UTF-8 修复与锁诊断合入后，新目录同源 Metro/官方双 ABI HAP 成功，源码与 CI r23 的 1,023 输入一致。实际 HAP SHA256 `5ca7fe66614fe59dce1f60df326f92867a6303c5f4b80127390a95b4336fe3a1`。

证据范围更正：初次 R4 冻结汇总的 `actualNetworkFilesMetadataPassed` 合并字段包含了旧 R2 的 Files/Metadata 检查，不可作为当时 R4 的证明。原记录保留并另存更正；随后同一已安装 R4 HAP 无重装补跑 Files/Metadata，两项均通过。见 [范围更正与补验](../../artifacts/p1-harmony-r4-files-metadata-supplement-r1/validation.json)。

- [x] 主应用同一安装包首次 PID22938、停进程后冷启动 PID22997，RN/native bootstrap ready、图片字体与安全区通过；真实网络 HTTP200/577 字符。
- [x] HUKS 实际 0/1024/65536 字节写读、覆盖、删除、65537 字节拒绝通过；没有导出密钥或使用 host 密钥替代实际 HUKS。空读取仍先认证密文，不跳过 AES-GCM。
- [x] 错误对象、空值与锁诊断的统一 CI r23：Node1,133 pass / 723 skip / 0 fail；七组 React96/31/8/25/8/4/65、类型/lint通过。
- [ ] 锁竞争实际为 `FAIL LOCK SECOND E_FILE`；独立 `lockprobe.r1` API23/PID4169 已捕获原始错误 `13900010`。固定上游映射为 E_AGAIN，生产仅识别 13900034；仅补两种竞争码的兼容候选正在验证。不能登记修复或锁竞争设备通过。
- [ ] 正式两模块/H19健康准入、跨进程安全存储与硬件保护等级、完整基座验收仍待。

[锁原始错误设备证据](../../artifacts/p1-harmony-lock-opaque-device-root-r1/validation.json) · [官方固定错误码映射](https://github.com/openharmony/filemanagement_file_api/blob/53a68044278f75bdc7141d9124b31db4342940c2/utils/filemgmt_libn/include/n_error.h)。候选只将 tryLock 的13900010/13900034列为有界竞争重试，其余错误立即失败，await/dispose/FD关闭语义保持。

[R4 实际设备结果](../../artifacts/p1-harmony-empty-lock-device-root-r4/validation.json) · [R4 同源构建](../../artifacts/p1-harmony-empty-lock-integrated-build-root-r4/validation.json) · [CI r23](../../artifacts/p1-batch15b-root-local-ci-r23-validation.json)。以下为较早阶段和失败定位的历史记录，保留当时范围。

日期：2026-10-18。H20 精确 11 个作者路径已独立核验并合入；新目录整合 HAP 已完成真实首次/冷启动与网络验收；HUKS 诊断实际失败，修复与复验仍待。


当前 CI r23 已通过：1,023 输入稳定，Node1,133 pass / 723 skip / 0 fail，七组 React96/31/8/25/8/4/65、类型/lint通过；包含空值修复和双 token 清理的锁诊断，修复后设备验收仍待。

接续空 UTF-8 修复：独立 `huksprobe.r3` API23/PID9980 实际日志确认 `WRITE_IDENTITY OK → WRITE_ENCODE OK → WRITE_LIMIT FAIL UNKNOWN`，尚未调用 write key 查询或加密，清理路径正常。原生编码器实际返回值的具体类型未记录；不凭 host 模型推定其类型。Root 已合入 Store/测试两作者：合法空值明确使用零字节缓冲；解密认证与版本标记验证后，零字节内容直接返回空字符串。原格式、AAD、key 查询与 64KiB 上限保持。新两项反例在旧源码上均失败，候选 33/33 host 通过；实际新包 HUKS 测试仍待。

[独立设备定位](../../artifacts/p1-harmony-huks-opaque-device-root-r3/validation.json) · [空值修复精确合入](../../artifacts/p1-harmony-empty-credential-root-r1/source-merge-validation.json)。错误码对照在原 R2 主包明确返回 `E_NOT_INTERNAL`，因此不能把所有未知失败统归于错误码桥。


接续 R2（同日）：创建时错误对象开关与受限阶段诊断四文件、SafeAreaView 三文件已合入并由 CI r22 覆盖。新目录官方双 ABI 构建 2分57.222秒成功，HAP SHA256 `89beae00ae490a873c2ca6e13e6ab7df27bda57fbddb12f160a21003d126635e`，1,023 源码输入前后稳定。

- [x] 同一 R2 HAP 更新安装后首次 PID24857、停进程后冷启动 PID24927，均显示 RN、native bootstrap ready、图片 onLoad 与不同字体；标题在 `[60,180][1020,264]`，安全区重叠已修复。
- [x] 真实网络 HTTP200/577字符、Files读写/commit/hash/越界拒绝，以及 metadata原子写入/fileURL通过；内部调试能力正确返回关闭，未触发相机权限申请。
- [ ] HUKS 实际结果 `FAIL HUKS WRITE_0 UNKNOWN`，未证明底层原因；独立 opaque 诊断 App 正在构建，不修改生产 Store。
- [ ] OS file lock 自检实际 `FAIL E_DIAGNOSTIC`，原因未证明；不能因普通文件能力通过就登记锁竞争通过。

[新 R2 官方构建](../../artifacts/p1-harmony-safearea-huks-integrated-build-root-r2/validation.json) · [R2 实际设备验收](../../artifacts/p1-harmony-safearea-huks-device-root-r2/validation.json)。下方保留 R1 原范围和失败过程，不覆盖 R2 当前结论。

- [x] Root 核验冻结包 1,417 个普通文件、11 个作者 before/after 与独立测试输入一致。
- [x] 在新源码目录独立运行 31 项实际 ArkTS 方法的主机测试及 10 项统一调度测试，41/41 通过；HUKS 为显式模型，AES-GCM 与文件操作由真实 Node/主机文件系统执行。
- [x] 独立 React 测试 13/13：实际两个入口布局、诊断操作互斥、卸载后的晚完成、受限结果区和错误隐藏均通过；不是设备显示结论。
- [x] 密钥存在性查询使用 `hasKeyItem`，查询失败发生在文件或密钥变更之前；旧记录缺钥不得重建替换钥。可控明文缓冲在成功和失败路径清零，JS 字符串擦除不作保证。
- [x] 两个 RN 入口将业务内容与诊断区设为独立面板；诊断操作可滚动，结果区保持可见且可选择。业务模块加载、退出及生命周期逻辑的 AST 保持一致。
- [x] 官方 API24 CompileArkTS 已通过。重复全量 C++ 构建经总控批准，仅停止候选自身进程组；原始日志、退出 130 和 49 个自身后代退出证据保留，没有交付完整 H20 HAP。
- [x] 与 H18 R4 在新目录统一生成所有 Metro 图、运行时身份与双 ABI HAP，1,018 输入前后稳定；官方构建 2 分 58.770 秒成功，HAP SHA256 `a84f4d088f88c93055fece997df16b1e5efc770e82e28ae4a178a621125e56cb`。
- [x] 同一 HAP 在独立 API23 模拟器首次启动与停进程后冷启动均显示 RN，图片 onLoad 与自定义字体可见；真实网络诊断 HTTP 200、577 个文本字符，结果区可观察。
- [ ] HUKS 按钮实测返回 `E_DIAGNOSTIC`，没有通过 0/1024/65536 字节、65537 拒绝及覆盖/删除；原始日志保留，原因未证明，正在补充阶段与受限错误码。
- [ ] 首屏标题与状态栏重叠。两个 RN 入口的 SafeAreaView 三文件修复已独立 React 13/13 后合入，须新 HAP 实测；未更改原生全屏设置。
- [x] 合入后的统一 CI r21：1,018 输入一致、Node 1,131 pass / 718 skip / 0 fail，七组 React、类型/lint通过。设备门禁仍待。

[独立测试范围](../../artifacts/p1-harmony-h20-root-validation-r1/validation.json) · [冻结包核验](../../artifacts/p1-harmony-h20-root-validation-r1/frozen-archive-validation.json) · [精确合入](../../artifacts/p1-harmony-h20-root-validation-r1/source-merge-validation.json)。

[整合构建](../../artifacts/p1-harmony-r4-h20-integrated-build-root-r1/validation.json) · [实际设备结果](../../artifacts/p1-harmony-r4-h20-device-root-r1/validation.json) · [源码与运行证据冻结](../../artifacts/p1-harmony-r4-h20-root-r1-freeze-validation.json)。完整基座、正式远程模块与 native healthy 门禁均未完成。
