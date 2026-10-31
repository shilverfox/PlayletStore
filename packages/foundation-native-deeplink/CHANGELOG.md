# CHANGELOG

## 0.1.0-next.0

- P1 原生候选包：复制 Android/iOS DeepLink/Inbox 核心，增加窄 facade；尚未接入 App。
- Android Kotlin 类全名从宿主的 `com.boilerplate.*` 改为 `org.foundation.deeplink.*`，异常类名和堆栈随之变化；Context 应用身份、持久化格式、文件/锁路径、AAD、密钥 alias 和显式错误码不变。
- iOS 核心字节、ObjC 名称/selector、C++ namespace、Keychain 标识与已有 NSError domain 不变。新的 facade 用 NSError 表达原字符串错误码，不扩大私有核心可见性。
- 支持 Android 与 iOS 静态 Pods；鸿蒙不支持，动态 USE_FRAMEWORKS 不支持。不提供 JS/RN 接口或自动初始化。
