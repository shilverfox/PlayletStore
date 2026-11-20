# Changelog

## Unreleased (Session Lite P3b)

- Preserve headers and actual filtered response headers in Lite HTTP; add native-policy-authorized control requests with separate audience credentials and physical cancellation/drain.

## Unreleased (Session Lite P3a)

- Allow native composition to select the Lite RN facade over the shared Lite HTTP backend; default transport policy unchanged.

## Unreleased (local Session Lite P2a)

- Add explicitly selected Android protocol-4 Lite integration; existing default V3 exports and production selection remain unchanged. No release coordinate is published in P2.

## 0.1.0-next.5

- Android Network cleanup stages the fixed completed head after actual flight drain, deletion and fsync, then uses the existing native cleanup confirmation once. Require fresh closed/status checks, exact full-head CAS, one scope callback and actual postcommit readback. Existing request kinds, formats and budgets remain unchanged. Device verification is pending.

## 0.1.0-next.4

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.3

- Avoid progress-related fresh Session authorization work when no progress listener is subscribed on Android/iOS. Actual progress emission, request dispatch, result publication, cancellation and timeout checks keep their existing authorization requirements. Rebuild native hosts; Harmony HAR coordinates and behavior are unchanged.

## 开发中（未发布）

- Android/iOS 增加 Release 专属签名下载与取消排空接口，沿用同一四域 Network owner；控制面凭据与 Session bearer 隔离。
- 撤销 grant 后等待借用 FD 真正释放；保留 actor 的 raw 下载、上传和 picker 路径拒绝绕过受控准入。

## 0.1.0-next.1

Add Harmony native-only Session access injection, fenced dispatch/publication and durable retirement integration.

## 0.1.0-next.0

- Extract complete native HTTP and v1 transfer implementations from hosts.
- Inject trusted native Session services on mobile; retain original gate and
  retirement logic, owner object capture and terminal settlement semantics.
- Reject v2 reserved markers in v1 entry points; no silent authorization downgrade.
- Harmony retains legacy v1 and rejects unavailable Session v2 explicitly.
