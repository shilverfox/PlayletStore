import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { packPackages, run } from "./pack-packages.mjs";
import { directInvocation, readCatalog, root } from "./catalog.mjs";

/** Test only installed ESM/declarations. RN widgets/bridge are explicit ports;
 * this never claims native registration, decoding or device acceptance. */
export function checkImageConsumer(archiveDirectory) {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-installed-image-"),
  );
  try {
    const archives = archiveDirectory
      ? readCatalog().packages.map((item) => ({
          name: item.name,
          path: path.resolve(
            archiveDirectory,
            item.name.replace("@", "").replace("/", "-") +
              "-" +
              item.manifest.version +
              ".tgz",
          ),
        }))
      : packPackages(path.join(temporary, "archives"));
    const consumer = path.join(temporary, "consumer");
    fs.mkdirSync(consumer);
    fs.writeFileSync(
      path.join(consumer, "package.json"),
      JSON.stringify({ private: true, type: "module" }),
    );
    const names = ["@foundation/core", "@foundation/image"];
    const peers = [
      "react",
      "react-native",
      "react-test-renderer",
      "@types/react",
    ];
    const metadata = JSON.parse(
      fs.readFileSync(path.join(root, "package.json"), "utf8"),
    );
    run(
      "npm",
      [
        "install",
        "--offline",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        ...archives
          .filter((item) => names.includes(item.name))
          .map((item) => item.path),
        ...peers.map((name) => name + "@" + metadata.devDependencies[name]),
      ],
      consumer,
    );
    for (const name of names) {
      if (
        fs.lstatSync(path.join(consumer, "node_modules", name)).isSymbolicLink()
      )
        throw Error("Installed image test cannot use workspace links");
    }
    const lock = JSON.parse(
      fs.readFileSync(path.join(consumer, "package-lock.json"), "utf8"),
    );
    const original = fs.readFileSync(
      path.join(root, "packages/foundation-image/component.test.tsx"),
      "utf8",
    );
    const testSource = original
      .replaceAll(
        '"./src/FoundationImage.tsx"',
        '"@foundation/image/FoundationImage"',
      )
      .replaceAll('"./src/controlled.ts"', '"@foundation/image"');
    fs.writeFileSync(path.join(consumer, "component.test.tsx"), testSource);
    const nativeTests = `import {ModuleScope} from '@foundation/core';
import {createScopedNativeImageLoader,createNativeImageService,createNativeImageIdentityService} from '@foundation/image/native';
import {Image,NativeModules,Platform} from 'react-native';
jest.mock('react-native',()=>({Platform:{OS:'android'},NativeModules:{},Image:{prefetch:jest.fn(),abortPrefetch:jest.fn(),queryCache:jest.fn()}}));
beforeEach(()=>{jest.clearAllMocks(); delete NativeModules.FoundationImage; Platform.OS='android';});
test('installed native bindings fail closed when module or identity capability is absent',()=>{
 expect(()=>createScopedNativeImageLoader({moduleId:'m',sessionId:'s'})).toThrow('unsupported');
 expect(()=>createNativeImageIdentityService()).toThrow('E_IMAGE_IDENTITY_UNSUPPORTED');
 NativeModules.FoundationImage={protocolVersion:1};
 expect(()=>createNativeImageIdentityService()).toThrow('E_IMAGE_IDENTITY_UNSUPPORTED');
});
test('installed Android public adapter cancels the captured prefetch on scope disposal',async()=>{
 let finish;
 Image.prefetch.mockImplementation((uri,callback)=>{callback(31); return new Promise(resolve=>{finish=resolve;});});
 const scope=new ModuleScope({moduleId:'m',sessionId:'s'});
 const service=createNativeImageService();
 const pending=service.preload('https://images.example/public.png',scope);
 scope.dispose();
 await expect(pending).rejects.toThrow('cancelled');
 expect(Image.abortPrefetch).toHaveBeenCalledTimes(1);
 expect(Image.abortPrefetch).toHaveBeenCalledWith(31);
 finish(true);
 await Promise.resolve();
 expect(Image.abortPrefetch).toHaveBeenCalledTimes(1);
});
test('installed iOS adapter advertises no cancellable prefetch and preserves cache support',async()=>{
 Platform.OS='ios'; Image.prefetch.mockResolvedValue(true); Image.queryCache.mockResolvedValue({'https://images.example/a':'memory'});
 const scope=new ModuleScope({moduleId:'m',sessionId:'s'}); const service=createNativeImageService();
 expect(service.capabilities.cancelPreload).toBe(false);
 await expect(service.preload('https://images.example/a',scope)).resolves.toBe(true);
 expect(Image.prefetch).toHaveBeenCalledWith('https://images.example/a');
 await expect(service.queryCache(['https://images.example/a'])).resolves.toEqual({'https://images.example/a':'memory'});
 await expect(service.clearCache()).rejects.toThrow('unsupported'); scope.dispose();
});
test('installed identity adapter preserves exact receipts and rejects a different identity',async()=>{
 const identity={installation:'installed',appId:'app',environment:'production',accountId:'account',generation:1};
 const binding={capabilities:{durableIdentityCleanup:2},prepareIdentity:jest.fn(async input=>({...input,status:'prepared'})),cleanupIdentity:jest.fn(async input=>({...input,status:'completed'}))};
 NativeModules.FoundationImage=binding; const service=createNativeImageIdentityService();
 await expect(service.prepareIdentity(identity)).resolves.toEqual({protocolVersion:2,identity,status:'prepared'});
 await expect(service.cleanupIdentity(identity)).resolves.toEqual({protocolVersion:2,identity,status:'completed'});
 binding.cleanupIdentity.mockImplementation(async input=>({...input,identity:{...identity,generation:2},status:'completed'}));
 await expect(service.cleanupIdentity(identity)).rejects.toThrow('E_IMAGE_CLEANUP_PROTOCOL');
});
`;
    fs.writeFileSync(
      path.join(consumer, "native-adapter.test.ts"),
      nativeTests,
    );
    const config = {
      rootDir: consumer,
      testEnvironment: "node",
      testMatch: ["**/component.test.tsx", "**/native-adapter.test.ts"],
      moduleDirectories: ["node_modules"],
      transformIgnorePatterns: ["/node_modules/(?!@foundation/)"],
      transform: {
        "^.+\\.[jt]sx?$": [
          path.join(root, "node_modules/babel-jest"),
          {
            babelrc: false,
            configFile: false,
            presets: [
              path.join(root, "node_modules/@react-native/babel-preset"),
            ],
          },
        ],
      },
    };
    fs.writeFileSync(
      path.join(consumer, "jest.config.cjs"),
      "module.exports = " + JSON.stringify(config, null, 2),
    );
    const resultFile = path.join(consumer, "jest-results.json");
    const log = run(
      process.execPath,
      [
        path.join(root, "node_modules/jest/bin/jest.js"),
        "--config",
        path.join(consumer, "jest.config.cjs"),
        "--runInBand",
        "--no-cache",
        "--json",
        "--outputFile",
        resultFile,
      ],
      consumer,
    );
    const results = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    if (
      !results.success ||
      !results.numPassedTests ||
      results.numFailedTests ||
      results.numPendingTests
    )
      throw Error("Incomplete installed Image component acceptance");
    // All public subpath declarations are resolved by a real downstream compiler.
    fs.writeFileSync(
      path.join(consumer, "consumer.ts"),
      `import {ImageService,ScopedImageLoader} from '@foundation/image';
import {createScopedNativeImageLoader,createNativeImageService,createNativeImageIdentityService} from '@foundation/image/native';
import {FoundationImage,FoundationImageTokenView} from '@foundation/image/FoundationImage';
import {createImageIdentityCleanup} from '@foundation/image/identity';
export const api = {ImageService,ScopedImageLoader,createScopedNativeImageLoader,createNativeImageService,createNativeImageIdentityService,FoundationImage,FoundationImageTokenView,createImageIdentityCleanup};
`,
    );
    run(
      process.execPath,
      [
        path.join(root, "node_modules/typescript/bin/tsc"),
        "--noEmit",
        "--strict",
        "--skipLibCheck",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        "--target",
        "ES2022",
        "--esModuleInterop",
        "consumer.ts",
      ],
      consumer,
    );
    const toolchain = Object.fromEntries(
      [
        "jest",
        "babel-jest",
        "@react-native/babel-preset",
        "typescript",
        ...peers,
      ].map((name) => [name, metadata.devDependencies[name]]),
    );
    return {
      status: "passed",
      scope:
        "Actual installed Image ESM, React component and downstream declarations; RN widgets and native bridge are test ports; no native/device/network claim",
      components: {
        passed: results.numPassedTests,
        failed: 0,
        skipped: 0,
        sourceSha256: createHash("sha256").update(original).digest("hex"),
        nativeAdapterFixtureSha256: createHash("sha256")
          .update(nativeTests)
          .digest("hex"),
      },
      installed: names.map((name) => ({
        name,
        version: lock.packages["node_modules/" + name].version,
        linked: false,
      })),
      toolchain,
      publicSubpathDeclarations: true,
      log: log.trim(),
      temporaryInputsRemoved: true,
    };
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (directInvocation(import.meta.url)) {
  const report = checkImageConsumer(process.argv[2]);
  const destination =
    process.argv[3] ??
    path.join(root, "artifacts/foundation-v2/image-consumer-verification.json");
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}
