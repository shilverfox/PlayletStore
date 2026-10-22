# Root P0 补充释义 3：关联证据、重复 boundary 与空账本 GC

以下落实原 wire、DATA32/34、原 Debug v2 的 legacyEmpty 及补充释义 1 的 unadopted GC，不新增操作、字段或权限。原 R2 和此前补充的字节保持。

## 1. Host owner 与业务 scope

`activeClaim.owner.moduleId/sessionId` 是 Host owner 身份；`registeredScope.moduleId/debugSessionId/namespace` 是业务调试 scope。两种 moduleId 不要求相等。DATA32 的“匹配”通过原 Debug session 的 owner、identity、creatorRealm 和业务 scope 精确映射核验。

独立 decodeRegistry 没有 Debug context，不能从两个不同用途的 moduleId 推断关联错误。尚无 boundary/未消费 handoff 固定 scope 时，自身结构正确的 registeredScope 可以通过数据解码；这不证明可执行关联。Register/Mark/Clear 等 planner 操作必须核验输入 debugContext 中的准确映射。已消费 handoff 保留旧 binding scope，新 owner 可以注册不同 scope；旧引用仍须保留保护。

## 2. 重复 MarkExecuting

boundaryId 是 pure planner 的显式候选种子，冻结 bridge 的 mark 请求本身不含 boundaryId。首次合法候选才使用该种子建立永久 boundary。

同一准确 activeClaim/Current/token/attempt/scope 已有准确 boundary 时，重复 MarkExecuting 返回原模型的事实幂等：changed=false、requiredCoupling=none、原 boundary 全部不变。新的合法 UUID 种子不替换已有 boundary，也不单凭与旧 boundaryId 不同而拒绝这次事实重读。无效 ID 格式、错误 claimant/scope 等仍拒绝。不得据此返回 firstExecution、重跑旧 Debug mark 或补授执行权。

## 3. 空 DLR 与 legacyEmpty Debug 的 unadopted GC

没有 DLR record 包括整个 DLR slot 仍为 null 的情况。对 null DLR，必须另有准确的 floorEvidence={kind:never-created}；present/unknown/missing floor 不得降为初始状态。已到 TTL、Ingress 已 terminal、envelope=null 的 unadopted legacy tuple，在没有 journal/projection/Debug session/resource 关联时，可以仅回收 Inbox record 与 episode；DLR 保持 null，不为 GC 创建 DLR 或 floor。

`debugContext=null` 表示未提供关联证据。`debugContext={registry:null,resourceBindings:[]}` 则明确表达原 strict Debug v2 支持的 legacyEmpty synthetic 状态；两者不等价。后者可以证明纯模型中无 Debug session 引用，前者仍拒绝依赖该证据的清理。缺字段、错误数组或非法对象继续拒绝。

任何需要准确现存 Debug row/session 的操作，在 legacyEmpty 下不得猜出 row 或授予执行权。这里不修改旧 Debug codec、floor、legacyEmpty 的生产准入；真实生产仍须由原生 Session/Debug policy 独立确认该状态。

## 4. 独立首轮差异的处理

原 323 用例与 646 次目标调用及首失败输出保持冻结。新增修订必须明确分开：上述实际行为补齐；缺 nativeAdmissionEvidence 的正控补准确 lineage/journal/adoptable；Append 正控的 Current 与原 source epoch 闭合；GC 正控解除真正 session 引用；四个无上下文 scope 解码期望更正。不能通过放宽实现来迎合缺证明的夹具。

新 revision 加入 Host owner/业务 scope 不同的合法映射正控、错误 Debug owner 映射拒绝、同 boundary 不同合法候选种子不变、null DLR+明确 never-created+legacyEmpty 的仅 Inbox GC，以及未知 floor/缺 context 拒绝。仍只在原十个 NEW 文件内修复；无 SDK、设备或 Root 生产写入授权。
