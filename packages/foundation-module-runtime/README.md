# @foundation/module-runtime@0.1.0-next.3

模块下载、签名／兼容判定、事务安装、原子指针、故障修复和原生／Node存储适配。RN使用根入口及native-storage／portable-validator／repair-transactions／repack-local；node入口仅供Node工具。宿主负责可信身份、能力、模块声明与原生绑定，不能以build-inputs摘要替代生产运行授权。

```sh
npm install --save-exact @foundation/module-runtime@0.1.0-next.3
```

公开子入口：., ./native-storage, ./portable-validator, ./repair-transactions, ./repack-local, ./host-declarations, ./host-acceptance, ./node。升级保持原记录、签名与安装身份。开发分支的新增能力尚未封入新发布版本；共享运行时、原生编译与设备资格分别验收。

开发中入口 `native-script-router` 的 `getNativeScriptRegistry(ScriptManager.shared)` 为 Debug／Release 共用一个真实 Re.Pack load hook。Re.Pack 的该 hook 采用首次返回即结束的语义，各功能不能分别对未知 URL 调用默认 loader。通过 `set(url, { owner, run })` 登记真实原生执行器，生命周期结束调用 `releaseOwner(owner)`；另一 owner 不能覆盖仍存活的 URL。未登记的受控 Debug／Release 文件拒绝默认执行，普通脚本保留默认 loader。跨 SDK 实例也复用同一 manager 的注册器。该路由不授予原生权限，执行器仍须检查 Current、签名文件和实际启动／资源生命周期。

`ModuleInstaller.markHealthy` accepts an optional fourth `{ signal }` argument while preserving existing three-argument calls. It still verifies the complete signed inventory and checks cancellation after verification before the durable health write. Passing a signal does not skip verification or provide native authority.

事务安装不直接写入已安装目录。完整库存及 `signed-artifact.json` 原文本都相同的重复安装仅删除临时 stage；签名信封不同（包括重新签名）则通过现有 journal → quarantine → stage 替换流程发布，并在首次 journal／目录变更前调用 `beforeCreateRepair`。调用方仍须持有真实模块锁并先验证传入签名；取消、修复归属和冷恢复约束不变。此修复仍待新版本发布与系统升级回归，不表示已通过正常 OTA。
