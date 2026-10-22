# B15b 本地真实 CI validate 截点

通过实际 `ci-foundation.mjs` 的 validate 阶段运行当前工程，未替换命令、测试或类型检查工具。执行前后源码摘要相同：`afb98269db1b08e74a5009d010cd0b9fed008ab64e794fd693ac6930fdadf86a`。该截点包含 Android gate/provider r4、iOS 实例 caller、UI 字体消费者与鸿蒙内置资源接入；它是开发检查，不是发行完成证明。

- [x] Node：1381项，796通过、585明确跳过、0失败。跳过项主要需显式启用原生/产物环境，不能计入通过。
- [x] React 五组实际执行：module-policy 45、app-upgrade 31、image 8、公共UI及国际化25、实际宿主UI caller 8，全部通过；各自原生模型边界保持。
- [x] 公共UI严格TypeScript、typed ESLint及App全量TypeScript通过。
- [x] 成功回执只列 contracts/types，`releaseReady:false`；没有冒充签名、设备或发布门禁。
- [x] 从实际 sourceDigest 的文件读取中采集780个去重源码输入，字节不变、哈希逻辑未替换；归档时再核当前字节与成功回执摘要一致。
- [ ] 真正自托管 runner 部署、全新环境安装、签名/设备/发行阶段不在本片。

原始成功回执、日志、精确源码清单位于 `artifacts/p1-batch15b-root-local-ci-validation/`，最终归档报告为 `artifacts/p1-batch15b-root-local-ci-r1-validation.json`。原生 opt-in 的 Android 292项、iOS106项以及鸿蒙资源4项由单独独立命令执行并保留各自日志，不用本片跳过结果代替。
