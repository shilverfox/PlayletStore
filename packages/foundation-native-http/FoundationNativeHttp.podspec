require "json"
metadata = JSON.parse(File.read(File.join(__dir__, "package.json")))
Pod::Spec.new do |s|
  s.name = 'FoundationNativeHttp'
  s.version = metadata["version"]
  s.summary = 'Foundation controlled HTTP transfers with native Session fence provider'
  s.homepage = 'https://example.invalid/foundation-native-http'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'Foundation maintainers'
  s.source = { :git => s.homepage, :tag => s.version.to_s }
  s.platforms = { :ios => '15.1' }
  s.source_files = 'ios/**/*.{h,m,mm}'
  s.public_header_files = 'ios/FoundationNetworkReleaseProviderV3.h', 'ios/FoundationNetwork.h', 'ios/FoundationNetworkHostConfiguration.h', 'ios/FoundationNetworkSessionProviderV3.h', 'ios/FoundationNetworkLifecycleOwnerV3.h', 'ios/FoundationNetworkFenceGuard.h', 'ios/FoundationNetworkOwnerSnapshot.h'
  s.private_header_files = 'ios/FoundationNetworkLifecycleOwnerV3Internal.h'
  s.frameworks = 'Foundation', 'Security', 'UIKit', 'UniformTypeIdentifiers'
  s.dependency 'React-Core'
  s.dependency 'FoundationNativeStorage', '0.1.0-next.3'
  s.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
end
