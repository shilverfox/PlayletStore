require "json"
metadata = JSON.parse(File.read(File.join(__dir__, "package.json")))
Pod::Spec.new do |s|
  s.name = 'FoundationNativeStorage'
  s.version = metadata["version"]
  s.summary = 'Foundation native encrypted metadata commit primitives'
  s.homepage = 'https://example.invalid/foundation-native-storage'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'Foundation maintainers'
  s.source = { :git => s.homepage, :tag => s.version.to_s }
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.0'
  s.source_files = 'ios/**/*.{h,m,mm,swift}'
  s.public_header_files = 'ios/*.h'
  s.frameworks = 'Foundation', 'CryptoKit', 'Security'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
end
