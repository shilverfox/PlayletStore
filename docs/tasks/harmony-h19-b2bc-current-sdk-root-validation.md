# 鸿蒙 B2b/B2c 当前原生 SDK 验证

2026-10-21。构建目录：`/Users/lee/.cache/foundation-owned-harmony-builds/b2bc-ci44-sdk-vjzey2up`。

## 本次已完成

- [x] 以 CI44 的1135项源码独立复制构建，摘要 `1ad45b33c21a65cf4825f3edfba2fc4690706514962a82698607d33be25b8bf2`。Root CI45 的Android变化另行验收；当前Root全部172项鸿蒙输入与本次SDK源码相同。
- [x] Root全量核验112866个准备节点；独审核验公共依赖/工具、独立inode、1135项源码及207项Metro运行时源码。新目录不复用旧项目 `.cxx`/ABC/ELF/HAP；合法vendor预编译输入另有固定哈希。
- [x] 单次官方SDK构建成功，控制器总200.24秒，SDK stage 173.61秒、退出0，停止原因空；所观察进程集合已闭合。原始结果未被后续读取器修改。
- [x] 初验HAP共58成员、20个ELF64库（arm64-v8a/x86_64）、1个ABC、448项源码映射，包含当前Runtime/Realm/Plan/Package；实际ReleaseRender两ABI编译使用 `ADAPTER=1`、无HOST测试宏，LTO对象确认为bitcode。
- [x] 七个历史Metro bundle字节与准备材料及HAP相同，六张图明确复用；本次没有重跑Metro。三个打包配置及原生正式/fixture/shared开关均为false。
- [x] Root重放完整选定目录差集读取：110826个节点仅ohpm内部锁文件一处变化。唯一语义变化是同一HAR从Root路径重绑定到隔离构建路径，HAR哈希、全部版本/integrity/依赖值相同；公共工具目录无新增/删除/变化。Root接受该元数据变化。
- [x] 官方工具实际产生过一个被观察的hdc子进程；观测集合闭合。不据此声称系统所有设备服务无变化；本次未执行手工HDC/设备命令。
- [x] Root显式只读计算build-inputs基线，未写配置或源码。其runtimeId及basePackageFingerprint与当前disabled host配置不同，保留历史虚拟require路径，不能作为分发绑定或端上运行通过。

## 完整结构验收与后续边界

- [x] 完整结构链已验收：独审R3实际读取、Root重开核验3159个物理证明输入；每ABI1471项依赖、24个加载节，源码/ABC/对象/链接库/stripped库/HAP对应成立。Root接受本次SDK结构产物，仍不授端上或分发通过。
- [x] 整个hvigor v10缓存另有44新增节点（10目录、33文件、1私有workspace软链）；31个store文件逐字节匹配预钉插件TGZ，index与integrity相符。该较宽范围与前述两个公共工具目录不同，原始报告均保留。
- [ ] 本次准备预钉了OHOS clang，实际build-profile使用官方BiSheng clang。实际编译路径和事后哈希已记录，不能追认为该二进制已有构建前哈希证明。后续SDK准备需预钉真实编译器；本次不重复构建或改写历史输入。
- [ ] 正式发布前重新绑定最终bundle/config/runtimeId/basePackageFingerprint及签名信任证明，不能用本次只读基线自动回填配置。
- [ ] 当前compile/target为API24，既有独立镜像为API23；本次没有新增安装、启动或正式Plan执行验收。
- [ ] Boot、业务健康、outbox及完整鸿蒙正式链路未完成；`releaseReady=false`。

## 证据

- [完整SDK结构产物Root验收](../../artifacts/p1-harmony-b2bc-artifact-acceptance-root-r1/validation.json)

- [SDK执行与闭合结果](../../artifacts/p1-harmony-b2bc-sdk-execution-root-r1/controller-closed.json)
- [准备输入验收](../../artifacts/p1-harmony-b2bc-sdk-preparation-root-r2/validation.json)
- [HAP独立初验](../../artifacts/p1-harmony-b2bc-hap-independent-root-r1/validation.json)
- [Root重放选定目录差集](../../artifacts/p1-harmony-b2bc-closed-delta-peer-root-r1/validation.json)
- [唯一锁文件语义裁决](../../artifacts/p1-harmony-b2bc-sdk-lock-triage-root-r1/validation.json)
- [只读build-inputs基线](../../artifacts/p1-harmony-b2bc-runtime-baseline-root-r1/validation.json)

HAP SHA256：`d063e6134a6d4b4ba6cdfe34c5aa2a36bb8642ec1f1f63f618bfc37af6aed1a1`，82919435字节。具体机器路径仅作证据定位，非发布标识。


## 最终归档

- [x] [Root最终归档验收](../../artifacts/p1-harmony-b2bc-sdk-final-freeze-root-r1/validation.json)：330项源码/控制器/原始失败读取器/实际产物与证据，104148303字节；SHA256 `868f652d48618c53ff5ac3a0440c5174f4682f5369246f6efd7001d0c11fc99e`。归档逐成员重读核验，Root当前CI45的1135项代码输入未变。
该归档保留原始结果和全部已知边界，不增加正式运行或分发结论。
