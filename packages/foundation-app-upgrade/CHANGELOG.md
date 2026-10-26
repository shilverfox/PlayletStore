# Changelog

## 0.1.0-next.0

- 首次公开版本依赖交付，保留 index、schema、native、transport、UpgradeGuide 五个完整入口及其声明。
- 精确依赖 `@foundation/config@0.1.0-next.0`，通过公开根入口与 schema 子入口共用唯一校验器，移除跨包源码路径。
- 保留既有签名声明、升级专属持久身份域、revision/expiry、强制准入、取消/迟到结果和引导语义；不内置放宽原生发行目录的回退。
- React 19.2.3、RN0.84.0/0.84.1 与 NativeAppStore0.1.0-next.0 作为可选 peer；引导独立入口采用与交付工具一致的 JSX 构建导入。
