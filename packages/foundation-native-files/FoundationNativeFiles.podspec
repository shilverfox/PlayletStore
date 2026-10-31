require "json"
metadata = JSON.parse(File.read(File.join(__dir__, "package.json")))
Pod::Spec.new do |s|
  s.name = 'FoundationNativeFiles'
  s.version = metadata["version"]
  s.summary = 'Foundation native small files, installer metadata and module locks'
  s.homepage = 'https://example.invalid/foundation-native-files'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'Foundation maintainers'
  s.source = { :git => s.homepage, :tag => s.version.to_s }
  s.platforms = { :ios => '15.1' }
  s.source_files = 'ios/**/*.{h,m}'
  s.public_header_files = 'ios/FoundationReleaseModuleFilesGuardV3.h', 'ios/FoundationFiles.h', 'ios/FoundationFilesHostConfiguration.h', 'ios/FoundationDebugModuleFilesGuardV3.h', 'ios/FoundationDebugModuleStoreV3.h', 'ios/FoundationModuleLockLeaseV3.h'
  s.private_header_files = 'ios/*Internal.h'
  s.frameworks = 'Foundation'
  s.dependency 'React-Core'
  s.dependency 'FoundationNativeStorage', '0.1.0-next.1'
end
