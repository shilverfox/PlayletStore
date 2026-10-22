# 鸿蒙 H20：凭证存储查询语义与诊断可用性

## 实现内容

- [x] `HuksCredentialStore` 两处存在性查询改用 `hasKeyItem`，不存在返回 false；IPC、权限、参数、存储、内存等其他错误仍拒绝，不解释为不存在。
- [x] write/delete 在存在性查询完成后才访问或创建 secure 目录。查询错误不生成/删除密钥，不创建、写入、重命名或删除文件。现有密文缺钥仍拒绝覆盖，不生成替代密钥。
- [x] 删除保持“确定查询结果 → 文件删除 → 目录持久化 → 删除已知存在密钥”的顺序。文件持久化失败不继续删钥；没有把删除失败伪装为成功。
- [x] 可变 UTF8/明文缓冲在成功或异常退出时 finally 清零，read 不再创建额外明文切片。调用方与返回值的 JS string、运行时内部复制不具备可靠擦除保证。
- [x] 单次 AES256-GCM、12 字节 nonce、16 字节 tag、原 AAD、envelope v1、65536 字节 UTF8 用户值上限保持。没有依据假定的 4K/64K IPC 上限引入流式协议。
- [x] 实际 release/base 与 index 两个 RN 入口都采用有界主内容 ScrollView 和独立诊断面板。业务模块及退出按钮保留在主内容树，诊断列表不承载业务模块。
- [x] 13 个诊断操作可滚动；独立结果区始终占有界空间，文本可选择、长结果可滚动并在 2048 字符有可见截断标记。
- [x] 所有诊断按钮与输入受同一个同步 busy 锁控制，同一 React tick 双击仅发起一次操作；锁持续到真实 Promise 结束。卸载后晚到结果不再更新 UI，不将卸载宣称为原生取消。
- [x] 错误只展示有界代码，不回显原生错误 message/内部路径。HUKS 探针使用合成值，覆盖 0/1024/65536 字节、65537 拒绝、覆盖、删除与重复清理；只接受 E_STORAGE 作为上限拒绝，清理失败不掩盖原始错误。
- [x] Node discovery 唯一 wrapper 与显式 React suite 已纳入共享 verification plan；原测试与静态步骤保留，CI 不重复调度。

## 证据与边界

实际 `.ets` 源由 Node24 去类型后执行，使用 Node AES-GCM、独立临时 FS 与语义准确的 HUKS provider doubles。它验证程序、数据格式、异常顺序与清零，不代表 Harmony HUKS 或硬件安全级别已实测。实际 React renderer 执行两个入口和诊断组件，验证调度/布局树与返回结果，不代表屏幕像素或真实网络成功。

- [x] 31 项 actual-source host 测试：九类查询错误 × 新装/已有记录、正常查询与生命周期、UTF8 边界、多字节边界、AEAD/元数据篡改、故障与缓冲清零。
- [x] 13 项实际 React 测试：两个入口、selected/disabled 分支、主内容与诊断分离、same-tick lock、长结果/错误代码、卸载后零 setter、HUKS 调用顺序和清理错误归属。
- [x] 10 项共享 verification plan 测试：新 wrapper 唯一注册、新 React config 唯一调度、全部原 React/static 步骤保留、CI 使用共享入口。
- [ ] Root 合入后重新生成 runtime baseline、全部 Metro base/delta 与最终 HAP，核对同源作者、实际 release 入口和完整 CI；旧 HAP 不能回标为新 UI。
- [ ] Root 独占的 API23 实例：真实 HUKS 0/1024/65536 UTF8 字节读写、65537 拒绝、覆盖、删除/重复删除及冷启动后读取。
- [ ] 实际 API23 主/模块页面滚动到最后按钮与退出，完整结果可见并可选择；网络必须收集最终成功/失败状态，点击按钮本身不算成功。

项目最低 API12；固定 SDK 的 `hasKeyItem` 从 API11 提供。官方使用流程要求超过100K或特定算法约束时分段；本应用65536+1字节小于该指导阈值。固定开放鸿蒙上游 `334b31453086b90ebe8ab70cc8d9e90cd6694149` 的 NAPI 输入 parser 上界为100MiB，finish 输出缓冲为 input+64KiB，其中64KiB是额外输出余量。这不等于商业 Harmony API23 所有 IPC/engine 层都支持该长度，仍需上述真实设备验收；当前没有实测64KiB失败结论。

[官方密钥使用流程](https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/huks-key-use-overview) · [固定上游 NAPI parser](https://github.com/openharmony/security_huks/blob/334b31453086b90ebe8ab70cc8d9e90cd6694149/interfaces/kits/napi/src/v9/huks_napi_common_item.cpp) · [固定上游 finish 缓冲实现](https://github.com/openharmony/security_huks/blob/334b31453086b90ebe8ab70cc8d9e90cd6694149/interfaces/kits/napi/src/v9/huks_napi_update_finish_session.cpp)。本机 SDK 对应声明位于 `/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/ets/api/@ohos.security.huks.d.ts`。

本轮未修改 H18/H19 的 release 执行、Boot、owner、策略或 mounted-ready 合同，也未关闭完整平台仍待开发/验收项。诊断成功文字只来自实际调用与值比较。
