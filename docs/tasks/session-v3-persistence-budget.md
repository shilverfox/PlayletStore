# Session v3 持久化预算

状态：Root 已确定的后续私有 codec 预算；尚未接生产 Session，不改变现有 v2 或正式包。用于接续 A1/I1 策略、迁移提交原语及四域接线，不能作为功能完成证据。

## 计费范围

每一项按最终 JSON 的真实 UTF-8 字节计算，包含字符串转义、字段名、数组和对象边界。不能使用字符数、原始 token 长度或数组条数代替。原生随机加密后的完整候选和完整 WAL 仍须再次预检。

| 部分 | 最大字节 | 计费对象 |
| --- | ---: | --- |
| base | 98304 | 公共状态、真实 credentials、pending/refresh、私有 schema 标记等其余已声明基础字段 |
| lifecycle | 65536 | 完整生命周期子对象；延续 A1/I1 已批准上限 |
| debugHead | 393216 | 完整 Debug head、live/legacy、escrow 和恢复引用 |
| networkHead | 131072 | 完整 Network head、live/legacy 与固定旧 negative asset 引用；不内嵌旧 12000 项集合 |
| receipts | 196608 | v2 与 v3 回执的合计编码；不能分别各用一份配额 |
| 整个明文 | 901120 | 880KiB，含完整顶层和所有上述对象；各部分预算合计 864KiB，另有 16KiB 顶层余量 |
| 完整 Session 密文 | 1048576 | 延续原有 1MiB，包含实际加密封装 |
| 普通 WAL | 2097152 | 延续原有最高上限；Android 现有更小实际上限不放宽 |

base 预留 96KiB，是因为两个最大 16384 字节 ASCII token 在 JSON 中含引号或反斜杠时会膨胀，不能直接按原文 32KiB 估算。iOS 现有 Session 候选为 CryptoKit 原始组合密文，Android 为原始加密封装；WAL 才另有 Base64 编码。预算仍以产物计量，不假定封装开销永远固定。

每个部分与总预算均为硬上限。未声明或缺失预算不代表无限；未知 schema 字段继续拒绝。分区额度不能互借，也不能以“数组未满”绕过字节限制。现有 v2 数据不按该新分区悄悄裁剪；迁移目标不满足预算时保留源数据并返回容量不足。

分区计费对象固定如下：`receipts` 编码同一个 `{receipts,lifecycleReceipts}` 对象；iOS 另包含同一个对象内的 `order`。`base` 是移除 `lifecycle/debugHead/networkHead/receipts/lifecycleReceipts` 及 iOS `order` 后的完整顶层基础对象。其余三个分区分别编码原完整子对象，whole 再编码原始完整顶层。每端使用真正落盘 encoder 计算，包括自身对斜线等字符的转义差异，不能拿另一端的字节数作证明。

新完整 codec 的 retained 读取不检查当前时间，也不授予 producer、ACK 或恢复成功；已过期的合法凭据仍应能读取，再由原生当前授权逻辑关闭。新 decoder 在平台 JSON parser 之前校验严格 UTF-8、重复键、尾部数据和精确数值，避免先丢失小数精度再校验“整数”。所有数值仍按具体字段限定，不能因为全局词法预检通过就接受错误的版本或负代次。

## 有界与恢复

- 保留当前 live 与 legacy 各最多 256，真实 inventory summary 合计最多 512，显式 pin 最多 512。达到任一条数或字节限制都拒绝新增，不丢弃仍在使用的事实。
- v2/v3 回执合计最多 256，且满足合计字节预算；只可回收已无 pending/unknown/journal 等真实引用的历史。任意 UUID 不在缓存时仅为 unknown，不能证明未提交或假造已裁剪事实，见 [回执边界](session-lifecycle-v3-operation-retention.md)。
- 注册资源前完成候选整体预检，给后续关闭、清理确认和结果落账保留预算。不能先创建文件/派发请求再发现没有登记空间。负向清理也不能为腾空间删除其他未完引用。
- 普通事务沿用其准确候选/版本恢复规则。Network 固定旧集合迁移的独立 composite prepare 仍为 4MiB、metadata 64KiB、整个事务磁盘预算 16MiB；不借此扩大普通 Session/WAL。

## 待开发验收

- [ ] 双端私有完整 v3 codec 使用同一分区定义，测量完整编码而非子字段原文。
- [ ] 每项预算精确边界与超一字节、含大量转义的最大 token、组合总量边界。
- [ ] 超预算在 protected floor、WAL、资源登记、真实 I/O 之前拒绝；已有盘面不变。
- [ ] 回执 GC 保留当前引用，缺历史返回 unknown；不宣称安装终生 UUID 去重。
- [ ] 可信旧数据迁移、未完资源与容量不足保留；生产 Session/四域接线和端上长循环另行验收。
