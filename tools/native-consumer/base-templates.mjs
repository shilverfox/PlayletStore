import fs from "node:fs";
import { readDevtoolsPolicy, applyDevtools } from "./devtools-templates.mjs";
import {
  readReleaseRuntimeMode,
  applyReleaseRuntime,
} from "./release-templates.mjs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { applyFoundationHarmony } from "./foundation-harmony-templates.mjs";
import {
  applyFederationFiles,
  applyUrlPolyfill,
} from "./federation-templates.mjs";
import { androidFiles, iosFiles } from "./native-templates.mjs";
import {
  applyFoundationNativeV3,
  readFoundationNativePolicy,
} from "./native-v3-templates.mjs";

const fixedPackages = {
  "@foundation/boot": "0.1.0-next.4",
  "@foundation/session": "0.1.0-next.15",
  "@foundation/native-network": "0.1.0-next.5",
  "@foundation/native-boot": "0.1.0-next.4",
  "@foundation/native-session": "0.1.0-next.12",
  "@foundation/native-http": "0.1.0-next.4",
  "@foundation/native-storage": "0.1.0-next.3",
  "@foundation/native-security": "0.1.0-next.6",
  "@foundation/native-files": "0.1.0-next.3",
};
const nativeModules = [
  "boot",
  "session",
  "http",
  "storage",
  "security",
  "files",
  "image",
  "deeplink",
];
const exact = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** Only immutable npm archives are read; never install, link or reference workspace source. */
function packageDependencies(options, requiredPackages = fixedPackages) {
  const directory = options["foundation-packages-dir"];
  if (options.registry) {
    const registry = new URL(options.registry);
    if (
      !["http:", "https:"].includes(registry.protocol) ||
      registry.username ||
      registry.password ||
      registry.search ||
      registry.hash
    )
      throw Error(
        "Invalid registry; configure credentials outside the generated app",
      );
  }
  if (!directory) {
    if (!options.registry)
      throw Error(
        "--base foundation requires --registry or --foundation-packages-dir",
      );
    return {
      dependencies: { ...requiredPackages },
      inputs: Object.entries(requiredPackages).map(([name, version]) => ({
        name,
        version,
        source: "registry",
      })),
    };
  }
  if (!path.isAbsolute(directory) || !fs.statSync(directory).isDirectory())
    throw Error(
      "--foundation-packages-dir must be an existing absolute archive directory",
    );
  const archives = new Map();
  for (const filename of fs.readdirSync(directory).sort()) {
    if (!filename.endsWith(".tgz")) continue;
    const archive = fs.realpathSync(path.join(directory, filename));
    if (!fs.statSync(archive).isFile())
      throw Error("Invalid package archive: " + filename);
    const metadata = JSON.parse(
      execFileSync("tar", ["-xOf", archive, "package/package.json"], {
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
      }),
    );
    const key = `${metadata.name}@${metadata.version}`;
    if (archives.has(key))
      throw Error("Duplicate package coordinate in archive directory: " + key);
    archives.set(key, { archive, metadata });
  }
  const dependencies = {},
    inputs = [],
    queue = Object.entries(requiredPackages);
  for (let index = 0; index < queue.length; index++) {
    const [name, version] = queue[index];
    if (Object.hasOwn(dependencies, name)) {
      if (inputs.find((input) => input.name === name).version !== version)
        throw Error("Conflicting exact package requirements: " + name);
      continue;
    }
    if (!exact.test(version))
      throw Error(
        "Foundation archives require exact internal dependency versions: " +
          name,
      );
    const item = archives.get(`${name}@${version}`);
    if (!item)
      throw Error("Missing foundation archive: " + name + "@" + version);
    dependencies[name] = "file:" + item.archive;
    inputs.push({ name, version, source: "archive", archive: item.archive });
    for (const [dependency, required] of Object.entries(
      item.metadata.dependencies ?? {},
    ))
      if (dependency.startsWith("@foundation/"))
        queue.push([dependency, required]);
  }
  return { dependencies, inputs };
}

function androidFoundation(files, name, identity) {
  const folder = `android/app/src/main/java/${identity.replaceAll(".", "/")}`;
  files.set(
    "android/settings.gradle",
    files.get("android/settings.gradle") +
      nativeModules
        .map(
          (module) =>
            `include ':foundation-native-${module}'\nproject(':foundation-native-${module}').projectDir = file('../node_modules/@foundation/native-${module}/android')\n`,
        )
        .join(""),
  );
  files.set(
    "android/app/build.gradle",
    files
      .get("android/app/build.gradle")
      .replace(
        "defaultConfig {",
        "buildFeatures { buildConfig true }\n  defaultConfig {",
      )
      .replace(
        "dependencies {",
        "dependencies {\n" +
          nativeModules
            .map(
              (module) =>
                `  implementation project(':foundation-native-${module}')`,
            )
            .join("\n") +
          "\n",
      ),
  );
  files.set(
    `${folder}/MainApplication.kt`,
    `package ${identity}
import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import org.foundation.boot.BootHostConfiguration
import org.foundation.boot.FoundationBootHost
import org.foundation.boot.FoundationBootLedger
import org.foundation.boot.FoundationBootPackage
import org.foundation.session.FoundationSessionHost
import org.foundation.session.SessionHostConfiguration
import org.foundation.session.FoundationSessionPackage
import org.foundation.session.FoundationSessionHttpService
import org.foundation.http.FoundationNetworkPackage
import org.foundation.http.HttpHostConfiguration
import org.foundation.http.HttpsOnlyHttpTransportPolicy
import org.foundation.security.FoundationSecurityPackage
import org.foundation.files.FoundationFilesPackage
import org.foundation.image.FoundationImagePackage

class MainApplication : Application(), ReactApplication {
  lateinit var bootSnapshot: org.json.JSONObject
  private val sessionConfiguration = SessionHostConfiguration(
    applicationId = "${identity}", internalHost = false,
    candidateKeyProviderEnabled = false, candidateKeySigningPolicyHash = "",
    moduleStorage = FoundationModuleStoragePort(), anonymousOnly = true,
  )
  private val bootConfiguration = BootHostConfiguration(
    preflight = { context -> FoundationSessionHost.preBootCheck(context) },
    binaryIdentity = { context -> "\u0024{BuildConfig.VERSION_NAME}:\u0024{BuildConfig.VERSION_CODE}:\u0024{context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime}" },
    snapshotObserver = { snapshot -> bootSnapshot = snapshot },
  )
  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(applicationContext, PackageList(this).packages.apply {
      add(FoundationBootPackage())
      add(FoundationSessionPackage())
      add(FoundationNetworkPackage(HttpHostConfiguration(FoundationSessionHttpService(this@MainApplication), HttpsOnlyHttpTransportPolicy)))
      add(FoundationSecurityPackage())
      add(FoundationFilesPackage())
      add(FoundationImagePackage())
    }, useDevSupport = BuildConfig.DEBUG)
  }
  override fun onCreate() {
    super.onCreate()
    FoundationSessionHost.configure(sessionConfiguration)
    FoundationBootHost.configure(bootConfiguration)
    bootSnapshot = FoundationBootLedger.beginHostBoot(this)
    loadReactNative(this)
  }
}
`,
  );
  files.set(
    `${folder}/FoundationModuleStoragePort.kt`,
    `package ${identity}
import android.content.Context
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.RandomAccessFile
import java.nio.channels.OverlappingFileLockException
import org.foundation.session.SessionModuleStoragePort

/** No dynamic module writer is installed in this base. Unknown inventory fails
 * closed; adopting an existing app requires its real ModuleStorage adapter. */
internal class FoundationModuleStoragePort : SessionModuleStoragePort {
  private fun fingerprint(stat: android.system.StructStat): List<Long> =
    listOf(stat.st_dev, stat.st_ino, stat.st_uid.toLong(), stat.st_gid.toLong(), stat.st_mode.toLong())
  private fun directoryIdentity(file: File): List<Long> {
    val stat = Os.lstat(file.path)
    check(OsConstants.S_ISDIR(stat.st_mode) && stat.st_uid == Os.getuid()) { "E_DEBUG_MIGRATION_REQUIRED" }
    return fingerprint(stat)
  }
  /** Only Context-selected bases may have a canonical OS alias. Private children
   * keep their exact path and must never resolve through a symbolic link. */
  private inner class DirectoryAnchor(private val original: File, trustedBase: Boolean = false) {
    val path: File = if (trustedBase) original.canonicalFile else original.absoluteFile
    private val identity = directoryIdentity(path)
    init { verify() }
    fun verify() {
      check(original.canonicalFile == path && directoryIdentity(original) == identity && directoryIdentity(path) == identity) { "E_DEBUG_MIGRATION_REQUIRED" }
    }
  }
  private fun absentOrDirectory(file: File): Boolean = try {
    check(OsConstants.S_ISDIR(Os.lstat(file.path).st_mode)) { "E_DEBUG_MIGRATION_REQUIRED" }; false
  } catch (error: ErrnoException) { if (error.errno == OsConstants.ENOENT) true else throw error }
  private fun root(base: DirectoryAnchor): DirectoryAnchor {
    base.verify()
    val directory = File(base.path, "foundation")
    if (absentOrDirectory(directory)) check(directory.mkdir()) { "E_DEBUG_IDENTITY_UNAVAILABLE" }
    return DirectoryAnchor(directory).also { base.verify() }
  }
  private fun directory(base: DirectoryAnchor, relative: String, anchors: MutableList<DirectoryAnchor>): File? {
    var current = base.path
    for (part in relative.split('/')) {
      current = File(current, part)
      if (absentOrDirectory(current)) return null
      anchors.add(DirectoryAnchor(current))
    }
    return current
  }
  override fun <T> withExclusiveLock(context: Context, work: () -> T): T {
    val trusted = DirectoryAnchor(context.filesDir, true)
    val base = root(trusted)
    val locks = File(base.path, "locks")
    if (absentOrDirectory(locks)) check(locks.mkdir()) { "E_DEBUG_IDENTITY_UNAVAILABLE" }
    val lockDirectory = DirectoryAnchor(locks)
    val file = File(locks, "foundation-modules.lock")
    try { check(OsConstants.S_ISREG(Os.lstat(file.path).st_mode)) { "E_DEBUG_MIGRATION_REQUIRED" } }
    catch (error: ErrnoException) { if (error.errno != OsConstants.ENOENT) throw error }
    return RandomAccessFile(file, "rw").use { opened ->
      val descriptor = Os.fstat(opened.fd)
      check(OsConstants.S_ISREG(descriptor.st_mode) && descriptor.st_uid == Os.getuid()) { "E_DEBUG_MIGRATION_REQUIRED" }
      fun verify() {
        trusted.verify(); base.verify(); lockDirectory.verify()
        check(fingerprint(Os.lstat(file.path)) == fingerprint(descriptor) && fingerprint(Os.fstat(opened.fd)) == fingerprint(descriptor)) { "E_DEBUG_MIGRATION_REQUIRED" }
      }
      verify()
      var lock: java.nio.channels.FileLock? = null
      val deadline = android.os.SystemClock.elapsedRealtime() + 3000
      while (lock == null) {
        lock = try { opened.channel.tryLock() } catch (_: OverlappingFileLockException) { null }
        if (lock == null) {
          check(android.os.SystemClock.elapsedRealtime() < deadline) { "E_DEBUG_IDENTITY_UNAVAILABLE" }
          Thread.sleep(10)
        }
      }
      lock.use { try { verify(); work() } finally { verify() } }
    }
  }
  override fun validateEmptyLegacyInventory(context: Context) {
    val trusted = DirectoryAnchor(context.filesDir, true)
    val base = root(trusted)
    val secureBase = DirectoryAnchor(context.noBackupFilesDir, true)
    val anchors = mutableListOf(trusted, base, secureBase)
    try {
      for (relative in listOf("installed/debug", "pointers/debug", "staging", "quarantine", "journals")) {
        val area = directory(base, relative, anchors) ?: continue
        check(area.list()?.isEmpty() == true) { "E_DEBUG_MIGRATION_REQUIRED" }
      }
      val secure = File(secureBase.path, "foundation-secure")
      if (!absentOrDirectory(secure)) {
        anchors.add(DirectoryAnchor(secure))
        check(secure.list()?.isEmpty() == true) { "E_DEBUG_MIGRATION_REQUIRED" }
      }
    } finally { anchors.forEach { it.verify() } }
  }
}
`,
  );
  files.set(
    `${folder}/MainActivity.kt`,
    `package ${identity}
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import org.foundation.boot.FoundationBootLedger
class MainActivity : ReactActivity() {
  override fun getMainComponentName(): String? = if ((application as MainApplication).bootSnapshot.getBoolean("recoveryRequired")) null else "${name}"
  override fun createReactActivityDelegate(): ReactActivityDelegate = object : DefaultReactActivityDelegate(this, "${name}", fabricEnabled) {
    override fun getMainComponentName(): String? = this@MainActivity.mainComponentName
  }
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val app = application as MainApplication
    if (!app.bootSnapshot.getBoolean("recoveryRequired")) return
    val layout = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32, 64, 32, 32) }
    val detail = TextView(this).apply { text = "Foundation native recovery: " + app.bootSnapshot.toString() }
    layout.addView(detail)
    layout.addView(Button(this).apply {
      text = "Retry startup"; isEnabled = app.bootSnapshot.getString("reason") != "storage-unavailable"
      setOnClickListener { try { app.bootSnapshot = FoundationBootLedger.retryHost(this@MainActivity, app.bootSnapshot.getString("bootId")); recreate() } catch (_: Exception) { detail.text = "Native startup unavailable; existing data retained." } }
    })
    setContentView(layout)
  }
}
`,
  );
}

function iosFoundation(files, name) {
  const host = `ios/${name}/FoundationBaseHost`;
  files.set(
    host + ".h",
    "#import <UIKit/UIKit.h>\nNS_ASSUME_NONNULL_BEGIN\n@interface FoundationBaseHost : NSObject\n+" +
      " (NSDictionary *)prepare;\n+ (NSDictionary *)retry;\n+ (UIViewController *)recoveryControlle" +
      "rWithRetry:(void (^)(void))retry NS_SWIFT_NAME(recoveryController(retry:));\n@end\nNS_ASSUME" +
      "_NONNULL_END\n",
  );
  files.set(
    host + ".mm",
    '#import "FoundationBaseHost.h"\n#import <FoundationNativeBoot/FoundationBoot.h>\n#import <Fo' +
      "undationNativeDeepLink/FoundationNativeDeepLink.h>\n#import <FoundationNativeSession/Founda" +
      "tionSessionHostConfiguration.h>\n#import <FoundationNativeSession/FoundationCandidateEnroll" +
      "mentGate.h>\n#import <FoundationNativeSession/FoundationSessionNativeServices.h>\n#import <F" +
      "oundationNativeSession/FoundationDebugIdentityRegistry.h>\n#import <FoundationNativeHttp/Fo" +
      "undationNetworkHostConfiguration.h>\n#include <sys/stat.h>\n#include <sys/file.h>\n#include <" +
      "fcntl.h>\n#include <unistd.h>\n#include <errno.h>\n\nstatic void BaseRequire(BOOL ok) { if (!o" +
      'k) @throw [NSException exceptionWithName:@"FoundationBaseInventory" reason:@"E_DEBUG_MIGRA' +
      'TION_REQUIRED" userInfo:nil]; }\nstatic NSString *BaseRoot(void) {\n  NSString *support = NS' +
      "SearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES).fi" +
      "rstObject;\n  BaseRequire(support != nil);\n  NSString *root = [support stringByAppendingPat" +
      'hComponent:@"foundation"];\n  struct stat st;\n  if (lstat(root.fileSystemRepresentation, &s' +
      "t) != 0) {\n    BaseRequire(errno == ENOENT);\n    BaseRequire([NSFileManager.defaultManager" +
      " createDirectoryAtPath:root withIntermediateDirectories:YES attributes:@{NSFilePosixPermis" +
      "sions:@0700} error:nil]);\n    BaseRequire(lstat(root.fileSystemRepresentation, &st) == 0);" +
      "\n  }\n  BaseRequire(S_ISDIR(st.st_mode)); return root;\n}\nstatic NSString *BaseDirectory(NSS" +
      "tring *root, NSString *relative) {\n  NSString *current = root; struct stat st;\n  for (NSSt" +
      'ring *part in [relative componentsSeparatedByString:@"/"]) {\n    current = [current string' +
      "ByAppendingPathComponent:part];\n    if (lstat(current.fileSystemRepresentation, &st) != 0)" +
      " { BaseRequire(errno == ENOENT); return nil; }\n    BaseRequire(S_ISDIR(st.st_mode));\n  }\n " +
      " return current;\n}\n@interface FoundationBaseModuleStorage : NSObject<FoundationSessionModu" +
      "leStoragePort>\n@end\n@implementation FoundationBaseModuleStorage\n- (id)withExclusiveLock:(i" +
      "d (^)(void))work {\n  NSString *root = BaseRoot(); NSString *locks = [root stringByAppendin" +
      'gPathComponent:@"locks"]; struct stat st;\n  if (lstat(locks.fileSystemRepresentation, &st)' +
      " != 0) { BaseRequire(errno == ENOENT && mkdir(locks.fileSystemRepresentation, 0700) == 0);" +
      " }\n  else BaseRequire(S_ISDIR(st.st_mode));\n  NSString *path = [locks stringByAppendingPat" +
      'hComponent:@"foundation-modules.lock"];\n  int fd = open(path.fileSystemRepresentation, O_C' +
      "REAT|O_RDWR|O_NOFOLLOW, 0600); BaseRequire(fd >= 0);\n  @try {\n    BaseRequire(fstat(fd, &s" +
      "t) == 0 && S_ISREG(st.st_mode));\n    struct stat named; BaseRequire(lstat(path.fileSystemR" +
      "epresentation, &named) == 0 && named.st_dev == st.st_dev && named.st_ino == st.st_ino);\n  " +
      "  double deadline = NSProcessInfo.processInfo.systemUptime + 3;\n    while (flock(fd, LOCK_" +
      "EX|LOCK_NB) != 0) { BaseRequire((errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR" +
      ") && NSProcessInfo.processInfo.systemUptime < deadline); usleep(10000); }\n    return work(" +
      ");\n  } @finally { flock(fd, LOCK_UN); close(fd); }\n}\n- (void)validateDebugInventory:(id)re" +
      "gistry {\n  // This thin base has no dynamic module writer. Unknown/registered Debug state\n" +
      "  // requires an application's full inventory adapter, never an invented empty result.\n  i" +
      "f (registry && registry != NSNull.null) {\n    FDValidateRegistry(registry);\n    BaseRequir" +
      'e([registry isKindOfClass:NSDictionary.class] && [registry[@"records"] isKindOfClass:NSArr' +
      'ay.class]);\n    for (NSDictionary *record in registry[@"records"]) {\n      BaseRequire([re' +
      'cord isKindOfClass:NSDictionary.class] && [record[@"sessions"] isKindOfClass:NSArray.class' +
      ']);\n      BaseRequire([record[@"sessions"] count] == 0);\n    }\n  }\n  NSString *root = Base' +
      'Root();\n  for (NSString *relative in @[@"installed/debug", @"pointers/debug", @"staging", ' +
      '@"quarantine", @"journals"]) {\n    NSString *directory = BaseDirectory(root, relative); if' +
      " (!directory) continue;\n    NSError *error = nil; NSArray *children = [NSFileManager.defau" +
      "ltManager contentsOfDirectoryAtPath:directory error:&error];\n    BaseRequire(children != n" +
      "il && error == nil && children.count == 0);\n  }\n}\n@end\n@interface FoundationBaseSessionFen" +
      "ce : NSObject<FoundationNetworkSessionFenceProvider>\n@end\n@implementation FoundationBaseSe" +
      "ssionFence\n- (id)withNetworkFence:(NSDictionary *)identity fence:(NSDictionary *)fence aut" +
      "hentication:(NSString *)authentication work:(id (^)(NSString *))work { return FoundationSe" +
      "ssionWithNetworkFence(identity, fence, authentication, work); }\n- (id)retireNetworkIdentit" +
      "y:(NSDictionary *)identity work:(id (^)(void))work { return FoundationSessionRetireNetwork" +
      "Identity(identity, work); }\n@end\nstatic NSDictionary *BaseBootSnapshot;\n@implementation Fo" +
      "undationBaseHost\n+ (NSDictionary *)prepare {\n  static dispatch_once_t once;\n  dispatch_onc" +
      "e(&once, ^{\n    BaseRequire(FoundationSessionConfigureHost([[FoundationSessionHostConfigur" +
      "ation alloc] initWithModuleStorage:[FoundationBaseModuleStorage new] authenticationProvide" +
      "r:nil moduleAuthorizer:nil domainOwners:nil anonymousOnly:YES]));\n    FoundationConfigureN" +
      "ativeBootPreflight(^{ FoundationCandidateEnrollmentPreBootCheck(); });\n    BaseRequire(Fou" +
      "ndationNetworkConfigureHost([[FoundationNetworkHostConfiguration alloc] initWithTransportP" +
      "olicy:FoundationNetworkTransportHTTPSOnly sessionFenceProvider:[FoundationBaseSessionFence" +
      " new]]));\n    BaseBootSnapshot = [FoundationBootLedger beginHostBoot];\n  });\n  return Base" +
      "BootSnapshot;\n}\n+ (NSDictionary *)retry {\n  NSError *error = nil; NSDictionary *next = [Fo" +
      'undationBootLedger retryHostBoot:BaseBootSnapshot[@"bootId"] error:&error];\n  if (next) Ba' +
      "seBootSnapshot = next;\n  return BaseBootSnapshot;\n}\n+ (UIViewController *)recoveryControll" +
      "erWithRetry:(void (^)(void))retry { return [FoundationBootLedger recoveryControllerWithSna" +
      "pshot:BaseBootSnapshot retry:retry]; }\n@end\n",
  );
  let delegate = files.get(`ios/${name}/AppDelegate.swift`);
  delegate = delegate.replace(
    "  private(set) var delegate:",
    "  private var foundationBootSnapshot: [AnyHashable: Any]?\n  private(set) var delegate:",
  );
  delegate = delegate.replace(
    "    let delegate = ReactNativeDelegate()",
    "    foundationBootSnapshot = FoundationBaseHost.prepare()\n    let delegate = ReactNativeDelegate()",
  );
  delegate = delegate.replace(
    "    if let root = retainedRootViewController {",
    '    if (foundationBootSnapshot?["recoveryRequired"] as? Bool) != false {\n      window.root' +
      "ViewController = FoundationBaseHost.recoveryController(retry: { [weak self, weak window] i" +
      "n\n        guard let self, let window else { return }\n        self.foundationBootSnapshot =" +
      " FoundationBaseHost.retry()\n        _ = self.attachReactNative(to: window, sessionIdentifi" +
      "er: sessionIdentifier)\n      })\n      window.makeKeyAndVisible()\n      return true\n    }\n " +
      "   if let root = retainedRootViewController {",
  );
  files.set(`ios/${name}/AppDelegate.swift`, delegate);
  let project = files.get(`ios/${name}.xcodeproj/project.pbxproj`);
  project = project.replace(
    "children = (000000000000000000000007, 000000000000000000000008, 000000000000000000000020)",
    "children = (000000000000000000000007, 000000000000000000000008, 000000000000000000000020, 000000000000000000000030, 000000000000000000000031)",
  );
  project = project.replace(
    "files = (000000000000000000000009, 000000000000000000000021)",
    "files = (000000000000000000000009, 000000000000000000000021, 000000000000000000000032)",
  );
  project = project.replaceAll(
    "SWIFT_VERSION = 5.0;",
    `SWIFT_VERSION = 5.0; SWIFT_OBJC_BRIDGING_HEADER = "${name}/FoundationBaseHost.h";`,
  );
  project = project.replace(
    "}; rootObject =",
    "000000000000000000000030 = {isa = PBXFileReference; lastKnownFileType = sourcecode.cpp.obj" +
      'cpp; path = FoundationBaseHost.mm; sourceTree = "<group>";};\n000000000000000000000031 = {i' +
      "sa = PBXFileReference; lastKnownFileType = sourcecode.c.h; path = FoundationBaseHost.h; so" +
      'urceTree = "<group>";};\n000000000000000000000032 = {isa = PBXBuildFile; fileRef = 00000000' +
      "0000000000000030;};\n}; rootObject =",
  );
  files.set(`ios/${name}.xcodeproj/project.pbxproj`, project);
  files.set(
    `ios/${name}/Info.plist`,
    files
      .get(`ios/${name}/Info.plist`)
      .replace(
        "<key>LSRequiresIPhoneOS</key>",
        "<key>FoundationInternalHost</key><string>NO</string>\n<key>FoundationCandidateKeyProviderEnabled</key><false/>\n<key>LSRequiresIPhoneOS</key>",
      ),
  );
}

export function generateFoundation({
  options,
  name,
  identity,
  platforms,
  destination,
}) {
  if (
    options.package ||
    options["connectivity-har"] ||
    options["lifecycle-har"]
  )
    throw Error(
      "Connectivity profile options cannot be combined with --base foundation",
    );
  if (options["federation-package"] || options["core-package"])
    throw Error(
      "Foundation selects exact Core/Federation coordinates through --registry or --foundation-packages-dir; omit profile-specific package overrides",
    );
  const bundler = options.bundler ?? "metro";
  if (!["metro", "federation"].includes(bundler))
    throw Error("Supported bundlers: metro,federation");
  const federation = bundler === "federation";
  const harmony = platforms.includes("harmony");
  if (harmony && federation)
    throw Error(
      "Foundation Harmony uses its separate Metro/RNOH toolchain; Federation requires Android/iOS",
    );
  if (options["storage-har"])
    throw Error(
      "Harmony Foundation uses the Files HAR; no Storage HAR input exists",
    );
  if (
    !harmony &&
    [
      "rnoh-har",
      "boot-har",
      "session-har",
      "http-har",
      "security-har",
      "files-har",
    ].some((option) => options[option])
  )
    throw Error("Foundation HAR inputs require --platforms harmony");
  const mobile = platforms.some(
    (platform) => platform === "android" || platform === "ios",
  );
  const nativePolicy = readFoundationNativePolicy(options, identity, platforms);
  const releaseRuntime = readReleaseRuntimeMode(
    options,
    platforms,
    nativePolicy,
    bundler,
  );
  const devtools = readDevtoolsPolicy(
    options,
    identity,
    platforms,
    nativePolicy,
    bundler,
  );
  const environment = options["foundation-environment"] ?? "production";
  if (!["development", "staging", "production"].includes(environment))
    throw Error("Invalid --foundation-environment");
  let baseUrl = options["foundation-base-url"] ?? null;
  if (baseUrl !== null) {
    const url = new URL(baseUrl);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.endsWith("/")
    )
      throw Error(
        "--foundation-base-url requires a reviewed HTTPS URL ending in /",
      );
    baseUrl = url.href;
  }
  if (
    !mobile &&
    (options["foundation-base-url"] || options["foundation-environment"])
  )
    throw Error(
      "Foundation site V3 options require Android/iOS; Harmony keeps its independent V2 configuration",
    );
  const requiredPackages = {
    ...fixedPackages,
    ...(releaseRuntime
      ? { "@foundation/release-runtime": "0.1.0-next.16" }
      : {}),
    ...(devtools
      ? {
          "@foundation/native-debug": "0.1.0-next.17",
          "@foundation/native-permissions": "0.1.0-next.1",
        }
      : {}),
    ...(mobile
      ? {
          "@foundation/scoped-storage": "0.1.0-next.1",
          "@foundation/security": "0.1.0-next.6",
          "@foundation/native-image": "0.1.0-next.5",
          "@foundation/federation-build": "0.1.0-next.3",
        }
      : {}),
    ...(platforms.some(
      (platform) => platform === "android" || platform === "ios",
    )
      ? { "@foundation/native-deeplink": "0.1.0-next.10" }
      : {}),
  };
  const { dependencies, inputs } = packageDependencies(
    options,
    federation
      ? {
          ...requiredPackages,
          "@foundation/core": "0.1.0-next.0",
          "@foundation/federation-build": "0.1.0-next.3",
        }
      : requiredPackages,
  );
  const manifest = {
    name: name.toLowerCase(),
    version: "0.0.0",
    private: true,
    scripts: { start: "react-native start", typecheck: "tsc --noEmit" },
    dependencies: {
      ...dependencies,
      ...(mobile ? { "@tanstack/react-query": "5.90.21" } : {}),
      react: "19.2.3",
      "react-native": harmony ? "0.84.1" : "0.84.0",
    },
    devDependencies: {
      "@babel/core": "7.25.2",
      "@react-native/babel-preset": harmony ? "0.84.1" : "0.84.0",
      "@react-native/metro-config": harmony ? "0.84.1" : "0.84.0",
      "@react-native-community/cli": "20.1.0",
      "@react-native-community/cli-platform-android": "20.1.0",
      "@react-native-community/cli-platform-ios": "20.1.0",
      "@types/react": "19.2.0",
      typescript: "5.8.3",
    },
    engines: { node: ">=24 <25" },
  };
  if (mobile && !federation) {
    manifest.devDependencies["@foundation/federation-build"] =
      manifest.dependencies["@foundation/federation-build"];
    delete manifest.dependencies["@foundation/federation-build"];
  }
  if (federation) {
    const buildDependency =
      manifest.dependencies["@foundation/federation-build"];
    delete manifest.dependencies["@foundation/federation-build"];
    Object.assign(manifest.dependencies, {
      "@callstack/repack": "5.4.2",
      "@swc/helpers": "0.5.23",
      "@module-federation/enhanced": "2.9.1",
    });
    Object.assign(manifest.devDependencies, {
      "@foundation/federation-build": buildDependency,
      "@module-federation/rspack": "2.9.1",
      "@rspack/core": "2.2.6",
    });
    Object.assign(manifest.scripts, {
      start: "react-native start --config rspack.config.mjs",
      "bundle:android":
        "react-native bundle --platform android --dev false --config rspack.config.mjs --bundle-output dist/host/android/index.bundle --sourcemap-output dist/host/android/index.map --assets-dest dist/host/android/assets",
      "bundle:ios":
        "react-native bundle --platform ios --dev false --config rspack.config.mjs --bundle-output dist/host/ios/index.bundle --sourcemap-output dist/host/ios/index.map --assets-dest dist/host/ios/assets",
      "bundle:remote:android": "node federation/bundle-remote.mjs android",
      "bundle:remote:ios": "node federation/bundle-remote.mjs ios",
      "serve:modules":
        "python3 -m http.server 9100 --bind 127.0.0.1 --directory dist/federation",
    });
  }
  const files = new Map();
  for (const filename of [
    "tsconfig.json",
    "babel.config.cjs",
    "metro.config.cjs",
  ])
    files.set(
      filename,
      fs.readFileSync(
        new URL("./templates/" + filename, import.meta.url),
        "utf8",
      ),
    );
  files.set(
    "consumer.ts",
    "import { createNativeBoot, type NativeBootBinding } from '@foundation/boot';\nimport { vali" +
      "datePublicSessionV2, type NativeSessionV2 } from '@foundation/session/fenced-v2';\nexport a" +
      "sync function attachBase(bootBinding: NativeBootBinding, session: NativeSessionV2) {\n  con" +
      "st boot = createNativeBoot(bootBinding);\n  const state = await boot.attach();\n  if (state." +
      "recoveryRequired) throw Error('Native Boot requires recovery');\n  const capabilities = awa" +
      "it session.getCapabilities({ protocolVersion: 2 });\n  const flags = capabilities as Record" +
      "<string, unknown>;\n  if (!flags || flags.protocolVersion !== 2 || flags.atomicFence !== tr" +
      "ue || flags.secureTombstone !== true || flags.operationReceipts !== true)\n    return { boo" +
      "t: state, capabilities, session: null, sessionStatus: 'unsupported' };\n  const attached = " +
      "validatePublicSessionV2(await session.attach({ protocolVersion: 2, bootId: state.bootId, e" +
      "nvironment: 'production' }));\n  return { boot: await boot.markHostReady(), capabilities, s" +
      "ession: attached, sessionStatus: attached.phase };\n}\n",
  );
  files.set(
    "App.tsx",
    "import React, { useEffect, useState } from 'react';\nimport { NativeModules, ScrollView, Te" +
      "xt } from 'react-native';\nimport { attachBase } from './consumer';\nexport default function" +
      " App({ onReady, onUnavailable }: { onReady?: () => void; onUnavailable?: () => void } = {}" +
      ") {\n  const [status, setStatus] = useState('Reading real native Boot and Session…');\n  use" +
      "Effect(() => {\n    let active = true;\n    onUnavailable?.();\n    attachBase(NativeModules." +
      "FoundationBoot, NativeModules.FoundationSession)\n      .then(value => {\n        if (!activ" +
      "e) return;\n        setStatus(JSON.stringify(value, null, 2));\n        if (value.session &&" +
      " !value.session.cleanupPending && ['anonymous', 'authenticated'].includes(value.session.ph" +
      "ase) && !value.boot.recoveryRequired && !value.boot.hostPending)\n          onReady?.();\n  " +
      "      else onUnavailable?.();\n      })\n      .catch(error => { if (active) { onUnavailable" +
      "?.(); setStatus('Native capability unavailable: ' + String(error?.message ?? error)); } })" +
      ";\n    return () => { active = false; onUnavailable?.(); };\n  }, [onReady, onUnavailable]);" +
      '\n  return <ScrollView contentContainerStyle={{ padding: 24 }}><Text accessibilityRole="hea' +
      'der">Foundation Base</Text><Text selectable>{status}</Text></ScrollView>;\n}\n',
  );
  if (mobile) {
    const template = (name) =>
      fs.readFileSync(
        new URL("./templates/foundation/" + name, import.meta.url),
        "utf8",
      );
    files.set("consumer.ts", template("consumer-mobile.ts"));
    files.set(
      "resource-host-v3.ts",
      template("resource-host-v3.ts").replaceAll(
        "__APPLICATION_ID__",
        identity,
      ),
    );
    files.set(
      "foundation-site.ts",
      template("site.ts")
        .replace("__ENVIRONMENT_JSON__", JSON.stringify(environment))
        .replace("__BASE_URL_JSON__", JSON.stringify(baseUrl)),
    );
    files.set("App.tsx", template("App-mobile.tsx"));
  }
  files.set(
    "index.js",
    `import { AppRegistry } from 'react-native';\nimport App from './App';\nAppRegistry.registerComponent('${name}', () => App);\n`,
  );
  files.set(
    "app.json",
    JSON.stringify({ name, displayName: name }, null, 2) + "\n",
  );
  files.set(
    "consumer.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        base: "foundation",
        name,
        applicationId: identity,
        platforms,
        ...(federation ? { bundler } : {}),
        packageInputs: inputs,
        nativeRuntimeVerified: false,
        ...(mobile
          ? {
              resourceProtocol: "native-binary-constant",
              generatedNativeDefault: nativePolicy.enabled ? 3 : 2,
              authentication: "anonymous-only",
              site: { environment, baseUrl },
              v3: {
                publicSdk: true,
                requiresCompiledSigningPolicy: true,
                compiledPolicyInputs: nativePolicy.inputs,
                nativeCompositionVerified: false,
              },
            }
          : {}),
      },
      null,
      2,
    ) + "\n",
  );
  files.set(
    ".gitignore",
    "node_modules/\nandroid/.gradle/\nandroid/local.properties\nandroid/**/build/\nios/Pods/\nios/build/\n*.xcworkspace/xcuserdata/\n",
  );
  if (options.registry)
    files.set(
      ".npmrc",
      "@foundation:registry=" + new URL(options.registry).href + "\n",
    );
  if (platforms.includes("android")) {
    for (const entry of androidFiles(name, identity)) files.set(...entry);
    androidFoundation(files, name, identity);
  }
  if (platforms.includes("ios")) {
    for (const entry of iosFiles(name, identity)) files.set(...entry);
    iosFoundation(files, name);
  }
  if (platforms.includes("android"))
    files.set(
      "react-native.config.cjs",
      "module.exports = " +
        JSON.stringify(
          {
            dependencies: Object.fromEntries(
              nativeModules.map((module) => [
                `@foundation/native-${module}`,
                { platforms: { android: null } },
              ]),
            ),
          },
          null,
          2,
        ) +
        ";\n",
    );
  if (harmony)
    applyFoundationHarmony(files, { options, name, identity, manifest });
  files.set("package.json", JSON.stringify(manifest, null, 2) + "\n");
  files.set(
    "README.md",
    `# ${name}\n\nFoundation base for ${identity}${
      ": public Boot, Session and HTTP libraries, with exact package versions. Android/iOS also l" +
      "ink the public native DeepLink/Inbox library; its operations remain explicit and native-on" +
      "ly, with no automatic initialization, URL ingestion or JS provider. Harmony does not claim" +
      " this capability. Only native initialization, fixed HTTPS policy, conservative ModuleStora" +
      "ge IO and App entry are generated. Session store, cryptography, Candidate and Boot algorit" +
      "hms remain owned by installed libraries.\n\nRun npm install with Node 24; retain package-loc" +
      "k.json and use npm ci thereafter. Archive inputs are absolute .tgz dependencies, never wor" +
      "kspace source aliases or links. Registry credentials belong in your external npm configura" +
      "tion.\n\nAndroid: install JDK17 / Android SDK36, use shared ~/.gradle with Gradle9.0.0; run " +
      "gradle -p android assembleDebug. iOS: cd ios && pod install, then open "
    }${name}${
      ".xcworkspace. Release iOS embeds the normal Metro bundle. Device signing belongs to the ap" +
      "plication team.\n\nSession is configured before Boot native preflight and early beginHostBoo" +
      "t. NativeHTTP uses the real Session fence service and HTTPS-only policy. Native recovery p" +
      "auses RN startup. Candidate key enrollment defaults disabled; an explicit reviewed native " +
      "policy directory supplies the fixed compiled V3 inputs, never JS input.\n\nThe App reads act" +
      "ual Boot state and Session capabilities, performs one production-environment Session attac" +
      "h, and marks the host ready after successful attach. New data starts anonymous; existing s" +
      "tate is displayed unchanged. It does not create credentials, simulate authentication or re" +
      "set existing data. Unsupported platform capabilities are displayed as unsupported.\n\nThe ge" +
      "nerated ModuleStorage adapter takes the real OS lock and inspects real filesystem inventor" +
      "y. It intentionally rejects unknown/non-empty debug, staging, quarantine, journal or legac" +
      "y secure inventory rather than guessing ownership. The generated Debug RN bridge delegates" +
      " only the six native lifecycle operations to the SDK. This base has no scanner UI or scrip" +
      "t loader. An existing app with such data must provide its actual inventory adapter before " +
      "migration; no data is deleted.\n\nGenerated files are implementation scaffolding, not a buil" +
      "d, install or OS verification receipt. consumer.json leaves nativeRuntimeVerified false.\n"
    }`,
  );
  if (mobile)
    files.set(
      "README.md",
      files.get("README.md") +
        ("\nSession V3 JS uses the public @foundation/session/host-v3, @foundation/native-network/v3 " +
          "and @foundation/scoped-storage/v3 APIs. The installed binary's read-only resourceProtocol " +
          "must be exactly 2 or 3: 2 retains legacy attach; 3 never falls back to 2. Without an expli" +
          "cit reviewed native policy directory, the generated native default remains Candidate-disab" +
          "led / V2 and explicitly anonymous-only. Existing authenticated data requires its real auth" +
          "entication integration; no keys or account data are reset.\n\nSet --foundation-base-url to t" +
          "he actual reviewed HTTPS API ending in / and --foundation-environment to the intended envi" +
          "ronment, or edit foundation-site.ts. V3 with no real URL fails as unconfigured. Business a" +
          "uth requires matching compiled native trusted-provider mode and a real JS authProvider; no" +
          " backend is fabricated. The generated App creates no JS Debug controllers; if one is added" +
          ", supply the real settlement callback. The generated native composition binds all four pub" +
          "lic domain owners to one Session authority. Enabling V3 requires the explicit reviewed pol" +
          "icy directory; default binaries remain V2. See RESOURCE_HOST_V3.md.\n"),
    );
  if (mobile)
    files.set(
      "RESOURCE_HOST_V3.md",
      fs.readFileSync(
        new URL("./templates/foundation/RESOURCE_HOST_V3.md", import.meta.url),
        "utf8",
      ),
    );
  if (federation) {
    // The generic helper supplies only public build/native CLI glue. Restore
    // Foundation's explicit Android native ownership instead of auto-registering it twice.
    applyFederationFiles(files, { name, identity });
    if (platforms.includes("android"))
      files.set(
        "react-native.config.cjs",
        "module.exports = { commands: require('@callstack/repack/commands'), dependencies: " +
          JSON.stringify(
            Object.fromEntries(
              nativeModules.map((module) => [
                `@foundation/native-${module}`,
                { platforms: { android: null } },
              ]),
            ),
            null,
            2,
          ) +
          " };\n",
      );
    files.set(
      "federation/host.js",
      fs
        .readFileSync(
          new URL("./templates/foundation/federation-host.js", import.meta.url),
          "utf8",
        )
        .replaceAll("__APP_NAME__", name),
    );
    files.set(
      "federation/README.md",
      "# Foundation base with Federation\n\nThis is the same Boot/Session/HTTP thin shell with the " +
        "public @foundation/federation-build factory and exact Core dependency. Keep development de" +
        "pendencies in native build CI. The Foundation App remains mounted as the host child. Its a" +
        "ctual Boot/Session attach and markHostReady must succeed before the remote button is enabl" +
        "ed; unsupported, blocked, transitioning or cleanup-pending Session state grants no remote " +
        "load. The handler also checks live local readiness before importing the loader and immedia" +
        "tely before loadRemote. No remote prefetch is requested.\n\nRun npm install and retain the l" +
        "ock. Use npm start for Repack; npm run bundle:android and bundle:remote:android (or their " +
        "ios equivalents) generate host and remote; npm run serve:modules serves the local example." +
        " Android development needs adb reverse tcp:8081 tcp:8081 and tcp:9100 tcp:9100. Native And" +
        "roid registration stays explicit and unique; ScriptManager alone uses its normal autolinki" +
        "ng. iOS keeps normal CocoaPods discovery and its configured native Session fence service.\n" +
        "\nThe button validates the exposed remote identity and shared public Core constructors, the" +
        "n disposes the example scope. The HTTP loopback origin is a local development example; use" +
        " reviewed HTTPS origins for deployed modules. NativeHTTP's HTTPS policy remains unchanged " +
        "and does not authorize Repack scripts. This sample does not implement signed module admiss" +
        "ion, rollout, full OTA, rollback, auth or a fresh-runtime safety policy. Cancellation afte" +
        "r script evaluation starts cannot unexecute it. No generated file claims native build or O" +
        "S acceptance. Harmony remains Metro.\n",
    );
    files.set(
      "README.md",
      files
        .get("README.md")
        .replace(
          "Release iOS embeds the normal Metro bundle.",
          "Release iOS embeds the Repack host bundle through its standard native bundle phase.",
        ) +
        "\nFoundation + Federation is a combined base: npm start starts Repack, and the Foundation child App must finish native Boot/Session attach before Load local remote becomes available. See federation/README.md.\n",
    );
  }
  if (mobile)
    applyFoundationNativeV3(files, {
      name,
      identity,
      platforms,
      policy: nativePolicy,
      bundler,
    });
  applyDevtools(files, { name, identity, platforms, devtools });
  applyReleaseRuntime(files, {
    name,
    identity,
    platforms,
    enabled: releaseRuntime,
  });
  applyUrlPolyfill(files);
  fs.mkdirSync(destination);
  try {
    for (const [relative, content] of files) {
      const output = path.join(destination, relative);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, content, { flag: "wx" });
    }
  } catch (error) {
    fs.rmSync(destination, { recursive: true, force: true });
    throw error;
  }
  return {
    destination,
    name,
    applicationId: identity,
    platforms,
    base: "foundation",
    ...(federation ? { bundler } : {}),
    files: [...files.keys()].sort(),
    nativeRuntimeVerified: false,
  };
}
