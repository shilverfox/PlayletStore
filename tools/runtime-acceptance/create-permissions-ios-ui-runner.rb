require 'xcodeproj'
require 'fileutils'
require 'pathname'

# Only creates an empty temporary engineering directory. The caller owns cleanup.
destination = File.expand_path(ARGV.fetch(0))
abort 'runner directory must be absent or empty' if File.exist?(destination) && (!File.directory?(destination) || !Dir.empty?(destination))
FileUtils.mkdir_p(destination)
fixture = File.expand_path('permissions-ios-ui.swift', __dir__)
FileUtils.cp(fixture, File.join(destination, 'PermissionsUI.swift'))
File.write(File.join(destination, 'Dummy.m'), <<~SOURCE)
  #import <UIKit/UIKit.h>
  @interface DummyScene : UIResponder <UIWindowSceneDelegate>
  @property(nonatomic,strong) UIWindow *window;
  @end
  @implementation DummyScene
  - (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options { self.window=[[UIWindow alloc]initWithWindowScene:(UIWindowScene *)scene]; self.window.rootViewController=[UIViewController new]; [self.window makeKeyAndVisible]; }
  @end
  @interface DummyApp : UIResponder <UIApplicationDelegate>
  @end
  @implementation DummyApp
  - (UISceneConfiguration *)application:(UIApplication *)application configurationForConnectingSceneSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options { UISceneConfiguration *config=[[UISceneConfiguration alloc]initWithName:@"Test" sessionRole:session.role]; config.delegateClass=DummyScene.class;return config; }
  @end
  int main(int argc,char **argv){@autoreleasepool{return UIApplicationMain(argc,argv,nil,NSStringFromClass(DummyApp.class));}}
SOURCE
File.write(File.join(destination, 'Dummy.plist'), <<~PLIST)
  <?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string><key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string><key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1</string><key>UILaunchScreen</key><dict/>
  <key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/><key>UISceneConfigurations</key><dict><key>UIWindowSceneSessionRoleApplication</key><array><dict><key>UISceneConfigurationName</key><string>Test</string><key>UISceneDelegateClassName</key><string>DummyScene</string></dict></array></dict></dict>
  </dict></plist>
PLIST
project = Xcodeproj::Project.new(File.join(destination, 'PermissionsUI.xcodeproj'))
dummy = project.new_target(:application, 'PermissionsUIDummy', :ios, '15.1')
ui = project.new_target(:ui_test_bundle, 'PermissionsUI', :ios, '15.1')
dummy.source_build_phase.add_file_reference(project.main_group.new_file('Dummy.m'))
ui.source_build_phase.add_file_reference(project.main_group.new_file('PermissionsUI.swift'))
ui.add_dependency(dummy)
project.root_object.attributes['TargetAttributes'] = {ui.uuid => {'TestTargetID' => dummy.uuid}}
[[dummy, 'org.foundation.acceptance.PermissionsUIDummy'], [ui, 'org.foundation.acceptance.PermissionsUI']].each do |target, identifier|
  target.build_configurations.each do |config|
    config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = identifier
    config.build_settings['CODE_SIGN_IDENTITY'] = '-'
    config.build_settings['CODE_SIGNING_ALLOWED'] = 'YES'
    config.build_settings['SWIFT_VERSION'] = '5.0'
    config.build_settings['TARGETED_DEVICE_FAMILY'] = '1,2'
    config.build_settings['CLANG_ENABLE_OBJC_ARC'] = 'YES'
  end
end
dummy.build_configurations.each { |c| c.build_settings['INFOPLIST_FILE'] = 'Dummy.plist' }
ui.build_configurations.each do |c|
  c.build_settings['GENERATE_INFOPLIST_FILE'] = 'YES'
  c.build_settings['TEST_TARGET_NAME'] = 'PermissionsUIDummy'
  c.build_settings['FRAMEWORK_SEARCH_PATHS'] = ['$(inherited)', '$(PLATFORM_DIR)/Developer/Library/Frameworks']
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(dummy)
scheme.add_test_target(ui)
scheme.save_as(File.join(destination, 'PermissionsUI.xcodeproj'), 'PermissionsUI')
puts destination
