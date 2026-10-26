require "json"
metadata = JSON.parse(File.read(File.join(__dir__, "package.json")))
Pod::Spec.new do |s|
  s.name = "FoundationConnectivity"
  s.version = metadata["version"]
  s.summary = "Foundation network connectivity snapshot and lifecycle events"
  s.homepage = "https://example.invalid/foundation-connectivity"
  s.license = { :type => "UNLICENSED" }
  s.author = "Foundation maintainers"
  # Consumers install the npm package and autolink this local podspec.
  s.source = { :git => s.homepage, :tag => s.version.to_s }
  s.platforms = { :ios => "15.1" }
  s.source_files = "ios/**/*.{h,mm}"
  s.frameworks = "Network"
  s.dependency "React-Core"
end
