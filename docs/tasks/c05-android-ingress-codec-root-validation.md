# C05 Android ingress codec/reducer：主 agent 独立验收

- [x] 两个完整新 Kotlin 文件与 exact ingress-only schema 已落地，不改旧 Session/Boot/Host。
- [x] 主 agent 实际执行6项、0跳过：360条 JVM断言，包括7份Android固定canonical/SHA、7份iOS互拒、59条共同URL、17条数值词法向量；完整两文件Android SDK编译通过。
- [x] 完整宿主 `compileReleaseKotlin --offline` 通过，21个新编译class已冻结。首轮命令遗漏SDK环境路径失败，补齐环境后11秒通过，两个原始日志均保留。
- [x] 保留原URL解析差异及旧源码证据；新增profile统一平台、outer host、数字域名、IPv6 zone/embedded IPv4与IDNA边界，不修改旧JS validator。
- [x] [55文件源码与证据归档](../../artifacts/p1-c05-root-android-ingress-r2-validation.json)已核验；[共同golden](../../packages/foundation-native-debug/test-tools/c05-ingress-golden-v1-r2.json)由主agent独立重算14份完整canonical，并实际对照59条旧JS入口行为。
- [ ] 本片是纯codec/reducer：JVM使用host org.json，scope、callback和认证envelope前置均synthetic，不能称ART/真实OS投递、MAC认证或业务授权。
- [ ] Files/Store/密钥/floor/WAL、原生入口、Session原子hooks、扫码Host消费与C05整项继续实施；未注册bridge或开放执行权限。

本片已进入[本地完整CI r6](../../artifacts/p1-batch15b-root-local-ci-r6-validation.json)：910份输入前后与receipt相同，Node913 pass/664 skip/0 fail，React96/31/8/25/8及类型/lint通过。专项6项与CI默认跳过项分别报告，不把664个skip写成执行通过。iOS对应实现和发布准备器仍是独立候选，不在该CI截点内。
