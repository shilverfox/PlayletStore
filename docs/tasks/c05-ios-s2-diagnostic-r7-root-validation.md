# iOS R7 初始化失败属性诊断

状态更新：2026-10-21。R7 已完成双架构 SDK、完整产物独审和新实例单次实际运行，结果仍为 `UNKNOWN / INITIALIZE / E_INBOX_KEY_STATE_BLOCKED`，根因尚未确定。

- [x] 历史 40 个探针源文件仅 ProbeNative.mm 改变；native22 和其余 39 项不变，不替换成当前 S3c 生产实现。
- [x] 主控核准 17 条 macOS 主机命令，作者及独立复核均全部通过；29 项原生 mock、11 项 schema、7 项独立边界通过。
- [x] 默认开关关闭时诊断查询为 0；执行文件内 4 个 Security API 拒绝 guard 的实际调用计数为 0。
- [x] 诊断仅在 initial 初始化的 NSException 后，额外查询一次本应用固定 service 的属性，limit=10、禁止交互、不请求材料；最多检查 9 行，达到 10 行哨兵不遍历。
- [x] 输出限固定类型、布尔、计数及状态码；不输出 account/service/group 字符串、材料、未知对象或异常描述。采样失败保留原主错误。
- [x] 主控接受独立 UNKNOWN-only 校验包装：移除诊断字段后仍走历史身份、nonce、PID 和 claims 检查，不能授予下一次启动权限。
- [x] runtime controller 独审及主控接受：旧 33 项、新 17 项、独立 3 项边界通过，原 Commands/Controller/签名处理源码段不变，双校验器绑定和 35/5 保护生效，默认 CLI 拒绝。
- [x] 新 SDK 单次构建 exit 0 / 5.10 秒，自有进程组退出，40 项源不变；主控已核 434 个签名代码页、26 个 Clang 对象和 6 个 Mach-O slice。
- [x] 完整产物独审通过：28 个对象（26 Clang、2 Swift）、6 次链接、6 个 Mach-O slice、434 个代码页及签名资源闭合。仅本地模拟器 ad hoc 范围。
- [x] 新实例单次安装/启动，21 条命令，旧 35 实例保护通过；原始 UNKNOWN 报告及独立复核已冻结。
- [x] 后置属性查询仅一次，状态 0、返回 1 行。syncType=number，syncIsCFBoolean、syncIsFalse、accessControlAbsent 三项为 false，其余六项为 true。
- [ ] 真实 Keychain 初始化通过、cold/fault 和生产失败根因证明。当前报告没有记录该 number 的实际数值，也没有证明返回 ACL 的类型或默认 ACL 等价性。
- [x] [属性兼容修复](c05-ios-keychain-attribute-compatibility.md)完整主机原 50 项及新增 61 项独验通过，四文件已合入并由 CI r36 覆盖。
- [ ] 新实例的真实兼容运行；旧 R7 原因仍未证明。

137 个同码校验位置是静态定位清单，不是实际失败调用轨迹。R6 的 `-25300 / namespaceCount=0` 来自 BEFORE_NATIVE；初始化后可能存在部分效果，不能据此断言没有创建过条目。即使 R7 后置采样成功，也只描述该次观测，不自动证明生产失败根因。

[主控接受回执](../../artifacts/p1-c05-ios-s2-r7-source-schema-root-r1/acceptance.json) · [实际运行结论](../../artifacts/p1-c05-ios-s2-r7-runtime-root-r2/root-outcome.json) · [完整冻结回执](../../artifacts/p1-c05-ios-s2-diagnostic-r7-root-freeze-validation.json)。历史报告校验器保持原字节，旧失败现场保留。首次 Root 准备漏填新签名树 pin 的失败另存，修正后才执行本次新实例；未重试旧实例。下次新探针必须保护至少 36 个现有实例及六个失败现场。

源码/主机证据冻结 SHA256：`1c870436015b232b42f472d1aa68c369fcd5b36005a98fecfca9f5344ede208d`，355 份证据及 1 份清单。

完整源码、SDK、产物、控制器及实际 UNKNOWN 证据归档 SHA256：`b2b7c0e8fbea41c32411577d29b3756a36074c34bd077331887488fb2f6fa5a5`，438 份证据及 1 份清单；runtimePassed=false、allowedNextLaunch=false。
