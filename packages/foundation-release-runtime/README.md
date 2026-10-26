# @foundation/release-runtime@0.1.0-next.0

组合发布协调、票据、健康确认、取消恢复和持久outbox。native-installer与native-storage通过公开ModuleRuntime／NativeNetwork连接真实平台实现；签名验证、可信作用域和持久化绑定由宿主提供，缺失能力保持拒绝。

```sh
npm install --save-exact @foundation/release-runtime@0.1.0-next.0
```

公开子入口：., ./validator, ./native-installer, ./native-storage, ./health-commit, ./health-outbox。升级保持原记录、签名与安装身份。当前新增交付与集成按用户要求暂未执行测试。
