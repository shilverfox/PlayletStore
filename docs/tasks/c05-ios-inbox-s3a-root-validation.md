# iOS Inbox S3a：Prepared 原语验收

2026-10-20。Root 选择性合入九项新增作者：四个原生头/实现、四个 host/reference 文件和一份实施文档；原 CI31 的 1,063 输入均未改。新增代码实现 FDPT/FDIP 编解码、固定 prepare AEAD 域及封闭的认证候选类型。

- [x] Root 与独立 agent 使用 Node24、新目录复跑 host 4/4：1,684 项唯一原生检查、七个编译拒绝负控、七份真实随机 native 帧由独立 Node 解密，包含准确 1,049,114 字节最大帧。
- [x] 独审另写字节/AAD 解析器，打开七个 FDIP 与十四个 FDIB；新增二十个非法 successor/scope/canonical 候选的真实 native 拒绝通过。旧 S1 host 回归通过。
- [x] R1 实际 SDK 编译成功，但链接出现 macOS sysroot 警告，最终库 SDK 元数据为 27.0；该轮完整链接门禁拒绝，原始结果保留。
- [x] R2 只修工具环境：显式 `xcrun --sdk iphonesimulator` 与 SDKROOT。八个源码输入不变，十条真实命令全部 exit0、无警告；八个 object、两个库均为正确架构/Simulator platform7/min15.1/SDK27.1，实际对象链接链与 Foundation/CryptoKit 加载已独验。
- [x] 统一 CI r32：1,071 源输入前后一致；Node 1,260 pass / 733 skip / 0 fail，七组 React、类型及 lint 通过。733 skip 单列，不计功能通过。
- [x] 752 份证据及库存完整归档；包含原 R1 链接问题与 Root 只读符号解析器的内部类判定错误。
- [ ] Main PBX Sources 接线、整包 SDK 与真实应用运行尚未包含本片。
- [ ] S3b ordinary head writer/loader、S3c WAL/Journal、Store/Ingress/Session 后续集成。

本片显式 32 字节 key 输入是原语接口，不证明 Keychain 来源。Structural 与 AuthenticatedCandidate 都不表示 current、durable、commit 或业务授权；没有新增 Files、Keychain 写操作、通用 MAC 或调用方自选 nonce/AAD。

[Root 精确合入](../../artifacts/p1-c05-ios-s3a-root-integration-r1/integration.json) · [Root SDK 产物核验](../../artifacts/p1-c05-ios-s3a-sdk-root-artifact-r2/validation.json) · [SDK 独审](../../artifacts/p1-c05-ios-s3a-root-frozen/sdk-r2-independent/REVIEW.md) · [冻结回执](../../artifacts/p1-c05-ios-s3a-root-freeze-validation.json)

归档 SHA256 `fdbb55585ccf5a8301f5f4f11e7878203dd07de86d083530b45f989f3f536dd1`。候选清单 1,072 含实施文档；CI 清单不含该 Markdown，因此实际为 1,071。
