# B15b：新源码范围的 Root 本地 CI 验收

本次使用补强后的真实 `sourceDigest`，在全新输出目录调用实际 `run('validate')`，未注入命令替身。源码范围依据 [范围合同](b15b-ci-source-scope.md)。旧 r3 成功记录不改写，也不作为新增范围的证明。

- [x] 独立聚焦回归：72/72，0 skip。
- [x] 实际统一 Node：1516 total，881 pass，635 明确 skip，0 fail。
- [x] 实际 React 五组：45、31、8、25、8 项均通过。
- [x] UI 严格类型/lint、App 类型检查通过。
- [x] 实际摘要读取的 872 份输入，在运行前、运行后及回执中一致；逐文件原字节归档并再次核对压缩包内容。

sourceDigest：`c56a9102e44f6a36dbd6b058bdf08c578fd111f500e21127ae738462d8998223`。

归档：[Root 验收报告](../../artifacts/p1-batch15b-root-ci-source-scope-r1-validation.json)；压缩包 SHA-256：`169cf26e66b253d0495753d414d8dcb19d74a6198c5be387c266995d2857095e`。原始执行日志位于 `artifacts/p1-batch15b-root-local-ci-validation-r4/`；可复用执行器为 `artifacts/b15b-root-local-ci-r2.mjs`，每次必须传全新输出目录。

`releaseReady` 保持 false。本次未部署 CI runner，未执行正式签名、渠道推广或设备发行验收。635 个跳过项不按完成计算；已单独执行的原生专项验收各按自己的冻结报告记录，不合并伪装成本次统一测试。

后续 RCTSwiftUI patch、Pods 及生成器复制变更属于新截点，需另行检查；本回执只对应归档的源码字节。
