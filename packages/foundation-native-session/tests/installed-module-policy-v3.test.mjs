/** Executes the public native verifier against real P-256 signatures and actual
 * POSIX files. macOS Foundation/Security is used; no iOS device/Session claim. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import { spawnSync } from "./native-port-process.mjs";
const root = path.resolve(import.meta.dirname, "../../..");
const enabled =
  process.platform === "darwin" &&
  process.env.FOUNDATION_NATIVE_INSTALLED_POLICY_TESTS === "1";
function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.keys(v)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(v[k]))
        .join(",") +
      "}"
    );
  return JSON.stringify(v);
}
const sha = (v) => createHash("sha256").update(v).digest("hex");
test(
  "public native Production verifier consumes compiled P256 keys and exact measured artifact; fixed control allowlist",
  { skip: !enabled },
  () => {
    const work = mkdtempSync(path.join(tmpdir(), "native-installed-policy-"));
    try {
      const app = path.join(work, "Policy.app/Contents"),
        resources = path.join(app, "Resources"),
        bin = path.join(app, "MacOS/policy");
      mkdirSync(resources, { recursive: true });
      mkdirSync(path.dirname(bin));
      writeFileSync(
        path.join(app, "Info.plist"),
        '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.foundation.PolicyNativeTest</string><key>CFBundleExecutable</key><string>policy</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>',
      );
      const include = path.join(work, "include");
      mkdirSync(include);
      for (const [name, pkg] of [
        ["Http", "http"],
        ["Storage", "storage"],
      ])
        symlinkSync(
          path.join(root, "packages/foundation-native-" + pkg + "/ios"),
          path.join(include, "FoundationNative" + name),
          "dir",
        );
      const source = path.join(work, "policy.mm");
      writeFileSync(
        source,
        String.raw`#import <Foundation/Foundation.h>
static NSArray *PolicySearch(NSSearchPathDirectory d,NSSearchPathDomainMask m,BOOL e){return @[@(getenv("POLICY_ROOT"))];}
#define NSSearchPathForDirectoriesInDomains PolicySearch
` +
          `#include "${path.join(root, "packages/foundation-native-session/ios/FoundationInstalledModulePolicyV3.mm")}"\n` +
          String.raw`
int main(int argc,char **argv){@autoreleasepool{@try{
 FoundationInstalledModulePolicyV3 *p=[FoundationInstalledModulePolicyV3 policyWithInternalHost:NO production:YES];
 NSString *op=@(argv[1]);
 if([op isEqual:@"control"]){if(![p allowsModuleId:@"host-configuration" url:[NSURL URLWithString:@"https://config.example.invalid/provision"]]||[p allowsModuleId:@"unknown" url:[NSURL URLWithString:@"https://config.example.invalid/provision"]]||[p allowsModuleId:@"host-configuration" url:[NSURL URLWithString:@"https://other.invalid/provision"]]||[p allowsModuleId:@"host-configuration" url:[NSURL URLWithString:@"https://config.example.invalid/provision?extra=true"]])return 5;}
 else if([op isEqual:@"host"])[p authorizeInstalledModule:@"host-session"];
 else if([op hasPrefix:@"release"]){
  NSDictionary *signedArtifact=FHP3Asset(@"releaseEnvelope");
  NSDictionary *manifest=[p verifySignedArtifact:signedArtifact];
  NSString *url=[NSString stringWithFormat:@"https://release.example.invalid/v1/blobs/logical-shared-app/%@?path=dir%%2Fapp.js%@",manifest[@"artifactId"],[op isEqual:@"release-query"]?@"&extra=1":@""];
  [p authorizeReleaseDownload:signedArtifact filePath:@"dir/app.js" url:[NSURL URLWithString:url] environment:[op isEqual:@"release-environment"]?@"staging":@"production"];
  if(![p allowsModuleId:@"host-release" url:[NSURL URLWithString:@"https://provision.example.invalid/provision"] method:@"GET"]||[p allowsModuleId:@"host-release" url:[NSURL URLWithString:@"https://provision.example.invalid/provision"] method:@"POST"]||![p allowsModuleId:@"host-release" url:[NSURL URLWithString:@"https://release.example.invalid/v1/apps/logical-shared-app/environments/production/resolve"] method:@"POST"]||[p allowsModuleId:@"host-release" url:[NSURL URLWithString:@"https://release.example.invalid/v1/apps/logical-shared-app/environments/production/health"] method:@"GET"])return 7;
  NSURL *resolve=[NSURL URLWithString:@"https://release.example.invalid/v1/apps/logical-shared-app/environments/production/resolve"];
  if(![p allowsModuleId:@"host-release" url:resolve method:@"POST" body:@"{\"channel\":\"stable\"}"] || [p allowsModuleId:@"host-release" url:resolve method:@"POST" body:@"{\"channel\":\"other\"}"] || [p allowsModuleId:@"host-release" url:resolve method:@"POST" body:nil])return 8;

 }
 else{[p authorizeInstalledModule:@"demo"];
  if([op hasPrefix:@"file"])[p assertArtifactFileInNamespace:@"demo" moduleId:@"demo" artifactId:@(argv[2]) relativePath:@"app.js" actualSize:[op isEqual:@"file-bad"]?999:5 actualSha256:@(argv[3])];}
 puts("ok");return 0;
 }@catch(NSException *e){fputs("native-policy-rejected",stderr);return 2;}}}
`,
      );
      const result = spawnSync(
        "xcrun",
        [
          "clang++",
          "-std=c++20",
          "-fobjc-arc",
          "-framework",
          "Foundation",
          "-framework",
          "Security",
          "-I",
          include,
          source,
          path.join(
            root,
            "packages/foundation-native-storage/ios/FoundationResourceJsonV3.mm",
          ),
          "-x",
          "objective-c++",
          path.join(
            root,
            "packages/foundation-native-storage/ios/ResourceSessionAuthorityV3.m",
          ),
          "-o",
          bin,
        ],
        { cwd: root, encoding: "utf8", timeout: 120000 },
      );
      assert.equal(result.status, 0, result.stderr);
      const { privateKey, publicKey } = generateKeyPairSync("ec", {
          namedCurve: "prime256v1",
        }),
        pub = publicKey
          .export({ type: "spki", format: "der" })
          .toString("base64");
      const code = Buffer.from("hello"),
        body = {
          schemaVersion: 1,
          moduleId: "demo",
          platform: "ios",
          engineId: "hermes",
          bundleFormat: "javascript",
          runtimeId: "ios:sha256:" + "a".repeat(64),
          basePackageFingerprint: "b".repeat(64),
          runtimeScope: "build-inputs",
          files: [{ path: "app.js", size: 5, sha256: sha(code) }],
        };
      const artifact = "sha256:" + sha(canonical(body)),
        manifest = { ...body, artifactId: artifact };
      const envelope = {
        manifest,
        signature: {
          algorithm: "ecdsa-p256-sha256",
          keyId: "production-key",
          value: sign(
            "sha256",
            Buffer.from(canonical(manifest)),
            privateKey,
          ).toString("base64"),
        },
      };
      const support = path.join(work, "support");
      mkdirSync(support);
      const installed = path.join(
        support,
        "foundation/installed/demo",
        artifact.slice(7),
      );
      mkdirSync(installed, { recursive: true });
      const host = {
        schemaVersion: 1,
        hostModules: ["host-session", "host-configuration", "host-release"],
        internalModules: [],
        artifactPublicKeys: { "production-key": pub },
        controlServices: {
          release: {
            scope: {
              appId: "logical-shared-app",
              environment: "production",
              channel: "stable",
            },
            origin: "https://release.example.invalid",
            provisionOrigin: "https://provision.example.invalid",
          },
          configuration: {
            scope: {
              appId: "org.foundation.PolicyNativeTest",
              environment: "production",
              channel: "stable",
            },
            origin: "https://config.example.invalid",
            provisionOrigin: "https://config.example.invalid",
          },
        },
      };
      const asset = (name, value) =>
        writeFileSync(
          path.join(resources, name + ".json"),
          JSON.stringify(value),
        );
      const releaseBody = {
        ...body,
        files: [{ path: "dir/app.js", size: 5, sha256: sha(code) }],
      };
      const releaseManifest = {
        ...releaseBody,
        artifactId: "sha256:" + sha(canonical(releaseBody)),
      };
      const reset = () => {
        asset("releaseEnvelope", {
          manifest: releaseManifest,
          signature: {
            algorithm: "ecdsa-p256-sha256",
            keyId: "production-key",
            value: sign(
              "sha256",
              Buffer.from(canonical(releaseManifest)),
              privateKey,
            ).toString("base64"),
          },
        });
        asset("native-host-manifest", host);
        asset("host-modules", {
          schemaVersion: 1,
          modules: {
            demo: {
              runtimeIdentity: "demo:1",
              expose: "./App",
              entryRoute: "App",
              usages: [],
            },
          },
        });
        asset("module-host-acceptance", { enabled: false });
        asset("native-runtime-compatibility", {
          schemaVersion: 1,
          platform: "ios",
          engineId: "hermes",
          bundleFormat: "javascript",
          runtimeId: body.runtimeId,
          basePackageFingerprint: body.basePackageFingerprint,
          profile: "production",
          runtimeScope: "build-inputs",
        });
        writeFileSync(
          path.join(installed, "signed-artifact.json"),
          JSON.stringify(envelope),
        );
      };
      const run = (op, expected) => {
        const r = spawnSync(bin, [op, artifact, sha(code)], {
          cwd: root,
          env: { ...process.env, POLICY_ROOT: support },
          encoding: "utf8",
          timeout: 10000,
        });
        assert.equal(r.status, expected, r.stderr || r.stdout);
      };
      reset();
      run("authorize", 0);
      run("file", 0);
      run("file-bad", 2);
      run("host", 0);
      run("control", 0);
      rmSync(path.join(installed, "signed-artifact.json"));
      run("release", 0); // Actual first download cannot require an installed artifact.
      run("release-query", 2);
      run("release-environment", 2);
      reset();
      asset("native-host-manifest", { ...host, artifactPublicKeys: {} });
      run("authorize", 2);
      reset();
      writeFileSync(
        path.join(installed, "signed-artifact.json"),
        JSON.stringify({
          ...envelope,
          manifest: { ...manifest, engineId: "changed" },
        }),
      );
      run("authorize", 2);
      reset();
      asset("native-runtime-compatibility", {
        schemaVersion: 1,
        platform: "ios",
        engineId: "hermes",
        bundleFormat: "javascript",
        runtimeId: body.runtimeId,
        basePackageFingerprint: body.basePackageFingerprint,
        profile: "module-acceptance",
        runtimeScope: "build-inputs",
      });
      run("authorize", 2);
      reset();
      const signed = path.join(installed, "signed-artifact.json");
      rmSync(signed);
      symlinkSync(path.join(resources, "native-host-manifest.json"), signed);
      run("authorize", 2);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
);
