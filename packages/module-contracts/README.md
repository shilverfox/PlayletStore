# @foundation/module-contracts@0.1.0-next.0

模块Manifest、产物目录、build-inputs兼容指纹与平台产物规则。根入口是Node构建工具；移动运行时仅使用其类型和公开ModuleRuntime portable validator，不加载Node实现。

```sh
npm install --save-exact @foundation/module-contracts@0.1.0-next.0
```

runtimeId的build-inputs范围不能证明设备兼容或生产授权；签名准入仍由宿主独立决定。
