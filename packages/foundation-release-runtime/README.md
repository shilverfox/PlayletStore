# @foundation/release-runtime@0.1.0-next.0

组合发布协调、票据、健康确认、取消恢复和持久outbox。native-installer与native-storage通过公开ModuleRuntime／NativeNetwork连接真实平台实现；签名验证、可信作用域和持久化绑定由宿主提供，缺失能力保持拒绝。

```sh
npm install --save-exact @foundation/release-runtime@0.1.0-next.0
```

公开子入口：., ./validator, ./native-installer, ./native-storage, ./health-commit, ./health-outbox。升级保持原记录、签名与安装身份。专项验证与平台验证分别记录，不以主机端口替代原生运行。

当前开发版本的 `createNativeReleaseInstaller` 可以使用两种互斥接线：已有 `nativeDownloadBinding + owner`，或新的 `createDownloader(context)`。后者由实际宿主注入受控传输／stage 接收 adapter，返回 `download` 与 `dispose`；每个文件获得独立、冻结的签名清单条目和短期下载 grant，ModuleInstaller 仍执行签名、摘要、事务安装及恢复。工厂失败、迟到或取消不会回退旧桥；dispose 等待实际工厂和下载退出后完成 stage 清理。这个接口提供组合能力，本身不等于 Production V3 的网络、文件及脚本入口已完成接线。
