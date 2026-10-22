# C32 自部署接收与符号归档：第六批首批实现

交付目录 `services/telemetry-api/`；独立 Node24 package-lock，只新增 source-map 0.7.6。完整运行、授权与协议见 [服务 README](../../services/telemetry-api/README.md)。没有修改宿主、统一日志 SDK、release-api 或根验证配置。

## 已实现

1. Node HTTP + SQLite WAL / synchronous FULL；每批在事务提交成功后 ACK，canonical 原始 payload 指纹实现幂等重放与冲突拒绝。持久化只保存再次脱敏后的事件，原始敏感值不存库，只有整批摘要用于冲突检查。
2. 凭证只存 SHA256，按 app/environment/runtime 精确 grant 和 ingest/读取/符号上传/崩溃上传权限隔离；无通配符。审计仅固定接口、凭证ID、时间和HTTP状态，无凭证、body、完整链接或异常原文。
3. 有界批次、事件、字段、8在途请求、32连接、HTTP超时及逻辑总量/行数配额；满额507，不删除已ACK数据伪装成功。
4. JS crash frames 与 performance metric envelope 接收；构建关联字段校验。不是平台指标采集器。
5. 原始 source-map/native-symbols/native-crash blob 完整SHA校验、metadata与BLOB同事务保存，scope/module/build/platform/kind/asset不可变。blob最多8MiB，首次upload源map解析验证；同identity不同hash或bundle关联409。
6. 真正 SourceMapConsumer.with/originalPositionFor 反查JS生成行列，并要求 bundle SHA、build、module、runtime 全部匹配。不尝试HTTP获取source，不执行档案，不提取zip。
7. 受权限保护的脱敏批次读取和符号/崩溃blob读取；读取blob再次检查SHA。SQLite单库包含所有归档，README提供停机一致备份与恢复步骤。
8. Dockerfile使用node24非root与持久卷；未在本轮实际运行Docker构建，不能报告容器验收完成。

## 宿主接入

`POST /v1/batches` body直接使用C31 `Batch`；加Bearer及 `X-Foundation-App`、`X-Foundation-Environment`、`X-Foundation-Runtime`。返回 `{ack:batch.id}` 可直接用于C31 sink。所有错误JSON仅错误码；非200需让sink reject，以便离线队列保留。每个环境/runtime配置独立最小权限凭证；客户端不得持有符号上传/读取权限。

日志data自由字符串在服务端再次全部替换，保留数值、布尔和结构；event/关联ID只可放公共静态标识。raw native dump与source map必须保持hash完整，因此不会被改写脱敏：需由采集端最小化、服务端限制读取权限及部署存储保护，不能把其内容送入普通日志。

Source-map上传schema、symbolicate frames及native blob协议已经冻结在README。C31 core当前不会保留额外diagnostic字段；结构化JS/性能采集需要后续显式adapter，不应把source frames藏到会全部脱敏的data字符串中。

## 实际证据

`node --test services/telemetry-api/service.test.mjs` **8项通过**：

- HTTP ACK 后关闭/reopen同一SQLite仍可重放，数据唯一且敏感字段脱敏。
- 12并发同批次返回ACK；raw payload不同即409，即便脱敏后内容相同。
- 错误凭证、环境/runtime越权、ingest读写符号拒绝。
- 超body、重复事件、未知字段、非法数字拒绝。
- 完整SHA拒绝错误、immutable冲突、服务重启后source-map还原 `src/Screen.tsx:42:3`、bundle不同拒绝。
- JS crash/perf envelope、native crash/symbol二进制归档往返。
- 配额耗尽仍保留已ACK批次，旧批次可幂等ACK。
- null diagnostic、非canonical base64、过长map名字等错误输入返回受控400。

source-map API仅参考[Mozilla官方仓库文档](https://github.com/mozilla/source-map#sourcemapconsumerprototypeoriginalpositionforgeneratedposition)，测试使用安装包的SourceMapGenerator和SourceMapConsumer，而非模拟映射或Node内建替代。

## C32 剩余工作

- Android/iOS/鸿蒙真实JS/原生崩溃、卡顿和性能指标采集与宿主接入。
- Hermes bytecode PC到匹配组合source-map的转换、实际发布制品符号归档链路。
- dSYM/DWARF/ProGuard/Harmony原生符号器与真实故障定位，当前仅受控协议/归档。
- 超8MiB大型符号流式归档、异步符号化worker/速率策略扩展。
- 保留期、用户数据删除、服务端幂等窗口与归档GC一致管理。
- Docker部署、断电恢复、生产备份恢复演练及三端端到端证据。

因此C32只完成接收服务和JS符号定位首批，不能标记整个C32完成。
