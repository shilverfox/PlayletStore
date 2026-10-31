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
  s.public_header_files = 'ios/FoundationNativeStorage.h', 'ios/FoundationRecoverableMetadataCommit.h', 'ios/FoundationSessionCrypto.h', 'ios/ResourceSessionAuthorityV3.h', 'ios/FoundationResourceJsonV3.h', 'ios/FoundationStorageLifecycleOwnerV3.h', 'ios/FoundationStorageLegacyBarrierV3.h'
  s.private_header_files = 'ios/FoundationStorageLegacyManifestV3.h', 'ios/FoundationStorageProtectedSlotV3.h', 'ios/FoundationStorageDomainHeadV3.h', 'ios/FoundationStorageScopeV3.h'
  s.frameworks = 'Foundation', 'CryptoKit', 'Security'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
end
