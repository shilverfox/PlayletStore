# @foundation/module-runtime@0.1.0-next.0

模块下载、签名／兼容判定、事务安装、原子指针、故障修复和原生／Node存储适配。RN使用根入口及native-storage／portable-validator／repair-transactions／repack-local；node入口仅供Node工具。宿主负责可信身份、能力、模块声明与原生绑定，不能以build-inputs摘要替代生产运行授权。

```sh
npm install --save-exact @foundation/module-runtime@0.1.0-next.0
```

公开子入口：., ./native-storage, ./portable-validator, ./repair-transactions, ./repack-local, ./host-declarations, ./host-acceptance, ./node。升级保持原记录、签名与安装身份。当前新增交付与集成按用户要求暂未执行测试。
