require 'json'
metadata = JSON.parse(File.read(File.join(__dir__, 'package.json')))
Pod::Spec.new do |s|
  s.name = 'FoundationNativeObservability'
  s.version = metadata['version']
  s.summary = 'Opt-in bounded native crash and hang diagnostics with original-build association'
  s.homepage = 'https://foundation.invalid/native-observability'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'Foundation'
  s.source = { :path => '.' }
  s.platform = :ios, '15.1'
  s.requires_arc = true
  s.default_subspecs = 'Bridge'
  s.subspec 'Core' do |v|
    v.source_files = 'ios/FDDiagnosticsModel.{h,mm}', 'ios/FDDiagnosticsHostInternal.h', 'ios/FoundationDiagnosticsHost.{h,mm}', 'ios/FoundationCrashAnrHook.{h,mm}'
    v.public_header_files = 'ios/FoundationDiagnosticsHost.h', 'ios/FoundationCrashAnrHook.h'
    v.private_header_files = 'ios/FDDiagnosticsModel.h', 'ios/FDDiagnosticsHostInternal.h'
    v.weak_frameworks = 'MetricKit'
    v.frameworks = 'Foundation'
    v.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
  end
  s.subspec 'Bridge' do |v|
    v.dependency 'FoundationNativeObservability/Core'
    v.dependency 'React-Core'
    v.source_files = 'ios/FoundationNativeDiagnostics.mm'
  end
  s.subspec 'PLCrashReporter' do |v|
    v.dependency 'FoundationNativeObservability/Core'
    v.dependency 'PLCrashReporter', '= 1.12.0'
    v.source_files = 'ios/FoundationDiagnosticsPLCrashAdapter.{h,mm}'
    v.public_header_files = 'ios/FoundationDiagnosticsPLCrashAdapter.h'
    v.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20' }
  end
end
