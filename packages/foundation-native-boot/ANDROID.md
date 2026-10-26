# Android NativeBoot 接入

<!-- foundation-current-packages:start -->

```sh
npm install --save-exact @foundation/native-boot@0.1.0-next.0
```

<!-- foundation-current-packages:end -->

该版本从团队私有源或冻结 tarball 安装；不表示已部署公共 npm。原生源码完整位于 `android/`，namespace 为 `org.foundation.boot`。依赖中另外包含鸿蒙所需 NativeSecurity；这不表示 Android Boot 调用其 HUKS 实现。以实际 autolink 输出核对各平台依赖，不复制源码。

RN CLI 可自动注册零参数 `FoundationBootPackage`。自动注册只安装桥，不执行宿主启动协议。宿主必须在 ReactHost/首个 JS realm 启动前安装一次可信原生配置，然后调用 `FoundationBootLedger.beginHostBoot(application)`，根据返回的 `recoveryRequired` 决定是否进入恢复界面。

```kotlin
import org.foundation.boot.BootHostConfiguration
import org.foundation.boot.FoundationBootHost
import org.foundation.boot.FoundationBootLedger

// Application 持有同一个配置对象；不是 JS、intent 或远端配置。
private val bootConfiguration = BootHostConfiguration(
  preflight = { context -> TrustedEnrollmentPolicy.preBootCheck(context) },
  binaryIdentity = { context ->
    "${BuildConfig.VERSION_NAME}:${BuildConfig.VERSION_CODE}:${context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime}"
  },
  snapshotObserver = { snapshot -> bootSnapshot = snapshot },
)
// Application.onCreate，先于加载 RN：
FoundationBootHost.configure(bootConfiguration)
bootSnapshot = FoundationBootLedger.beginHostBoot(this)
```

`TrustedEnrollmentPolicy` 代表宿主既有原生准入服务，不是本包提供的空实现。已有 Session/CandidateEnrollment 的应用必须委托原检查：库在每一次原有 Boot OS 锁取得后、读取或创建 ledger/服务密钥之前同步调用它，包括 snapshot、重载、健康确认和 `withSessionGate`。只在启动时检查一次会破坏合同。没有该域的新宿主也必须以可信原生代码明确选择其策略；本包不会因缺配置自动跳过检查。该回调不得异步返回、重新进入 Boot，或反转 Boot → Session 的锁顺序。

配置在进程中不可替换：再次传入同一个对象允许，不同对象始终拒绝。首次使用时缺配置会冻结不可用状态，后续不能提升为已配置。配置 API 不通过 RN 暴露。`binaryIdentity` 在原来的读点执行，必须表示宿主实际版本/构建与安装更新时间；不要使用库 BuildConfig。主仓库宿主显式传入原版本字符串算法，HMAC 的 appId 仍来自实际 `Context.packageName`。

NativeStorage 没有伪造的 ReactPackage，需要消费者在 `settings.gradle` 显式接入已安装包；与其他能力共享同一项目：

```gradle
def storageManifest = providers.exec {
  workingDir rootDir
  commandLine 'node', '-p', "require.resolve('@foundation/native-storage/package.json')"
}.standardOutput.asText.get().trim()
include ':foundation-native-storage'
project(':foundation-native-storage').projectDir = new File(new File(storageManifest).parentFile, 'android')
```

Image/HTTP/Files 等已接好这个项目时不再重复 include。Boot 库依赖此项目的唯一 commit/JNI 实现，不编译另一份 helper 或 `foundation_storage.so`。

完整桥为 `getState`、`markHostReady`、`beginRelease`、`markRelease`、`beginReleaseScoped`、`cancelRelease`、`getPolicyCancellation`、`ackPolicyCancellation`、`prepareReleaseHealth`、`getReleaseHealth`、`ackReleaseHealth`。旧 `E_BOOT`、15 秒期限、阈值 3、原健康/取消日志和 ACK 语义保留。原生还提供 `prepareReload`、`retryHost` 和 `withSessionGate`。Android 恢复 Activity/文案仍由宿主持有；主宿主保留原实现，观察者同步更新其快照。

持久 ABI 保留 `noBackupFilesDir/foundation-boot/state.json`、`state.lock`、3 秒文件锁、`foundation.native.boot.hmac.v1` alias，以及 `foundation-native-boot-v1\0appId\0payload` 的 HMAC 输入、schema1 和已有日志补字段规则。缺失/损坏的历史状态继续拒绝，不能删除密钥或数据后重新开始。包化源码测试不代表已完成实际安装升级或 OS 密钥兼容验收。
