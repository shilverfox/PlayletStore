require 'json'
metadata = JSON.parse(File.read(File.join(__dir__, 'package.json')))
Pod::Spec.new do |s|
  s.name = 'FoundationNativeSession'
  s.version = metadata['version']
  s.summary = 'Foundation native Session ledger, Candidate enrollment and trusted native services'
  s.homepage = 'https://example.invalid/foundation-native-session'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'Foundation maintainers'
  s.source = { :git => s.homepage, :tag => s.version.to_s }
  s.platforms = { :ios => '15.1' }
  s.source_files = 'ios/**/*.{h,m,mm}'
  s.public_header_files = 'ios/FoundationSessionSource2Authentication.h', 'ios/FoundationSessionReleaseV3.h', 'ios/FoundationInstalledModulePolicyV3.h', 'ios/FoundationSessionDebugDomainV3.h', 'ios/FoundationSessionDebugTaskV3.h', 'ios/FoundationSessionResourceAuthorityV3.h', 'ios/FoundationSessionAuthentication.h', 'ios/FoundationSession.h', 'ios/FoundationSessionHostConfiguration.h', 'ios/FoundationSessionNativeServices.h', 'ios/FoundationCandidateEnrollmentGate.h', 'ios/FoundationDebugIdentityRegistry.h', 'ios/lite/FoundationSessionLiteTypes.h', 'ios/lite/FoundationSessionLiteOwner.h', 'ios/lite/FoundationSessionLiteHost.h', 'ios/lite/FoundationSessionLiteModule.h'
  s.private_header_files = 'ios/FoundationSessionSource2AuthenticationInternal.h', 'ios/FoundationSessionReleaseV3Internal.h', 'ios/FoundationSessionAnonymousPolicyV3.h', 'ios/FoundationSessionDebugCommandsV3.h', 'ios/FoundationSessionDebugFilesV3.h', 'ios/FoundationSessionDebugTaskV3Internal.h', 'ios/FoundationSessionDebugTransitionV3.h', 'ios/FoundationSessionEmbeddedDomainReducerV3.h', 'ios/FoundationSessionLifecycleServiceV3.h', 'ios/FoundationSessionResourceAuthorityV3Internal.h', 'ios/FoundationSessionStorageLeaseV3.h', 'ios/FoundationSessionBusinessReducerV3.h', 'ios/FoundationSessionAuthenticationInternal.h', 'ios/FoundationNetworkLegacyCompositeV3.h', 'ios/FoundationSessionAttachV3.h', 'ios/FoundationSessionCandidateCommitmentV3.h', 'ios/FoundationSessionCandidateEnrollmentGateV1.h', 'ios/FoundationSessionCandidateEnrollmentPublicationV1.h', 'ios/FoundationSessionCandidateKeyEnrollmentV1.h', 'ios/FoundationSessionCandidateKeyPossessionV1.h', 'ios/FoundationSessionCandidateKeyProviderV1.h', 'ios/FoundationSessionCandidateRetainedCommitV1.h', 'ios/FoundationSessionHostInternal.h', 'ios/FoundationSessionLifecyclePolicyV3.h', 'ios/FoundationSessionPayloadCodecV3.h', 'ios/FoundationSessionPersistenceV3.h', 'ios/FoundationSessionPreparedCommitV3.h'
  s.frameworks = 'Foundation', 'Security'
  s.dependency 'React-Core'
  s.dependency 'FoundationNativeBoot', '0.1.0-next.4'
  s.dependency 'FoundationNativeStorage', '0.1.0-next.3'
  s.dependency 'FoundationNativeFiles', '0.1.0-next.3'
  s.dependency 'FoundationNativeHttp', '0.1.0-next.5'
  s.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
end
