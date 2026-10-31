require "json"
metadata = JSON.parse(File.read(File.join(__dir__, "package.json")))
Pod::Spec.new do |s|
  s.name = 'FoundationNativeAppInfo'
  s.version = metadata["version"]
  s.summary = 'Foundation app metadata and durable installation identity'
  s.homepage = 'https://example.invalid/foundation-native-app-info'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'Foundation maintainers'
  s.source = { :git => s.homepage, :tag => s.version.to_s }
  s.platforms = { :ios => '15.1' }
  s.source_files = 'ios/**/*.{h,mm}'
  s.public_header_files = 'ios/*.h'
  s.frameworks = 'UIKit', 'Foundation'
  s.dependency 'React-Core'
  s.dependency 'FoundationNativeStorage', metadata.fetch('dependencies').fetch('@foundation/native-storage')
  s.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
end
