# C34 通用模块 Host B：编译配置与真实调用方

- [x] 默认 `module-host-acceptance.json` 为严格的 `schemaVersion:1, enabled:false`；独立内部入口只接受显式编译选择，生成新工程重新输出 disabled，不继承内部验收信任。
- [x] 启用配置包含受审模块身份、development scope、公开公钥与精确 loopback 端点；同一冻结单例贯通 BootHost、配置服务和 ReleaseHost。实际原生 internalHost、应用身份与平台仍须校验，不创建业务认证 provider 或 Session。
- [x] runtimeId 由当前平台真实构建输入派生，经 Re.Pack 注入；raw 配置不保存派生 runtimeId，不回写旧回执。原生/codegen 输入缺失则明确拒绝。它是 build-inputs 声明，不是原生运行时测量证明。
- [x] 新入口、配置、policy、reader、resolver 与实际调用方进入 CI/runtime/receipt 范围。模块仍经原签名组合安装、本地绑定、动态加载、onReady 与原生健康链路；没有添加裸远程加载入口。
- [x] 主 agent 在冻结候选独立执行：Node **101 pass / 2 native compiler opt-in skip / 0 fail**；集成 React **96/96**、旧 Boot **9/9**、模块准入 **17/17**、mobile TypeScript 与7文件严格 lint 通过。
- [x] 核对旧 SHA 后只合入28份作者源码，保留 cache r3/SwiftUI/Host A、默认入口与原 Session 源码。见[合入清单](../../artifacts/p1-batch15b-root-generic-host-stage-b-r1/merge.json)。
- [ ] 本片没有构建新模块或 App、启动发布服务、安装设备或产生新 gate；当前 iOS cache 完整 App 属于合入 B **之前**的 Host A/defaultRoot 截点。
- [ ] 合并后的完整本地 CI、新模块真实发布/下载/执行/资源/健康确认，接续单独验收；B 的调用方测试不能替代这些门槛。

实际执行日志在[Root 独立验收目录](../../artifacts/p1-batch15b-root-generic-host-stage-b-r1/)，候选源码与证据见[冻结清单](../../artifacts/p1-batch15b-generic-host-stage-b/source-freeze-r1.json)。配置中的 expected identity 在加载前核对；真正 remote 导出的 identity 只能在 loadRemote 执行其 JavaScript 后检查，失败不能 mount/健康确认，不声称其代码从未执行。

C 阶段继续独立开发发布准备器：固定公钥/端点的公开配置先于构建，实际回执与全部文件读回通过后才签名发布组合，并使用原角色、gate与CAS。内部 simulator fixture 与生产/物理设备门槛分别记录。完整C34、C05、业务Session、部署CI、鸿蒙设备与36C/8H仍未完成。
