# CHANGELOG

## 0.1.0-next.15

- Pin NativeSession17. Inbox behavior and persisted formats are unchanged.

## 0.1.0-next.14

- Pin native Session16. Inbox behavior and persisted formats are unchanged.

## 0.1.0-next.13

- Pair the exact NativeSession .next.15 pure-envelope transformation optimization; preserve public protocol and native deadlines.


## 0.1.0-next.12

Pair exact NativeSession .next.14 for the Android origin decode and ASCII validation optimization. DeepLink implementation and public protocol remain unchanged; native consumer rebuild and runtime qualification remain separate.

## 0.1.0-next.11

Pair the exact NativeSession .next.13 dependency/optional peer. JavaScript implementation, declarations and lifecycle budgets remain unchanged; rebuild the consumed native dependency graph.

## 0.1.0-next.10

Pair the exact NativeSession .next.12 dependency. Native source, verified formatting, behavior and public API remain unchanged.

## 0.1.0-next.9

Pair the exact NativeSession .next.11 dependency. Keep the existing verified native formatting, implementation and public API unchanged.

## 0.1.0-next.8

Pair the exact NativeSession .next.10 dependency. Preserve the existing verified native source formatting, behavior and public API.

## 0.1.0-next.7

Pair the exact NativeSession .next.9 dependency. Keep the previously verified native formatting; DeepLink source, behavior and public API are unchanged in this release.

## 0.1.0-next.6

Update the exact NativeSession dependency to .next.8 and format existing native source with verified language equivalence. Native behavior, public API, bridge and independent Harmony coordinates remain unchanged.

## 0.1.0-next.5

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.4

- Update exact first-party dependencies/optional peers for NativeHTTP .next.3 and its matching Session/network graph. This package does not add public API or alter platform behavior; native consumers must rebuild. Harmony HAR coordinates remain independent.

## 0.1.0-next.3

- Update exact first-party dependency/peer coordinates for the NativeFiles Android stage-publication fix. Public API and platform implementation are unchanged in this package; native consumers must rebuild the matching dependency graph. Harmony HAR coordinates remain independent.

## 0.1.0-next.2

- 精确依赖 NativeSession `0.1.0-next.4`；DeepLink/Inbox 原生 API、算法、持久化与密钥格式不变。

## 0.1.0-next.1

- 精确依赖 NativeSession `0.1.0-next.3`；DeepLink/Inbox 算法、原生 API、存储与密钥格式不变。

## 0.1.0-next.0

- DeepLink/Inbox 独立原生库与窄 facade；主 App 通过 Gradle／静态 Pod 引用唯一库 owner，移除宿主重复实现。原 P1 截点由 Git `70feedb` 保留。
- iOS Pod 在 prefix import 之前启用既有 memset_s 所需的 **STDC_WANT_LIB_EXT1**；不改核心算法字节。
- Android Kotlin 类全名从宿主的 `com.boilerplate.*` 改为 `org.foundation.deeplink.*`，异常类名和堆栈随之变化；Context 应用身份、持久化格式、文件/锁路径、AAD、密钥 alias 和显式错误码不变。
- iOS 核心字节、ObjC 名称/selector、C++ namespace、Keychain 标识与已有 NSError domain 不变。新的 facade 用 NSError 表达原字符串错误码，不扩大私有核心可见性。
- 支持 Android 与 iOS 静态 Pods；鸿蒙不支持，动态 USE_FRAMEWORKS 不支持。不提供 JS/RN 接口或自动初始化。
