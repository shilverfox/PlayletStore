# Android Inbox S3a：更新准备包协议验收

日期：2026-10-18。七个作者文件已合入，范围为 prepared frame 编解码和认证；普通 WAL 发布、恢复执行、protected head、Store、OS 收件与 Session 授权仍待开发。

- [x] Root 逐字节核验 99 成员源码证据归档、七个新路径与 25 个既有输入。
- [x] 在全新目录运行 opt-in：5/5 通过、2,042 项唯一主机原生检查、15 个完整生产 TU 的 Android SDK36 编译；默认五项跳过单列，不算通过。
- [x] Root 独立字节解析器不导入被测实现或其 reference，实际解密并重编码 14 个 AES-GCM frame，包括七个实际 JCA 输出；独立核验四个认证后非法输入。
- [x] 真实最大合法双账本各 524,288 字节，prepared plaintext 1,049,076 字节、outer frame 1,049,114 字节；没有用填充冒充最大合法状态。
- [x] 合入后完整宿主 `:app:compileReleaseKotlin` 成功。
- [x] 当前源码本地 CI r18 通过：985 个输入前后不变，Node 1,007 pass / 712 skip / 0 fail，React 六组 96/31/8/25/8/4、类型与 lint 通过。
- [ ] S3a 的真实 ART/OS KeyStore 专项验收。
- [ ] S3b protected head 与普通只读 loader：设计已批准，独立候选开发中。S3c 文件 WAL 与 S4 收件/Store 仍需实现。
- [ ] iOS、鸿蒙的对应协议及原生执行验收，不能套用 Android 成绩。

[独立验收记录](../../artifacts/p1-c05-root-s3a-validation-r1/validation.json) · [独立字节验证](../../artifacts/p1-c05-root-s3a-validation-r1/manual-byte-and-aad-validation.json) · [精确合入记录](../../artifacts/p1-c05-root-s3a-validation-r1/source-merge-validation.json) · [完整宿主编译](../../artifacts/p1-c05-root-s3a-validation-r1/full-host-compile.json)。

S3b 明确收紧完整新安装的 KeyStore 预算为 N+9、无关 alias 最多 4,087；同一个 app 固定 namespace 统一发现，两个永久 seed anchors 区分从未初始化与已初始化后丢失，最多两个相邻 head。它保护 OS KeyStore 状态未随普通文件回滚时的应用账本边界，不宣称硬件单调计数器。[设计与总控批准](../../artifacts/p1-c05-s3b-root-design-approval-r1/approval.json)。
