# @foundation/environment

版本 `0.1.0-next.0`。不依赖 React Native 的环境、应用信息和存储 namespace 校验。

```ts
import {
  validateEnvironmentConfig,
  validateAppInfo,
  namespace,
} from "@foundation/environment";
const config = validateEnvironmentConfig(
  {
    environmentId: "production",
    endpoints: { api: "https://api.example.com/" },
  },
  {
    mode: "release",
    releaseEnvironmentId: "production",
    allowed: { production: { api: "https://api.example.com/" } },
  },
);
const key = namespace(config.environmentId, "feed", null);
```

策略来自宿主可信配置：release 环境固定，端点须与白名单规范化结果完全一致，禁止凭证、query、fragment，release 只允许 HTTPS；internal 只允许明确列出的 HTTP/HTTPS 地址。返回配置与端点冻结，未知公开字段拒绝。

`validateAppInfo` 校验三端公开 metadata 和嵌套屏幕信息，返回冻结副本。它不读取系统，也不验证能力已实际注册；`runtimeId`／`capabilities` 必须由宿主真实构建和能力协商提供，不能从待加载业务模块自报。

`namespace` 是 JSON 编码身份 key，不是文件系统路径、加密或授权边界；须交给受控 storage adapter。环境切换、账户退出和数据清理仍由宿主生命周期管理。

交付 ESM 与完整声明，根入口为公开契约，不包含源码导入路径、原生实现或调试工具。
