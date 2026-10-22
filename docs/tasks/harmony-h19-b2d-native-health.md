# H19 B2d：原生健康生产与全局 Boot 提交

2026-10-21。基线为CI45归档源码1135项；Root随后测试工作目录修复是独立delta，不允许整树回贴。

## 目标与完成条件

- [ ] 提供实际可成功的原生健康路径：当前RNInstance/HostLease、不可变执行Plan、策略/Boot、实际双root提交、编译owned业务predicate、全部必需图片真实native decode completion与字体注册、STARTUP稳定窗口全部匹配。
- [ ] 全局硬化FoundationBoot.markRelease与prepareReleaseHealth，不能通过旧healthy布尔或字符串scope绕过，也不能仅永久拒绝新旧正向路径后声称完成。
- [ ] 首方FoundationReleaseImage沿用真实RNOH ImageProps/State/EventEmitter及base行为，从对象出生观察native completion/error与source incarnation。Harmony选用；Android/iOS保持各自既有Image实现。
- [ ] 第一方字体展示使用实际成功注册的同一FontCollection建立StyledString并交给真实TextNode；保留collection/bytes至owner drain，不能以RNOH void注册返回或未参与显示的独立collection假充成功。Android/iOS既有Text不变。
- [ ] 新业务predicate由编译native实现，预期模块身份来自已原生验证的签名内容，支持合法版本更新。JS onReady/onLoad/healthy布尔不作为native proof生产者。该predicate不证明任意业务语义或GPU像素。
- [ ] 最终seal await之后仍需同步原生重验：同MAIN栈检查实际handler/owner/Plan/policy/Boot/节点/资源/window，先消费一次nonce，再执行固定的同步FS发布closure；不得跨await消费旧receipt。
- [ ] 新NAPI私有接缝不注册TurboModule或远端JS mint入口。registry放在同一真实共享lib，由RNOH与ArkTS消费者引用，不能各编译一份静态registry；nonce异常不回收再用。
- [ ] owner撤回、后台、policy变化、节点/资源替换、image error、窗口/lease过期、双消费、seal期间竞态、发布后关闭失败均有实际body反例；错误不提前healthy。
- [ ] 完成原生/ArkTS编译与host正负用例后，再单独完成新的Metro、SDK和设备验收。所有formal/fixture/shared/config开关在完整验收前保持false。

## 已核准的本地真实接口依据

SDK native_node.h 的addNodeEventReceiver支持同node多个receiver，在global receiver之前触发，禁止保存短生命周期ArkUI_NodeEvent指针。NODE_IMAGE_ON_COMPLETE的data[0]==1才表示decoded成功，0仅表示loaded。

RNOH ImageNode.cpp同样仅将状态1转交onComplete。ImageComponentInstance非final，实际onComplete/onError/onPropsChanged可扩展。但RNInstanceFactory将RNOHCorePackage放在最前，单纯在FoundationPackage覆盖同名Image不会生效，因此使用第一方独立component descriptor。

## 后续完整H19要求

- [ ] durable Boot intent、shared CAS与ACK在所有中断切点恢复，不能把native journal落盘即视为整体healthy。
- [ ] healthy/failed outbox与自部署服务真实重试，覆盖断网、超时、重复回执、服务器拒绝与冷启动。
- [ ] 两模块/资源实际端上执行、前后台撤回、冷启动与完整健康计数、真机矩阵。

本片不能用draw回调代替图片完成或业务predicate，也不修改既有发布签名帧。新增组件改变JS输入，后续SDK不能复用旧7bundle冒称已集成；需真正预钉实际BiSheng编译器。
