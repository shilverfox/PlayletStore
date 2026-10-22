# C05 Android S2a：只读密钥发现和首次绑定校验验收

Root 已审阅两个完整新生产 TU，独立测试通过后精确合入 7 个作者路径。默认 Android backend 只有枚举/加载/KeyInfo，没有 keygen/delete、路径、通用 seal/MAC 或初始化 API。

- [x] 独立 portable copy 不含 candidate metadata；实际 3/3、0 skip：237 个唯一 native 命名断言、4 份 Node 独立 HMAC/AEAD 对照，以及四个完整生产 TU 的 SDK36 编译。
- [x] 默认条件测试 0 pass、3 明确 skip；不把 skip 算作运行通过。
- [x] 20 个作者归档成员长度/SHA/实际字节全部核对，旧 Crypto 和 codec 不变；归档 SHA `6fec3efb2c4c25492014772f674028169f6380610578280221781f4e7ab2d42a`。
- [x] Root 完整宿主 `compileReleaseKotlin` 成功，11 秒、189 tasks，21 个新实际 class 已保留。等待 C3 独立 cache CoW 完成后才执行，未干扰其生成截点。
- [x] descriptor 使用完整 expected canonical bytes 比较，拒绝重复/未知/非 canonical/精度和 UTF8 变体；FDII 长度和 16KiB cap 先检查。
- [x] app-fixed 五 role namespace 完整 bounded 扫描、精确 KeyInfo、实际 BOUND digest→HMAC→AES→完整旧 codec 的 empty ledger 校验，结果封闭防变。
- [x] 4096 项完整扫描可完成；仍有第 4097 项必须拒绝。结构合法的 16KiB 边界样本不等于认证合法的 empty binding。
- [ ] 真实 AndroidKeyStore backend/ART 运行：未执行。主机为真实 JCA、org.json:20180813 与明确 OS backend/metadata 模型。
- [ ] S2b 首次创建/恢复、真实磁盘/OS latch、WAL/current head、Session/Host：本片未实现。

`NoInstallationEvidence` 仅表示 OS namespace 观察结果，未观察磁盘，也不授权创建。多次观察检测已看到的变化，不构成非合作同 UID 的原子 CAS。AUTH 仅 bootstrap possession，未开放 saved-state 用途；完整密钥与文件同时 wipe 无法据此区别于 fresh。

C3 在本次合入前已按 r12 生成并冻结；没有把随后 Root S2a 源补进旧 C3 或旧回执。后续 CI 单独覆盖新的 Root 状态。

证据：[合入验收](../../artifacts/p1-c05-root-android-s2a-r1-validation.json)、[完整 Kotlin](../../artifacts/p1-c05-root-android-s2a-kotlin-validation.json)、[Root opt-in 日志](../../artifacts/p1-c05-root-android-s2a-opt-in.log)。
