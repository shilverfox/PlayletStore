require 'json'
metadata = JSON.parse(File.read(File.join(__dir__, 'package.json')))
Pod::Spec.new do |s|
  s.name = 'FoundationNativeDeepLink'
  s.version = metadata['version']
  s.summary = 'Foundation native DeepLink Inbox owner candidate (Android/iOS)'
  s.homepage = 'https://example.invalid/foundation-native-deeplink'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'Foundation maintainers'
  s.source = { :git => s.homepage, :tag => s.version.to_s }
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.0'
  s.source_files = 'ios/**/*.{h,mm,swift}'
  s.public_header_files = 'ios/FoundationNativeDeepLink.h'
  s.private_header_files = [
    'ios/FoundationDeepLinkInboxBootstrapCodecV1.h',
    'ios/FoundationDeepLinkInboxBootstrapFilesV1.h',
    'ios/FoundationDeepLinkInboxBootstrapKeysV1.h',
    'ios/FoundationDeepLinkInboxBootstrapV1.h',
    'ios/FoundationDeepLinkInboxCodecV1.h',
    'ios/FoundationDeepLinkInboxCryptoV1.h',
    'ios/FoundationDeepLinkInboxFilesV1.h',
    'ios/FoundationDeepLinkInboxHeadBootstrapV1.h',
    'ios/FoundationDeepLinkInboxHeadV1.h',
    'ios/FoundationDeepLinkInboxJournalV1.h',
    'ios/FoundationDeepLinkInboxKeyProviderV1.h',
    'ios/FoundationDeepLinkInboxKeychainV1.h',
    'ios/FoundationDeepLinkInboxNamespaceV1.h',
    'ios/FoundationDeepLinkInboxPreparedCodecV1.h',
    'ios/FoundationDeepLinkInboxPreparedCryptoV1.h',
    'ios/FoundationDeepLinkInboxProcessOwnerV1.h',
    'ios/FoundationDeepLinkInboxStoreCodecV2.h',
    'ios/FoundationDeepLinkInboxStoreCryptoV2.h',
    'ios/FoundationDeepLinkInboxStoreJournalV2.h',
    'ios/FoundationDeepLinkInboxStorePreparedCodecV2.h',
    'ios/FoundationDeepLinkInboxStorePreparedCryptoV2.h',
    'ios/FoundationDeepLinkIngressReducerV1.h',
    'ios/FoundationSessionDeepLinkCommitV1.h',
    'ios/FoundationSessionDeepLinkFloorV1.h',
  ]
  s.frameworks = 'Foundation', 'CryptoKit', 'Security', 'LocalAuthentication'
  s.dependency 'FoundationNativeStorage', '0.1.0-next.2'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    # Pods imports Foundation through its prefix before per-file feature macros.
    'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) __STDC_WANT_LIB_EXT1__=1',
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20',
    'GCC_ENABLE_CPP_EXCEPTIONS' => 'YES',
    'GCC_ENABLE_OBJC_EXCEPTIONS' => 'YES',
    'OTHER_CPLUSPLUSFLAGS' => '$(inherited) -fobjc-arc-exceptions'
  }
end
