# iOS RN 导出声明合同

`docs/foundation-v2/api/native-bridges.contract.json` 是独立的 RN 导出声明基线。它补充现有 TypeScript 和原生 API 文件，不替换或重写已有基线。输入是 `foundation.packages.json` 中每个包公开 `nativeFiles` 的 iOS `.h`、`.m`、`.mm` 文件；没有手工维护第二份实现路径白名单。

执行检查与测试：

```sh
node tools/delivery/native-bridge-contract.mjs
node --test tools/delivery/native-bridge-contract.test.mjs
```

默认命令只检查。`--create-baseline` 只用于首次创建，文件存在时拒绝覆盖。公开合同变更需要逐项审查新旧 JSON 差异；该工具不自动接受或更新基线。主包检查 `delivery:check` 已调用本守卫；默认回归与 SDK CI 的 `tools/delivery/*.test.mjs` 同时覆盖合同和实际主检查入口的变异拒绝。

合同按包、源码路径和 Objective-C implementation 区分注册，记录：

- `RCT_EXPORT_MODULE` 的显式名称或空参数对应的声明类名。
- `RCT_EXPORT_METHOD`、`RCT_REMAP_METHOD` 的 JS 名称、完整选择子和每个参数的类型 token。
- 阻塞同步方法宏的同步标记。
- 导出、重映射、自定义 view/shadow 属性的名称、类型、key path 或自定义 view class。

参数局部变量名称、空白、注释、实现体和源码行号不属于此合同。类型 token 中的注解、指针、泛型及回调类型保留；增加、删除或修改上述公开声明会导致检查失败。JSON 不包含完整实现哈希；证据目录中的源文件哈希仅用于说明验收输入字节。

解析先处理反斜线换行，再区分注释、普通字符串/字符和 C++ raw string，并对宏参数、类型括号和泛型分组做平衡检查。它拒绝未知 RN export/remap/custom/extern 声明宏、重复 JS 方法或属性、同一实现重复 module、同一源文件重复 module、缺少 module 的导出及不完整声明。两个独立 Permissions 变体可分别声明同一模块；这不能代替最终安装包注册去重检查。Image 的普通模块和视图模块分别记录。

该实现选择窄范围词法分析，因为项目当前使用的声明都是直接 RN 宏，且需要在无 Xcode 的检查环境运行。它不是 Objective-C 编译器：不执行预处理、不展开自定义包装宏、不选择条件分支、不证明 RN SDK 展开后的最终注册名称。空 module 参数绑定声明类名，RN SDK 的前缀剥离等运行时规则需要另外验证。预处理指令内直接出现导出声明会拒绝；引入新的包装/extern 导出模式必须先扩展并测试解析支持。

以下内容需要各自的类型合同或行为验证，不能由本工具宣称已覆盖：

- `supportedEvents`、事件名称与 payload。
- `constantsToExport`、`methodQueue`、`requiresMainQueueSetup` 和平台可用性。
- NSDictionary/JSON DTO 的字段、结果、错误码、取消/恢复/健康确认等实现语义。
- 条件编译的有效分支、RN 宏的 SDK 定义、实际链接与 OS 注册情况。

本轮源文件盘点、HTTP/Files 的真实声明变异拒绝日志，以及旧 API 字节不变记录在 `artifacts/foundation-v2/native-bridge-contract/`。所有变异只作用于内存读取视图，没有改写 SDK 源码或旧归档。
