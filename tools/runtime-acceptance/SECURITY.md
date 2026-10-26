# Security：实体安装与原生版本升级验收

这些工具和探针只用于测试。`security-probe.js` 导入实体安装的
`@foundation/security`，调用实际 `FoundationSecurity`。Android／iOS 保留九个
原接口及可选 `executeEncoded`；Harmony 使用原有八接口。数量差异不靠伪实现填补。
当前候选是 SDK／native `.2`，早期 `.0`、`.1` 的归档与失败记录保持原样。

## 版本化验收与历史源码对照

移动双端的已归档版本验收必须传入 `--old-build-report`，旧产品取自该报告的
**实际 `.0` 包最终产物**，不用捕获源码编译的 legacy 产品替代：

1. `.0` baseline：保留实际 OS 密钥，写入旧记录／tag，记录已知输入缺陷。
2. 当前候选：先读取旧内容，再完成全八操作、完整文本、密码学及文件严格检查。
3. `.0` 只读降级：观察新数据可读性及旧缺陷，比较受控密文，不宣称旧版也被修好。
4. 当前候选恢复：重验新数据／tag，并仅清理本次记录。

Android `.0` 的 NUL **输入**会截断，但实测旧版能完整读回新版写入的 NUL 文本。
iOS `.1` 的实际 Foundation JSON／UTF-8 解码还丢失首个 BOM；`.2` 必须另外修复、
重建与运行，不能用 Android `.1` 结果替代。旧写入前已丢的 suffix 无法还原。

Harmony 是五阶段：实际 native `.0` baseline → 新版只读旧密文 → 新版严格操作 →
`.0` 只读降级 → 新版恢复。测试 SDK 使用当前安装版本，原生 HAR 分阶段真实替换；
不声称每阶段都是当年同版 SDK。旧 HUKS 密文中完整 NUL 可由新 decoder 恢复，
只读升级须核对原密文 SHA，不重写／换密钥。具体每次产物版本以报告为准。

最初 `legacy-write → final-read → legacy-verify` 三阶段使用抽取前捕获源码，属于
**源码抽取对照**。它有独立产品与证据，不能冒充已归档版本升级。共享 probe 的末阶段
保留历史 `newRecordReadableByOldNative` 等字段名；版本化运行中该阶段实际为新版
恢复，不能据字段名断言旧版验新 tag 成功，必须结合实际安装产品和降级记录解释。

## 构建输入

使用 Node24、不可变 tarball 和对应平台工具链。所有消费者在仓库外实体安装，不能
将能力源码、workspace link 或测试入口变成正式产品依赖。首次构建命令如下；捕获源码
目录须来自 `pre-extraction-source-baseline.json` 并核对原 SHA。

```sh
python3 tools/runtime-acceptance/security-build.py \
  --packages /absolute/frozen-packages \
  --workspace /absolute/new-mobile-workspace \
  --legacy-source /absolute/verified-original-files \
  --output /absolute/new-original-build-evidence
```

后续以 `--upgrade-report /absolute/prior/external-build.json` 在同一临时实体壳中正常
升级 npm 依赖、Pod／Gradle，并输出新证据目录。早期 builder 曾硬编码 `.1`；重跑时须
使用当前支持候选版本的工具并归档执行时 SHA，不能修改历史报告伪装为新执行。
移动薄壳正常 autolinking Security；NativeStorage 需显式 Gradle project 配置，记录与
原生成文件的配置差异。iOS 正常 Pod install 和 Xcode 构建，原始／探针产品分开归档。

```sh
python3 tools/runtime-acceptance/harmony-security-upgrade-build.py prepare \
  --archives /absolute/frozen-packages \
  --old-work /absolute/retained-physical-native0-workspace \
  --work /absolute/new-harmony-workspace \
  --out /absolute/new-harmony-prepare-evidence
```

Harmony 使用已安装 `.4` CLI 的成对 Security／Files HAR 参数，正常 OHPM binary 依赖
与显式 RNOH／Files override。构建消费者前隔离 HAR 开发源码，检查实际 binary 成员，
原样 CLI 壳与测试 JS 壳分别记录。

## 专用运行身份

先检查设备库存。移动身份固定 `org.example.securityconsumer`；Harmony 固定
`org.foundation.securityconsumer`。只操作本任务专用设备，不卸载、不清数据，不删除
既有 AppInfo／Lifecycle 应用或其数据。实际设备与工具路径记录在每次报告中。

```sh
python3 tools/runtime-acceptance/security-runtime.py \
  --platform android --device emulator-5580 \
  --avd foundation_connectivity_delivery_api34_20261024 \
  --native-version 0.1.0-next.2 \
  --old-build-report /absolute/native0/external-build.json \
  --build-report /absolute/current/external-build.json \
  --output /absolute/new-android-runtime-evidence

python3 tools/runtime-acceptance/security-runtime.py \
  --platform ios --device 173917FB-915D-4908-9823-3574ED1DBF52 \
  --native-version 0.1.0-next.2 \
  --old-build-report /absolute/native0/external-build.json \
  --build-report /absolute/current/external-build.json \
  --output /absolute/new-ios-runtime-evidence

python3 tools/runtime-acceptance/harmony-security-upgrade-runtime-r6.py \
  --work /absolute/current-harmony-workspace \
  --prepare-evidence /absolute/current-harmony-prepare-evidence \
  --out /absolute/new-harmony-runtime-evidence
```

Android 使用每阶段正常 Metro CLI 离线 bundle、静态回送已归档 JS，避免活 Metro 图
切换造成错入口。先验证 APK appId 和证书一致，再正常 `install -r`。iOS Simulator
使用匹配 `LOCALTEST` XML／DER embedded Keychain entitlement；探针副本比较原生
`__TEXT,__text` 不变并验签。正常 simctl 安装可能迁移 data-container UUID，工具须跟随
当前同 appId 容器，检查原相对夹具／字节仍在，不能用重建夹具掩盖数据丢失。
这些只是 Simulator 测试签名，不是正式分发签名。

Harmony 专用实例为 `Foundation_H18_API23_R1`、HDC `127.0.0.1:12084`。同 UID 的独立
**test-only fixture producer** 通过官方文件 API 创建随机目录和 abc 文件，再恢复原样
生成器壳。该 helper 不访问 Security／密钥，不改权限，不进入发布包。API23 实测
`fs.symlinkSync` 对合法自身沙箱路径仍报 13900012，因此 H-only 派生 probe 仅对此记录
`PLATFORM_TEST_LIMIT/NOT_VERIFIED`。不能把不存在的链接当拒绝成功；其余文件正例、
目录／traversal 负例、八操作、密码学与五阶段检查保持严格。共享 probe 原 SHA 保留，
派生差异和 helper 源码／产物／安装顺序独立归档。

## 证据与边界

实际 probe 检查 missing／empty／Unicode／NUL／control／DEL／BOM、覆写／删除与 namespace，
SHA256／P256、MAC 后缀篡改与 scope、真实文件摘要及受控路径负例。只带公开签名 fixture，
私钥不进入 RN bundle。ports、编译、OS 操作和正式发布分别报告，不合计重复用例为覆盖率。

保留执行命令和输入 SHA、锁／安装成员、原始与测试产品、实际服务 JS／map、桥记录、截图、
失败和 cleanup。停止本次端口／设备，仅删除自己的夹具，保留应用数据／密钥与共享缓存；
临时消费者／依赖及新 DerivedData 在归档后删除。主工程固定 `artifacts/ios-derived`。

这些验证不证明硬件密钥保护、设备锁定／压力、任意 OS/RN 组合、真机或完整 Session／Boot／
发布权威链。长期 registry／远端 runner 按用户要求暂不部署。
当前完成状态与确切证据见 [Security 接入](../../docs/foundation-v2/security-integration.md)。
