# B15b iOS 本地签名 Simulator Release 构建

完整 workspace Release build/link **exit0 / BUILD SUCCEEDED**，新独立 `artifacts/p1-batch15b-ios-local-signed-release-r1/DerivedData`，arm64+x86_64。未使用旧 sign-ios-simulator 工具，未修改任何工程配置或生产源，未覆盖未签名包/既有formal archive，未安装或启动模拟器。

显式 Node24.19.0，复用已安装 node_modules/Pods/codegen/prebuilt framework cache；未复制旧 DerivedData，未pod install。实际参数和清除的bundle覆盖沿command.json：`CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= CODE_SIGN_ENTITLEMENTS=<本片绝对path> FOUNDATION_INTERNAL_HOST=NO`，禁自动packager。provider仍无配置而disabled。

## 精确本地身份

本片独立entitlement仅：

- application-identifier：`LOCALTEST.org.reactjs.native.example.Boilerplate`
- keychain-access-groups：同一字符串单组
- get-task-allow：true

使用Root现有只读 `inspectSignedIOSApp`：原包及归档解包后的 `codesign --verify --strict --deep --all-architectures` 全通过。两slice真实 `__TEXT,__entitlements` XML与`__TEXT,__ents_der` DER解析相等、架构间相等；不是只读codesign可能为空的dictionary。实际签名均ad-hoc、teamIdentifier=null。此为自有本地Simulator身份，不是provider开启、正式证书、生产签名门禁或设备Keychain验收。

实际主exe SHA：`1e7c209829de6275f8aadf8af484d88598e82b0fe0709122f8cf1a6e11995c94`；Info SHA：`2a88561bd5139fc28dea5f94276a61d892d1320931fe4148b000bb2c33cf7828`。Info `FoundationInternalHost=NO`、provider四键均缺失。

## 资源/输入核验

实际App归档再解包，全部文件字节/模式一致；字体/OFL准确匹配源、Info.UIAppFonts、20PNG CRC/尺寸、Assets.car AppIcon/SplashIcon、Hermes主bundle存在均通过，详见validation.json。

完整546文件审计inventory中，**1份无关Android host测试**并发变化：`packages/foundation-native-debug/android-candidate-enrollment-gate.test.mjs`，ba8af069…→37696342…。首个“全inventory未变化”检查因此正确失败，原log保留 `package-validation-first.log`。该文件不在主Xcode或iOS host runtime导入图，直接引用搜索证据在 `non-build-audit-drift.json`。本片只将其明确分类为非构建审计漂移；不能称546全部冻结/不变。其余545条source/config快照、脚本/依赖配置及生成物均一致，codegen字节变化0。源码归档排除此无关漂移文件，仅保留其审计before/after hash，不把后来字节伪装成构建时输入。

实际编译无error，日志1421条compiler warning diagnostics另存warnings.json，不宣称零warning。Root前一个未签名包真实启动已记录三类RCTSwiftUI重复class警告；本片没启动，不能说该警告已修复或消失，也不能把它认定为Recovery原因。

## 运行边界

Root的未签名包实际运行停在Foundation Recovery/Retry disabled，未计RN启动通过；Keychain entitlement是待签名对照的假设。本片仅交有效本地签名包供Root在其独立18BF Simulator对照，不自行操作该设备。实际RN、字体视觉/无障碍、Keychain/App UID与schema3 Host/四域能力全部仍待各自验收。
