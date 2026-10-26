# Native AppStore 合同

此合同对应 `0.1.0-next.0` 的原生公开基线。桥名保持 `FoundationAppStore`，唯一 JS 方法为 `openAppStore(input): Promise<receipt>`。

输入必须精确包含以下八个字段，不接受额外字段：

| 字段              | 含义                                      |
| ----------------- | ----------------------------------------- |
| `protocolVersion` | 数值 1，布尔值不算版本                    |
| `appId`           | 可信产品身份                              |
| `binaryAppId`     | 实际应用安装身份，原生再次核验            |
| `environment`     | catalog 对应环境                          |
| `platform`        | android／ios／harmony，与当前原生平台一致 |
| `channel`         | 已批准的分发渠道                          |
| `targetId`        | catalog 中唯一命中的目标                  |
| `uri`             | 与已批准目标逐字相同的 URI                |

原生同时比对 scope、目标、实际 binary identity 和平台 URL 规则。JS 中已有的 catalog 校验不替代原生授权；本库不从 RN 请求构造可信 catalog。字符串长度、控制字符与 URL 解析按既有平台规则保留，不能仅凭字段一致宣称三端全部 Unicode／URI 语义相同。

成功回执精确包含 `schemaVersion: 1`、`opened: true`、当前 `platform`、命中的 `channel` 与 `targetId`。`opened` 仅表示系统接受打开请求，不表示安装完成、用户进入指定页面或升级约束解除。

Android public 目标仅接受实际 appId 对应的 Google Play HTTPS 地址，Intent 显式指定 `com.android.vending`；缺少 handler 时拒绝，不以浏览器回退伪造 Play 成功。iOS public 目标保留既有 itunes 应用 ID 地址规则，系统 openURL 完成后处理 accepted。Harmony 目前仅支持批准的 internal HTTPS 目标，不声明已有 AppGallery public 渠道。

internal 目标禁止查询参数；所有平台拒绝 userinfo／fragment 等不合规目标，且要求 URI 与可信配置相等。目标不能由服务下发任意字符串替换。Production 未提供批准 catalog 时保持空配置，不能借用内部诊断地址。

| 情况                      | 既有行为与边界                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| 默认空 catalog            | Android 桥先返回 `E_UNAVAILABLE`；iOS／Harmony 在合法请求校验后返回 `E_UNSUPPORTED`，未统一错误顺序 |
| 非法输入或目标越界        | 保留 `E_INVALID_ARGUMENT`／`E_TARGET_REJECTED` 及各端校验顺序                                       |
| 非前台                    | `E_BACKGROUND`；Android 核对有效当前 Activity，iOS 原实现仅要求 UIApplication active                |
| 同进程已有打开操作        | `E_BUSY`，跨 RN 模块实例共用该能力的物理忙状态                                                      |
| 销毁或迟到回调            | `E_DISPOSED` 围栏；不保证已经开始的系统打开能够取消                                                 |
| OS 不接受或无渠道 handler | `E_UNAVAILABLE`                                                                                     |

Harmony 新实现将使用 canonical NativeLifecycle 的实际 context／stage／page 准入。它加强旧实现仅按 Ability 名称判断的逻辑，属于显式新增保证；打开外部页面导致后台后不再以旧前台 lease 拒绝已接受的结果。iOS 场景前台增强未混入此次搬迁。

原生初始化接口与深拷贝／冻结策略新增，用于解除宿主类名和生成文件依赖；它不是 JS 协议的新配置能力。NativeLifecycle 的 Harmony 依赖必须保持唯一物理身份。原生库不取得 Boot、Session、Upgrade controller 或强制升级状态的管理权。
