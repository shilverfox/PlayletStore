export function androidFiles(name, id) {
  return new Map([
    [
      "android/settings.gradle",
      `pluginManagement { includeBuild('../node_modules/@react-native/gradle-plugin') }
plugins { id('com.facebook.react.settings') }
extensions.configure(com.facebook.react.ReactSettingsExtension) { ex -> ex.autolinkLibrariesFromCommand() }
rootProject.name = '${name}'
include ':app'
includeBuild('../node_modules/@react-native/gradle-plugin')
`,
    ],
    [
      "android/build.gradle",
      `buildscript {
  ext { buildToolsVersion = '36.0.0'; minSdkVersion = 24; compileSdkVersion = 36; targetSdkVersion = 36; ndkVersion = '27.1.12297006'; kotlinVersion = '2.1.20' }
  repositories { google(); mavenCentral() }
  dependencies { classpath('com.android.tools.build:gradle'); classpath('com.facebook.react:react-native-gradle-plugin'); classpath('org.jetbrains.kotlin:kotlin-gradle-plugin') }
}
apply plugin: 'com.facebook.react.rootproject'
`,
    ],
    [
      "android/gradle.properties",
      `org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m
org.gradle.caching=true
android.useAndroidX=true
reactNativeArchitectures=arm64-v8a,x86_64
newArchEnabled=true
hermesEnabled=true
`,
    ],
    [
      "android/app/build.gradle",
      `apply plugin: 'com.android.application'
apply plugin: 'org.jetbrains.kotlin.android'
apply plugin: 'com.facebook.react'
react { autolinkLibrariesWithApp() }
android {
  namespace '${id}'
  compileSdk rootProject.ext.compileSdkVersion
  buildToolsVersion rootProject.ext.buildToolsVersion
  ndkVersion rootProject.ext.ndkVersion
  defaultConfig { applicationId '${id}'; minSdkVersion rootProject.ext.minSdkVersion; targetSdkVersion rootProject.ext.targetSdkVersion; versionCode 1; versionName '0.0.0' }
}
dependencies { implementation('com.facebook.react:react-android'); implementation('com.facebook.react:hermes-android') }
`,
    ],
    [
      "android/app/src/main/AndroidManifest.xml",
      `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET" />
  <application android:name=".MainApplication" android:label="${name}" android:theme="@style/AppTheme" android:allowBackup="false" android:supportsRtl="true">
    <activity android:name=".MainActivity" android:exported="true" android:launchMode="singleTask" android:windowSoftInputMode="adjustResize" android:configChanges="keyboard|keyboardHidden|orientation|screenLayout|screenSize|smallestScreenSize|uiMode">
      <intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
    </activity>
  </application>
</manifest>
`,
    ],
    [
      "android/app/src/debug/AndroidManifest.xml",
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application android:usesCleartextTraffic="true" /></manifest>\n',
    ],
    [
      "android/app/src/main/res/values/styles.xml",
      '<resources><style name="AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar"><item name="android:windowLightStatusBar">true</item></style></resources>\n',
    ],
    [
      `android/app/src/main/java/${id.replaceAll(".", "/")}/MainApplication.kt`,
      `package ${id}
import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
class MainApplication : Application(), ReactApplication {
  override val reactHost: ReactHost by lazy { getDefaultReactHost(applicationContext, PackageList(this).packages, useDevSupport = BuildConfig.DEBUG) }
  override fun onCreate() { super.onCreate(); loadReactNative(this) }
}
`,
    ],
    [
      `android/app/src/main/java/${id.replaceAll(".", "/")}/MainActivity.kt`,
      `package ${id}
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
class MainActivity : ReactActivity() {
  override fun getMainComponentName(): String = "${name}"
  override fun createReactActivityDelegate(): ReactActivityDelegate = DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
`,
    ],
  ]);
}
export function iosFiles(name, id) {
  return new Map([
    [
      "ios/Podfile",
      `require Pod::Executable.execute_command('node', ['-p', 'require.resolve("react-native/scripts/react_native_pods.rb", {paths: [process.argv[1]]})', __dir__]).strip
platform :ios, min_ios_version_supported
prepare_react_native_project!
target '${name}' do
  config = use_native_modules!
  use_react_native!(:path => config[:reactNativePath], :app_path => "#{Pod::Config.instance.installation_root}/..")
  post_install do |installer|
    react_native_post_install(installer, config[:reactNativePath], :mac_catalyst_enabled => false)
  end
end
`,
    ],
    [
      `ios/${name}/AppDelegate.swift`,
      `import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  private(set) var delegate: ReactNativeDelegate?
  private(set) var factory: RCTReactNativeFactory?
  private var initialLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?
  private var ownerSessionIdentifier: String?
  private var retiredSessionIdentifiers: Set<String> = []
  private weak var attachedWindow: UIWindow?
  private var retainedRootViewController: UIViewController?
  private var hasStartedReactNative = false

  func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    guard factory == nil else { return true }
    let delegate = ReactNativeDelegate()
    delegate.dependencyProvider = RCTAppDependencyProvider()
    self.delegate = delegate
    self.factory = RCTReactNativeFactory(delegate: delegate)
    initialLaunchOptions = launchOptions
    return true
  }

  func attachReactNative(to window: UIWindow, sessionIdentifier: String) -> Bool {
    guard !retiredSessionIdentifiers.contains(sessionIdentifier),
      ownerSessionIdentifier == nil || ownerSessionIdentifier == sessionIdentifier,
      attachedWindow == nil || attachedWindow === window,
      let factory else { return false }
    if let root = retainedRootViewController {
      window.rootViewController = root
    } else {
      guard !hasStartedReactNative else { return false }
      hasStartedReactNative = true
      factory.startReactNative(withModuleName: "${name}", in: window, launchOptions: initialLaunchOptions)
      guard let root = window.rootViewController else { return false }
      retainedRootViewController = root
      initialLaunchOptions = nil
    }
    ownerSessionIdentifier = sessionIdentifier
    attachedWindow = window
    window.makeKeyAndVisible()
    return true
  }

  @discardableResult
  func detachReactNative(from window: UIWindow, sessionIdentifier: String) -> Bool {
    guard ownerSessionIdentifier == sessionIdentifier, attachedWindow === window else { return false }
    window.isHidden = true
    window.rootViewController = nil
    attachedWindow = nil
    if retiredSessionIdentifiers.contains(sessionIdentifier) { ownerSessionIdentifier = nil }
    return true
  }

  func application(_ application: UIApplication, didDiscardSceneSessions sceneSessions: Set<UISceneSession>) {
    for session in sceneSessions {
      retiredSessionIdentifiers.insert(session.persistentIdentifier)
      if ownerSessionIdentifier == session.persistentIdentifier && attachedWindow == nil {
        ownerSessionIdentifier = nil
      }
    }
  }
}
class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? { bundleURL() }
  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
`,
    ],
    [
      `ios/${name}/SceneDelegate.swift`,
      `import UIKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene,
      windowScene.session.persistentIdentifier == session.persistentIdentifier,
      let app = UIApplication.shared.delegate as? AppDelegate else { return }
    if let window {
      guard window.windowScene === windowScene else { return }
      _ = app.attachReactNative(to: window, sessionIdentifier: session.persistentIdentifier)
      return
    }
    let window = UIWindow(windowScene: windowScene)
    guard app.attachReactNative(to: window, sessionIdentifier: session.persistentIdentifier) else { return }
    self.window = window
  }

  func sceneDidDisconnect(_ scene: UIScene) {
    guard let window, window.windowScene === scene,
      let app = UIApplication.shared.delegate as? AppDelegate else { return }
    _ = app.detachReactNative(from: window, sessionIdentifier: scene.session.persistentIdentifier)
    self.window = nil
  }
}
`,
    ],
    [
      `ios/${name}/Info.plist`,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleDisplayName</key><string>${name}</string>
<key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
<key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>
<key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>
<key>LSRequiresIPhoneOS</key><true/>
<key>UILaunchScreen</key><dict/>
<key>UIApplicationSceneManifest</key><dict>
<key>UIApplicationSupportsMultipleScenes</key><false/>
<key>UISceneConfigurations</key><dict>
<key>UIWindowSceneSessionRoleApplication</key><array><dict>
<key>UISceneConfigurationName</key><string>FoundationMainScene</string>
<key>UISceneDelegateClassName</key><string>$(PRODUCT_MODULE_NAME).SceneDelegate</string>
</dict></array></dict></dict>
<key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string></array>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
`,
    ],
    ["ios/.xcode.env", "export NODE_BINARY=$(command -v node)\n"],
    [`ios/${name}.xcodeproj/project.pbxproj`, pbx(name, id)],
    [
      `ios/${name}.xcodeproj/xcshareddata/xcschemes/${name}.xcscheme`,
      `<?xml version="1.0" encoding="UTF-8"?><Scheme LastUpgradeVersion="1600" version="1.3"><BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="000000000000000000000005" BuildableName="${name}.app" BlueprintName="${name}" ReferencedContainer="container:${name}.xcodeproj"/></BuildActionEntry></BuildActionEntries></BuildAction><LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.LLDB" launchStyle="0" useCustomWorkingDirectory="NO" ignoresPersistentStateOnLaunch="NO" debugDocumentVersioning="YES" debugServiceExtension="internal" allowLocationSimulation="YES"><BuildableProductRunnable runnableDebuggingMode="0"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="000000000000000000000005" BuildableName="${name}.app" BlueprintName="${name}" ReferencedContainer="container:${name}.xcodeproj"/></BuildableProductRunnable></LaunchAction><ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES" useCustomWorkingDirectory="NO" debugDocumentVersioning="YES"/><AnalyzeAction buildConfiguration="Debug"/><ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/></Scheme>\n`,
    ],
  ]);
}
function pbx(name, id) {
  const key = (n) => String(n).padStart(24, "0");
  const projectSettings =
    'CLANG_ENABLE_MODULES = YES; CLANG_ENABLE_OBJC_ARC = YES; CLANG_CXX_LANGUAGE_STANDARD = "c++20"; IPHONEOS_DEPLOYMENT_TARGET = 15.1; SDKROOT = iphoneos;';
  const targetSettings = `PRODUCT_BUNDLE_IDENTIFIER = ${id}; PRODUCT_NAME = "$(TARGET_NAME)"; INFOPLIST_FILE = ${name}/Info.plist; SWIFT_VERSION = 5.0; TARGETED_DEVICE_FAMILY = "1,2"; CURRENT_PROJECT_VERSION = 1; MARKETING_VERSION = 0.0.0; CODE_SIGN_STYLE = Automatic; LD_RUNPATH_SEARCH_PATHS = ("$(inherited)", "@executable_path/Frameworks"); OTHER_LDFLAGS = ("$(inherited)", "-ObjC");`;
  return `// !$*UTF8*$!
{archiveVersion = 1; classes = {}; objectVersion = 56; objects = {
${key(1)} = {isa = PBXProject; attributes = {LastUpgradeCheck = 1600;}; buildConfigurationList = ${key(10)}; compatibilityVersion = "Xcode 14.0"; developmentRegion = en; knownRegions = (en, Base); mainGroup = ${key(2)}; productRefGroup = ${key(3)}; projectDirPath = ""; projectRoot = ""; targets = (${key(5)});};
${key(2)} = {isa = PBXGroup; children = (${key(4)}, ${key(3)}); sourceTree = "<group>";};
${key(3)} = {isa = PBXGroup; name = Products; children = (${key(6)}); sourceTree = "<group>";};
${key(4)} = {isa = PBXGroup; path = ${name}; children = (${key(7)}, ${key(8)}, ${key(20)}); sourceTree = "<group>";};
${key(5)} = {isa = PBXNativeTarget; buildConfigurationList = ${key(11)}; buildPhases = (${key(12)}, ${key(13)}, ${key(14)}, ${key(15)}); buildRules = (); dependencies = (); name = ${name}; productName = ${name}; productReference = ${key(6)}; productType = "com.apple.product-type.application";};
${key(6)} = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = ${name}.app; sourceTree = BUILT_PRODUCTS_DIR;};
${key(7)} = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = AppDelegate.swift; sourceTree = "<group>";};
${key(8)} = {isa = PBXFileReference; lastKnownFileType = text.plist.xml; path = Info.plist; sourceTree = "<group>";};
${key(9)} = {isa = PBXBuildFile; fileRef = ${key(7)};};
${key(10)} = {isa = XCConfigurationList; buildConfigurations = (${key(16)}, ${key(17)}); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release;};
${key(11)} = {isa = XCConfigurationList; buildConfigurations = (${key(18)}, ${key(19)}); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release;};
${key(12)} = {isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = (${key(9)}, ${key(21)}); runOnlyForDeploymentPostprocessing = 0;};
${key(13)} = {isa = PBXFrameworksBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0;};
${key(14)} = {isa = PBXResourcesBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0;};
${key(15)} = {isa = PBXShellScriptBuildPhase; buildActionMask = 2147483647; files = (); inputPaths = (); name = "Bundle React Native code and images"; outputPaths = (); runOnlyForDeploymentPostprocessing = 0; shellPath = /bin/sh; shellScript = "set -e\\nWITH_ENVIRONMENT=\\\"$REACT_NATIVE_PATH/scripts/xcode/with-environment.sh\\\"\\nREACT_NATIVE_XCODE=\\\"$REACT_NATIVE_PATH/scripts/react-native-xcode.sh\\\"\\n/bin/sh -c \\\"$WITH_ENVIRONMENT $REACT_NATIVE_XCODE\\\"\\n";};
${key(16)} = {isa = XCBuildConfiguration; name = Debug; buildSettings = {${projectSettings} DEBUG_INFORMATION_FORMAT = dwarf; SWIFT_OPTIMIZATION_LEVEL = "-Onone"; GCC_PREPROCESSOR_DEFINITIONS = ("$(inherited)", "DEBUG=1");};};
${key(17)} = {isa = XCBuildConfiguration; name = Release; buildSettings = {${projectSettings} DEBUG_INFORMATION_FORMAT = "dwarf-with-dsym"; SWIFT_COMPILATION_MODE = wholemodule;};};
${key(18)} = {isa = XCBuildConfiguration; name = Debug; buildSettings = {${targetSettings} SWIFT_ACTIVE_COMPILATION_CONDITIONS = "$(inherited) DEBUG";};};
${key(19)} = {isa = XCBuildConfiguration; name = Release; buildSettings = {${targetSettings}};};
${key(20)} = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = SceneDelegate.swift; sourceTree = "<group>";};
${key(21)} = {isa = PBXBuildFile; fileRef = ${key(20)};};
}; rootObject = ${key(1)};}
`;
}
