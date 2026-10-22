# iOS S3b head 原语与 Main 工程接线验收

2026-10-20。本片16个S3b作者文件和1个PBX文件已选择性合入。它实现普通head的认证加载、推进与受限前驱回收，不包含WAL/Journal、Store、OS入口或业务Session。

- [x] R1独审发现末次Keychain材料变化仍删除的P2；失败用例与原日志保留。
- [x] R2仅3项生产代码及scope文档变化：删除前与同lease冻结的32字节材料做固定32轮比较；失配返回typed Unknown、污染context并保留WAL与全部记录。
- [x] 主控在新解包源码上通过590个原生断言、9项私有编译拒绝及默认14个ObjC++/1个Swift主机闭合。
- [x] 主控使用未改的独审固定回归验证：accepted=0/rejected=1/deleteDelta=0/remainingRows=9。
- [x] PBX仅新增24行、12个对象，增加4个.mm及4个.h；删除新增项后全部旧字节和旧对象顺序保持，旧配置/framework/flags不变。17作者作为同一片合入。
- [x] 统一CI r33：1079输入、Node1260 pass/736 skip/0 fail、React七组96/31/8/25/8/4/67、类型与lint通过。默认跳过原生显式验收的项目不计为通过。
- [ ] 合入后Main整包双架构SDK编译、真实Keychain head行为和S3c后续集成仍待。

PBX主控首次读取器错误地要求新引用只能在数组末尾追加；候选实际在既有分组内插入。修正读取器为“去除新增引用后旧数组逐项相同”，源码未为读取器作修改，首轮错误保留。

[源码与主机验收](../../artifacts/p1-c05-ios-s3b-r2-source-host-root-r1/validation.json) · [固定P2回归](../../artifacts/p1-c05-ios-s3b-r2-fixed-p2-root-r1/contract-result.json) · [17作者合入记录](../../artifacts/p1-c05-ios-s3b-r2-integration-root-r2/integration.json)

612份源码及证据已冻结，归档SHA256 `979eba0102cf17fb2047e4ffd74b29ca411dc3cc1a53154a58407b85760770b8`，见[冻结回执](../../artifacts/p1-c05-ios-s3b-r2-root-freeze-validation.json)。
