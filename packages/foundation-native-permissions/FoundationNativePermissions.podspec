require "json"
metadata = JSON.parse(File.read(File.join(__dir__, "package.json")))
Pod::Spec.new do |s|
  s.name = 'FoundationNativePermissions'
  s.version = metadata["version"]
  s.summary = 'Foundation complete camera permissions broker and bridge'
  s.homepage = 'https://example.invalid/foundation-native-permissions'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'Foundation maintainers'
  s.source = { :git => s.homepage, :tag => s.version.to_s }
  s.platforms = { :ios => '15.1' }
  s.dependency 'React-Core'
  s.default_subspec = 'Production'
  s.subspec 'Production' do |v|
    v.source_files = 'ios/FoundationPermissions.h', 'ios/production/*.mm'
    v.public_header_files = 'ios/FoundationPermissions.h'
    v.frameworks = 'Foundation'
    v.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20', 'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) FOUNDATION_PERMISSIONS_PRODUCTION_VARIANT=1' }
  end
  # Explicit opt-in for a single host with multiple variant configurations.
  # No macro is supplied here: missing helper configuration fails compilation.
  s.subspec 'HostVariants' do |v|
    v.source_files = 'ios/FoundationPermissions.h', 'ios/camera/*.mm', 'ios/production/*.mm'
    v.public_header_files = 'ios/FoundationPermissions.h'
    v.frameworks = 'Foundation'
    v.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
  end
  s.subspec 'Camera' do |v|
    v.source_files = 'ios/FoundationPermissions.h', 'ios/camera/*.mm'
    v.public_header_files = 'ios/FoundationPermissions.h'
    v.frameworks = 'Foundation', 'UIKit', 'AVFoundation'
    v.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20', 'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) FOUNDATION_PERMISSIONS_CAMERA_VARIANT=1' }
  end
end
