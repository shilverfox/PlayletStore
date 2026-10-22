# B15b iOS retention r2：未知耐久回复重试

接续 [r1 组件实施](b15b-ios-candidate-enrollment-retention.md)。r1源归档、manifest及79项日志完整保留；Root实际79项复跑通过后，静态合同审查发现以下重试缺口，不能据旧pass认定新合同已满足。此修复不表示已观察到真实断电数据丢失，也不是 OS key 授权绕过。

## 两处修复

`FoundationSessionCandidateKeyEnrollmentV1.h`：

1. `promoteExactComposite` 已有 exact outer 分支不再直接返回。捕获 source root与destination engine parent 的dev/ino/owner/exact0700，核source absence与target file身份；明确同步两个父目录，并在每次sync前后复核完整父链及同inode，再核原outer bytes/file身份与source absence。不能依赖后续asset/inner写顺带同步。准确raw C不重新seal，不覆盖dual/foreign现场。
2. 新 `syncExactFormal` 对准确formal文件重新fsync、captured parent sync与原bytes/inode读回。`writeOnce(existing exact)` 和 `recoverExactTemp(existing exact)` 两种显式重放都经过此门禁；因此R先前rename成功但目录同步未知时，bindFirst重试必须重新确认耐久才可BOUND。纯 `intentBytes/bindingBytes/stagedComposite/intent/binding` readers不调用该helper，保持只读。

没有修改r1其余四个production headers，也不修改原FMC/FNC算法、OS provider旧方法、wire、预算或生产开关。未知错误继续抛错且保留准确文件，不能把只读可见当同步成功。

## 新实际回归

`ios-candidate-enrollment-publication.test.mjs` 加3项，原11项继续保留：

- rename后SIGKILL，新进程已有outer重试在source sync、target sync各再次SIGKILL；两步前后都保留同raw C且OS仍BOUND、asset尚未落盘，最后完成FINAL。
- R真正formal目录sync返回未知后，新进程重试分别在R formal file fsync、formal parent fsync后强杀；OS仍INTENT、原R完全相同，之后才能BOUND并发布。
- P/R显式exact writer重放分别经过file/parent sync切点，原bytes保持。

全链测试没有expected-C持久fixture；FINAL完全GC后冷启动仍只永久P/R+真实stable accessor，原3种source/12000keys、metadata successor、parent替换、provider/floor/FINAL/GC cuts继续回归。host SecItem模型与真实Keychain设备的边界、生产默认关闭、Boot/Session尚未接线及四域未完成保持不变。

可复跑命令同r1，仅新日志/源码清单另存 `artifacts/p1-batch15b-ios-candidate-enrollment-retention-source-r2.json`，不覆盖r1证据。下一Boot/Session只读方案见 [接线计划](b15b-ios-candidate-enrollment-boot-session-plan.md)。
