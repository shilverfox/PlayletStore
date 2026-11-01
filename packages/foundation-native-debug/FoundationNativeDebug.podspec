require 'json'
metadata = JSON.parse(File.read(File.join(__dir__, 'package.json')))
Pod::Spec.new do |s|
  s.name = 'FoundationNativeDebug'
  s.version = metadata['version']
  s.summary = 'Explicit internal scanner and controlled native Debug adapter'
  s.homepage = 'https://example.invalid/foundation-native-debug'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'Foundation maintainers'
  s.source = { :git => s.homepage, :tag => s.version.to_s }
  s.platforms = { :ios => '15.1' }
  s.default_subspec = 'Bridge'
  s.subspec 'Scanner' do |v|
    v.source_files = 'ios/Scanner/*.{h,mm}'
    v.public_header_files = 'ios/Scanner/*.h'
    v.frameworks = 'Foundation', 'UIKit', 'AVFoundation'
    v.dependency 'FoundationNativePermissions/HostVariants', '= 0.1.0-next.1'
    v.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
  end
  s.subspec 'Bridge' do |v|
    v.source_files = 'ios/Bridge/*.{h,mm}'
    v.public_header_files = 'ios/Bridge/FoundationDebugHost.h', 'ios/Bridge/FoundationDebugModule.h'
    v.private_header_files = 'ios/Bridge/FoundationDebugHostInternal.h'
    v.dependency 'FoundationNativeDebug/Scanner'
    v.dependency 'FoundationNativeSession', '= 0.1.0-next.10'
    v.dependency 'FoundationNativeFiles', '= 0.1.0-next.3'
    v.dependency 'FoundationNativeStorage', '= 0.1.0-next.3'
    v.dependency 'FoundationNativeBoot', '= 0.1.0-next.4'
    v.dependency 'React-Core'
    v.dependency 'ReactCodegen'
    v.dependency 'callstack-repack', '= 5.4.2'
    v.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
  end
end
