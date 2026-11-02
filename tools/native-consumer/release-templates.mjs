import fs from "node:fs";

export function readReleaseRuntimeMode(options, platforms, policy, bundler) {
  const value = options["release-runtime"];
  if (value !== undefined && value !== "true" && value !== "false")
    throw Error("--release-runtime must be true or false");
  if (value !== "true") return false;
  if (
    platforms.includes("harmony") ||
    bundler !== "federation" ||
    !policy.enabled
  )
    throw Error(
      "--release-runtime requires Android/iOS Foundation, Federation and a reviewed V3 native policy",
    );
  const host = JSON.parse(policy.resources.get("native-host-manifest.json"));
  const modules = JSON.parse(policy.resources.get("host-modules.json"));
  if (
    !host.hostModules.includes("host-release") ||
    !host.controlServices.release ||
    Object.keys(host.artifactPublicKeys).length === 0 ||
    !Object.values(modules.modules).some((value) =>
      value.usages?.includes("release"),
    )
  )
    throw Error(
      "--release-runtime requires compiled host-release, Release service, artifact keys and release module declarations",
    );
  return true;
}
function replace(source, anchor, replacement) {
  if (!source.includes(anchor))
    throw Error("Missing Release native composition insertion point");
  return source.replace(anchor, replacement);
}
export function applyReleaseRuntime(
  files,
  { name, identity, platforms, enabled },
) {
  if (!enabled) return;
  if (platforms.includes("android")) {
    const folder = `android/app/src/main/java/${identity.replaceAll(".", "/")}`;
    const file = `${folder}/FoundationResourceHost.kt`;
    files.set(
      file,
      replace(
        files.get(file),
        "            listOf(",
        "            FoundationSessionReleaseHostV3.configure(this.context, authority, network, pol" +
          "icy) { caller, bytes, source ->\n              @OptIn(com.facebook.react.common.annotations" +
          ".FrameworkAPI::class)\n              fun evaluate(): Boolean {\n                check((calle" +
          'r.javaScriptContextHolder?.get() ?: 0L) != 0L) { "E_RELEASE_CALLER_REALM" }\n              ' +
          "  com.callstack.repack.NativeScriptLoader(caller).evaluate(bytes, source)\n                " +
          "return true\n              }\n              evaluate()\n            }\n            listOf(",
      ),
    );
    const main = `${folder}/MainApplication.kt`;
    files.set(
      main,
      replace(
        files.get(main),
        "    FoundationBootHost.configure(bootConfiguration)",
        "    FoundationBootLedger.configureReleaseFailureJournal(true)\n    FoundationBootHost.configure(bootConfiguration)",
      ),
    );
  }
  if (platforms.includes("ios")) {
    const file = `ios/${name}/FoundationResourceHost.inc`;
    let source =
      "#import <FoundationNativeSession/FoundationSessionReleaseV3.h>\n#import <ReactCodegen/RNScriptManagerSpec/RNScriptManagerSpec.h>\n" +
      files.get(file);
    source = replace(
      source,
      "                  return @[",
      "                  FoundationSessionConfigureReleaseV3(authority, network, policy, ^id(id c" +
        "aller, NSData *bytes, NSString *url) {\n                    RCTModuleRegistry *registry = [" +
        "(id<RCTBridgeModule>)caller moduleRegistry];\n                    BaseRequire([registry mod" +
        'uleForName:"FoundationSession"] == caller);\n                    id<NativeScriptManagerSpec' +
        '> loader = [registry moduleForName:"ScriptManager"];\n                    BaseRequire([load' +
        "er conformsToProtocol:@protocol(NativeScriptManagerSpec)]);\n                    NSString *" +
        "text = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];\n              " +
        "      BaseRequire(text != nil);\n                    return [loader unstable_evaluateScript" +
        ":text scriptSourceUrl:url];\n                  });\n                  return @[",
    );
    files.set(file, source);
    const host = `ios/${name}/FoundationBaseHost.mm`;
    files.set(
      host,
      replace(
        files.get(host),
        "    FoundationConfigureNativeBootPreflight(",
        "    FoundationConfigureReleaseFailureJournal(YES);\n    FoundationConfigureNativeBootPreflight(",
      ),
    );
  }
  files.set(
    "release-native.ts",
    fs.readFileSync(
      new URL("./templates/foundation/release-native.ts", import.meta.url),
      "utf8",
    ),
  );
  if (platforms.includes("android")) {
    const file = "android/app/foundation-runtime.gradle";
    files.set(
      file,
      replace(
        files.get(file),
        "      if (file('../../rspack.config.mjs').exists())",
        "      settings.sourceInputs.add('release-native.ts')\n      if (file('../../rspack.config.mjs').exists())",
      ),
    );
  }
  if (platforms.includes("ios")) {
    const file = "scripts/foundation-runtime-ios.mjs";
    files.set(
      file,
      replace(
        files.get(file),
        "const sourceInputs = [",
        'const sourceInputs = [\n  "release-native.ts",',
      ),
    );
  }
  const consumer = JSON.parse(files.get("consumer.json"));
  consumer.releaseRuntime = {
    enabled: true,
    publicSdk: true,
    nativeCompositionVerified: false,
    fullOtaVerified: false,
  };
  files.set("consumer.json", JSON.stringify(consumer, null, 2) + "\n");
  files.set(
    "README.md",
    files.get("README.md") +
      ("\nRelease runtime opt-in: native initialization uses the same Session authority and Network" +
        " owner, reviewed installed policy and real Repack synchronous evaluator. Scoped Boot failu" +
        "re journal is enabled before the first Boot start. release-native.ts only injects NativeMo" +
        "dules/ScriptManager into the public @foundation/release-runtime/native-io-v3 adapter; no r" +
        "untime implementation is copied. After real V3 Host restore, pass its resources, exact sco" +
        "peKey/origin, digest and owning signal. Register the returned network.dispose() with Host " +
        "lifetime and await it on shutdown. Wire files/downloader/executionFiles through the public" +
        " host-controller and real signed release configuration, actual installed runtime descripto" +
        "r, current module policy and credentials. No credentials, service backend, signing keys or" +
        " pre-authorized module are fabricated. The local Federation example is separate; this opt-" +
        "in does not auto-load a release or certify OTA. Preserve package locks and perform native " +
        "builds, signed download/execution/health/failure and data-preserving upgrades separately.\n"),
  );
}
