# Root P0 补充释义 2：episode 保持平台原有结构

本补充更正补充释义 1 中“episode 沿 V1 exact 五字段”的跨平台表述错误。实际冻结 V1：Android 的 episode 为五字段，iOS 为四字段。原 R2 及补充释义 1 的历史字节不修改；以下规则覆盖其中把五字段同时用于 iOS 的表述，其余规则不变。

## 新写入和 Projection2

`CaptureNative` 与 `AppendTicketBoundIngress` 的 `entry` 仍严格为 `{record,episode}`，record/envelope 规则不变。episode 按 scope.platform 严格区分：

- Android exact `{episodeId,taskId,deliveryToken,ingressSeq,expiresAt}`；taskId 必须为实际输入的 0..Int.MAX_VALUE 安全整数，不填默认、不猜测。
- iOS exact `{episodeId,deliveryToken,ingressSeq,expiresAt}`；不接收 taskId，不增加 Android 专属字段，不通过删除未知字段来修复输入。

两端均准确匹配 record 的 episodeId、deliveryToken、ingressSeq、expiresAt。Projection2 继续使用对应平台的同一 episode 结构；不引入 legacy/new episode 可选字段 union。新 envelope 不添加 taskId，十字段保持原合同。

## 迁移

`MigrateInboxProjectionV1` 先严格验证对应平台旧 V1，再保留原 record/episode 字段和值，仅按合同更新 formatVersion/purpose、逐记录 envelope=null、projection=null 及规定的版本。Android 不删除 taskId；iOS 不补造 taskId。旧 V1 codec 源码与行为逐字节不改。

## 验收与证据

新 iOS 四字段、Android 非零 taskId、两端非空旧 V1 迁移均须有正控。Android 缺 taskId/错误数值、iOS 额外 taskId、record/episode 任一绑定错配须拒绝。Node、Kotlin、ObjC++ 都按显式 platform 规则验证，不能以测试运行平台推测输入结构。

先前基于错误跨平台五字段表述生成的 iOS 夹具不得伪称实际旧 V1 数据。独立 238 用例准备包保持冻结原字节，尚未执行候选；更正输入必须生成新 revision 并记录此次合同修正，不能用更正后的夹具改写原始观察。本次是 Root 合同澄清，不是已验证的生产缺陷。

仍只允许 P0 原十个新文件。无新 operation、authority、存储、SDK 或设备执行授权；其余 floor、claim、handoff、TTL/GC 和独立审查边界不变。
