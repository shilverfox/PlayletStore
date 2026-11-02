# @foundation/release-runtime@0.1.0-next.18

组合发布协调、票据、健康确认、取消恢复和持久outbox。native-installer与native-storage通过公开ModuleRuntime／NativeNetwork连接真实平台实现；签名验证、可信作用域和持久化绑定由宿主提供，缺失能力保持拒绝。

JS execution permit／健康计时只在完整 launch 准备、真实 native begin 返回及 fresh policy 检查后启动。NativeBoot 独立的原生 15 秒截止保持原样，不延长或重置；它仍可能比 JS 计时更严格。dispose 等待迟到 native begin 的实际结果及其取消，并在 outcome／started／pending、installer、local 真正收尾后才最后关闭共享 NativeIO。有限阶段诊断不扩大公开 DTO／声明；组件测试不等于当前 OTA 运行或健康通过。

`createReleaseNativeIOV3` accepts optional `controlTimeoutMs` as a safe integer from 1 through 60000. The value is captured once before opening the native runtime and applied to both the control-plane provider and each metadata request. Omitting it sends no timeout override and keeps the existing V3 provider/client default of 5000ms; the unrelated generic NetworkClient default is unchanged. Transfers retain their native 60-second budget, and JS execution and independent NativeBoot 15-second limits are unchanged. Cancellation still waits for real raw-request settlement; this is not a physical FD-drain or OTA-health claim.

```sh
npm install --save-exact @foundation/release-runtime@0.1.0-next.18
```

公开子入口：., ./validator, ./native-installer, ./native-storage, ./health-commit, ./health-outbox。升级保持原记录、签名与安装身份。专项验证与平台验证分别记录，不以主机端口替代原生运行。

当前开发版本的 `createNativeReleaseInstaller` 可以使用两种互斥接线：已有 `nativeDownloadBinding + owner`，或新的 `createDownloader(context)`。后者由实际宿主注入受控传输／stage 接收 adapter，返回 `download` 与 `dispose`；每个文件获得独立、冻结的签名清单条目和短期下载 grant，ModuleInstaller 仍执行签名、摘要、事务安装及恢复。工厂失败、迟到或取消不会回退旧桥；dispose 等待实际工厂和下载退出后完成 stage 清理。这个接口提供组合能力，本身不等于 Production V3 的网络、文件及脚本入口已完成接线。

开发中公开入口 `./host-controller` 提供 `createReleaseHostController<Component>({ configuration, ports })`，不依赖 React 或 RN 全局。它组合现有签名校验、ModuleInstaller、NativeComboStorage、ReleaseRuntime、模块策略门禁和 Boot 健康／取消事务。`start()` 只运行一次，`snapshot()/subscribe()` 返回模块组件及真实 mount lease，`handleReady(identity)` 收齐整套模块后才申请原生健康证据；JS 回调本身不构成健康证明。渲染错误调用 `fail()`，卸载等待 `dispose()`。

开发中入口 `./native-io-v3` 提供可复用的 `createReleaseNativeIOV3`。接入方显式传入真实 NativeSession／NativeNetwork／Files 绑定、同一 Host 的 V3 资源与 Re.Pack ScriptManager；SDK 不读取 RN 全局，也不导入主工程。它使用原生 runtime token 和每次最新 Current，下载只接收签名清单中的指定文件，模块锁与组合锁保持真实所有权，取消／关闭等待原生物理任务结束。脚本 hook 只允许已登记的受控文件走同步原生执行，拒绝未登记的 release 文件回退。接入方仍须在原生初始化中配置真实 Release owner、签名策略和脚本 evaluator；JS 适配测试不构成端上运行资格。

配置来自受信编译输入：单端 HostCompatibility、app/environment/channel、HTTPS 服务 origin、公开 HostModuleDeclarations 和显式 expectedIdentities。签名验证器、真实安装身份、当前 Host admission、模块策略、凭证来源、专属网络 transport、原生文件与脚本端口均由宿主注入。控制器不产生 token 或安装身份，不导入诊断 fixture。只有完整 combo 验签通过后，才将该组合的真实模块版本图用于安装；不会从组件 identity 猜依赖版本。

`protocolVersion` 必须明确为 2 或 3。两种协议都使用显式 `createDownloader`；3 的实际宿主必须提供受控下载、生产文件／执行端口和 native `failureCommit` authority，缺失时阻断，不回退旧桥，也不借用 Debug 权限。公开签名代码缓存归 app/environment/channel；临时网络传输与实际发布／执行仍由原生 Current 约束。`forLaunch(ticket, { signal, checkpoint })` 应将已验证组合绑定到真实 RepackLocalRuntime 与受控 ScriptManager loader；其可选 `dispose` 负责移除自己注册的实际 hooks。

策略、身份或升级失效立即移除可见模块，并对原始 launch ticket 取得原生取消事实再完成共享账本。原生回复不确定时保留 recovery-required，不换 ticket 或 realm 重试。`dispose()` 等待下载工厂、网络传输、真实 bind/load Promise 和原生取消退出；逻辑 abort 不视为物理完成。已接受的健康／失败事实仍完成原有持久 journal/outbox ACK，报告失败保留可重试事实与原凭证隔离，已消费的结果不改写成另一种结果。

可选 `observers` 仅用于实际原生 `internalHost=true` 的接入，允许既有诊断 wrapper 包装真实健康／取消 authority 并观察事务阶段。它们不属于 Production 配置，也不能替代 SDK 对原生事实和 ACK 的校验。该控制器的 Node 专项使用真实签名、SDK 文件安装／策略和显式原生 authority 模型；它们不等于三端设备、最终原生 loader 或正式签名资格验收。
