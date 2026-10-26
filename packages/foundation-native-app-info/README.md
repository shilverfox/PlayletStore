# @foundation/native-app-info

版本 `0.1.0-next.0`。独立 Android library、iOS Pod、Harmony HAR，提供 `FoundationAppInfo.getInfo` 与持久安装身份。无 JavaScript 根入口；JS接入使用精确版本的 `@foundation/app-info`。

完整沿用原实现的 `protocolVersion=1`、schemaVersion=1、32位小写hex installationId、`foundation-app-info/installation.id` 与 `identity.lock`。读取已有合法身份不重写；损坏或访问失败继续报错，不能生成新值覆盖旧身份。锁等待有3秒上限，保留各平台已有提交/同步/清理行为。

| 平台    | 接入                                                   | 身份存储                     | 依赖                                              |
| ------- | ------------------------------------------------------ | ---------------------------- | ------------------------------------------------- |
| Android | 标准 RN 自动链接或单次显式注册，见 ANDROID.md          | noBackupFilesDir             | React Android，精确 NativeStorage .1              |
| iOS     | FoundationNativeAppInfo Pod，见 IOS.md                 | ApplicationSupport，排除备份 | React-Core、Foundation/UIKit；无 Storage Pod 依赖 |
| Harmony | 安装 HAR，ETS与C++委托各单次注册，见 harmony/README.md | UIAbilityContext.filesDir    | RNOH .84.4                                        |

屏幕单位、系统版本与语言来自各端真实系统API，不承诺同值。宿主 runtimeId 与 capabilities 不由本模块伪造；JS SDK把它们与原生信息校验后组合。

此模块不增加权限、调试入口、Session数据、硬件ID或业务授权。原生更新须重建并升级应用二进制，JS热更新无法替换。本轮编译和显式host端口测试的范围以主验收报告为准，不视为三端设备/正式签名/任意崩溃恢复通过。

iOS另包含已复现缺陷的最小修复：读取installation.id添加O_NONBLOCK，避免FIFO在既有类型检查之前挂住；这项修复单独记录，其他平台不因此改变文件协议。
