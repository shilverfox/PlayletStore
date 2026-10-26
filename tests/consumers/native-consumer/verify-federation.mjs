import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateSuppliedArchives } from "../../../tools/delivery/consumer-smoke.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
function writeJSON(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
}
function inventory(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isSymbolicLink())
      throw Error("Unexpected symbolic link: " + target);
    if (entry.isDirectory()) return inventory(target);
    const bytes = fs.readFileSync(target);
    return [{ path: target, bytes: bytes.length, sha256: sha(bytes) }];
  });
}

// This script is acceptance tooling and intentionally absent from the CLI's files list.
// Public factory/config compile RN bundles. Node containers below are a separately
// labelled transport/target adaptation, never proof of Hermes/native execution.
export function assertCompilerStats(stats) {
  if (!stats || typeof stats !== "object")
    throw Error("Compiler stats object required");
  if ((stats.errorsCount ?? 0) !== 0 || (stats.errors?.length ?? 0) !== 0)
    throw Error("Compiler stats contain errors");
  for (const child of stats.children ?? []) assertCompilerStats(child);
}

export function verifyFederation({ ledgerPath, outputDirectory }) {
  ledgerPath = path.resolve(ledgerPath);
  outputDirectory = path.resolve(outputDirectory);
  if (fs.existsSync(outputDirectory)) throw Error("Output already exists");
  const executionSource = fs.readFileSync(fileURLToPath(import.meta.url));
  const ledgerBytes = fs.readFileSync(ledgerPath);
  const archives = validateSuppliedArchives(JSON.parse(ledgerBytes));
  const selected = [
    "@foundation/native-consumer",
    "@foundation/federation-build",
    "@foundation/core",
    "@foundation/connectivity",
  ].map((name) => {
    const archive = archives.find((item) => item.name === name);
    if (!archive) throw Error("Missing archive " + name);
    return archive;
  });
  fs.mkdirSync(outputDirectory, { recursive: true });
  const work = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-installed-federation-"),
  );
  const report = {
    status: "RUNNING",
    scope:
      "Installed CLI + physical npm application dependencies + generated Android/iOS Repack JS builds + separately adapted Node Federation containers. No native build or OS/RN execution.",
    ledger: { path: ledgerPath, sha256: sha(ledgerBytes) },
    archives: selected,
    consumers: [],
    commands: [],
  };
  let commandIndex = 0;
  function run(command, args, cwd, label, environment = {}) {
    const log = path.join(
      outputDirectory,
      `${String(++commandIndex).padStart(2, "0")}-${label}.log`,
    );
    const result = spawnSync(command, args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 80 * 1024 * 1024,
      timeout: 10 * 60 * 1000,
      env: {
        ...process.env,
        FOUNDATION_FEDERATION_REMOTE: undefined,
        FOUNDATION_MODULE: undefined,
        FOUNDATION_HOST_ENTRY: undefined,
        RAYON_NUM_THREADS: "2",
        ...environment,
      },
    });
    fs.writeFileSync(log, (result.stdout ?? "") + (result.stderr ?? ""));
    report.commands.push({
      command,
      args,
      cwd,
      log,
      status: result.status,
      error: result.error?.message,
    });
    if (
      result.error ||
      result.status !== 0 ||
      /Compilation failed|compiled with [1-9][0-9]* errors|ERROR in /.test(
        (result.stdout ?? "") + (result.stderr ?? ""),
      )
    )
      throw Error(`Command failed: ${label}; see ${log}`);
    return result.stdout;
  }
  const npm = (args, cwd, label) =>
    run("npm", ["--prefer-offline", ...args], cwd, label);
  try {
    const bootstrap = path.join(work, "cli");
    fs.mkdirSync(bootstrap);
    writeJSON(path.join(bootstrap, "package.json"), { private: true });
    npm(
      [
        "install",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        selected[0].path,
      ],
      bootstrap,
      "install-cli",
    );
    const bin = path.join(
      bootstrap,
      "node_modules/.bin/foundation-native-consumer",
    );
    const cliRoot = path.join(
      bootstrap,
      "node_modules/@foundation/native-consumer",
    );
    assert.equal(fs.lstatSync(cliRoot).isSymbolicLink(), false);
    assert.equal(
      json(path.join(cliRoot, "package.json")).version,
      selected[0].version,
    );
    assert.equal(
      json(path.join(bootstrap, "package-lock.json")).packages[
        "node_modules/@foundation/native-consumer"
      ].integrity,
      selected[0].integrity,
    );
    const cliMembers = selected[0].files.map((member) => {
      const expected = spawnSync(
        "tar",
        ["-xOf", selected[0].path, "package/" + member],
        { maxBuffer: 10 * 1024 * 1024 },
      );
      assert.equal(expected.status, 0);
      const actual = fs.readFileSync(path.join(cliRoot, member));
      assert.deepEqual(actual, expected.stdout);
      return { path: member, sha256: sha(actual) };
    });
    report.installedCLI = {
      members: cliMembers,
      entry: fs.realpathSync(bin),
      sha256: sha(fs.readFileSync(bin)),
      lock: json(path.join(bootstrap, "package-lock.json")),
    };
    for (const suffix of ["Alpha", "Beta"]) {
      const name = "Federation" + suffix;
      const app = path.join(work, name);
      const evidence = path.join(outputDirectory, name);
      fs.mkdirSync(evidence);
      run(
        bin,
        [
          "--destination",
          app,
          "--name",
          name,
          "--application-id",
          "org.example.federation" + suffix.toLowerCase(),
          "--platforms",
          "android,ios",
          "--package",
          selected[3].path,
          "--bundler",
          "federation",
          "--federation-package",
          selected[1].path,
          "--core-package",
          selected[2].path,
        ],
        bootstrap,
        "generate-" + suffix,
      );
      const generated = inventory(app).map((item) => ({
        ...item,
        path: path.relative(app, item.path),
        utf8Source: fs.readFileSync(item.path, "utf8"),
      }));
      writeJSON(path.join(evidence, "generated-inputs.json"), generated);
      npm(
        ["install", "--ignore-scripts", "--no-audit", "--no-fund"],
        app,
        "install-" + suffix,
      );
      const lock = json(path.join(app, "package-lock.json"));
      writeJSON(path.join(evidence, "package-lock.json"), lock);
      const members = [];
      for (const archive of selected.slice(1)) {
        const directory = path.join(app, "node_modules", archive.name);
        assert.equal(fs.lstatSync(directory).isSymbolicLink(), false);
        assert.equal(
          json(path.join(directory, "package.json")).version,
          archive.version,
        );
        const installedLock = lock.packages["node_modules/" + archive.name];
        assert.equal(installedLock.integrity, archive.integrity);
        for (const member of archive.files) {
          const expected = spawnSync(
            "tar",
            ["-xOf", archive.path, "package/" + member],
            { maxBuffer: 10 * 1024 * 1024 },
          );
          assert.equal(expected.status, 0);
          const actual = fs.readFileSync(path.join(directory, member));
          assert.deepEqual(
            actual,
            expected.stdout,
            archive.name + "/" + member,
          );
          members.push({
            package: archive.name,
            path: member,
            sha256: sha(actual),
          });
        }
      }
      writeJSON(path.join(evidence, "installed-members.json"), members);
      run(
        process.execPath,
        ["--input-type=module", "-e", closureProbe],
        app,
        "closure-" + suffix,
      );
      const closureLog = fs.readFileSync(report.commands.at(-1).log, "utf8");
      writeJSON(
        path.join(evidence, "peer-closure.json"),
        JSON.parse(closureLog),
      );
      const nativeConfig = JSON.parse(
        run(
          process.execPath,
          [
            path.join(
              app,
              "node_modules/@react-native-community/cli/build/bin.js",
            ),
            "config",
          ],
          app,
          "autolink-" + suffix,
        ),
      );
      for (const name of ["@callstack/repack", "@foundation/connectivity"]) {
        const platforms = nativeConfig.dependencies[name]?.platforms;
        assert.ok(platforms?.android?.sourceDir, "Android autolink " + name);
        assert.ok(platforms?.ios?.podspecPath, "iOS autolink " + name);
      }
      writeJSON(path.join(evidence, "react-native-config.json"), nativeConfig);
      run("npm", ["run", "typecheck"], app, "typecheck-" + suffix);
      run("npm", ["run", "test:contract"], app, "contract-" + suffix);
      const transformationFile = path.join(
        evidence,
        "core-transformation.json",
      );
      run(
        process.execPath,
        ["--input-type=module", "-e", coreTransformProbe, transformationFile],
        app,
        "core-transform-" + suffix,
        { NODE_ENV: "production", BABEL_ENV: "production" },
      );
      const transformation = json(transformationFile);
      const graphChecks = [];
      for (const platform of ["android", "ios"]) {
        const hostStats = path.join(evidence, platform + "-host-stats.json");
        run(
          "npm",
          [
            "run",
            "bundle:" + platform,
            "--",
            "--json",
            hostStats,
            "--stats",
            "verbose",
          ],
          app,
          "host-" + suffix + "-" + platform,
        );
        assertCompilerStats(json(hostStats));
        const declaration = json(path.join(app, "federation/modules.json"));
        const remotePath = path.join(
          app,
          "dist/federation",
          platform,
          declaration.remote.name,
        );
        const remoteStats = path.join(
          evidence,
          platform + "-remote-stats.json",
        );
        run(
          process.execPath,
          [
            path.join(
              app,
              "node_modules/@react-native-community/cli/build/bin.js",
            ),
            "bundle",
            "--platform",
            platform,
            "--dev",
            "false",
            "--config",
            "rspack.config.mjs",
            "--bundle-output",
            path.join(remotePath, "index.bundle"),
            "--sourcemap-output",
            path.join(remotePath, "index.map"),
            "--assets-dest",
            path.join(remotePath, "assets"),
            "--json",
            remoteStats,
            "--stats",
            "verbose",
          ],
          app,
          "remote-" + suffix + "-" + platform,
          { FOUNDATION_FEDERATION_REMOTE: declaration.remote.name },
        );
        assertCompilerStats(json(remoteStats));
        for (const [role, bundle, map] of [
          [
            "host",
            path.join(app, "dist/host", platform, "index.bundle"),
            path.join(app, "dist/host", platform, "index.map"),
          ],
          [
            "remote",
            path.join(remotePath, "index.bundle"),
            path.join(remotePath, "index.map"),
          ],
        ]) {
          assert.ok(fs.statSync(bundle).size > 0);
          assert.ok(fs.statSync(map).size > 0);
          const sourceMap = json(map);
          const core = [];
          for (let i = 0; i < sourceMap.sources.length; i++) {
            const source = sourceMap.sources[i];
            assert.doesNotMatch(
              source,
              /foundation-core\/src\/|@foundation\/core\/src\//,
            );
            if (source.includes("@foundation/core/dist/index.js")) {
              assert.equal(
                sha(sourceMap.sourcesContent[i]),
                transformation.transformedSHA256,
                "Map intermediate code must equal an actual same-version loader transform of frozen installed Core",
              );
              core.push(source);
            }
          }
          assert.equal(core.length, role === "host" ? 1 : 0);
          const stats = json(role === "host" ? hostStats : remoteStats);
          const identifiers = new Set();
          const visit = (value) => {
            if (!value || typeof value !== "object") return;
            if (
              typeof value.identifier === "string" &&
              value.identifier.includes("babelSwcLoader") &&
              value.identifier.split("!").at(-1) === transformation.sourcePath
            )
              identifiers.add(value.identifier);
            for (const field of Object.values(value))
              if (typeof field === "object")
                Array.isArray(field) ? field.forEach(visit) : visit(field);
          };
          visit(stats);
          assert.equal(
            identifiers.size,
            role === "host" ? 1 : 0,
            "Actual compiled physical Core resource/loader graph",
          );
          graphChecks.push({
            coreModuleIdentifiers: [...identifiers],
            corePhysicalInput: transformation.sourcePath,
            publicDistSHA256: transformation.sourceSHA256,
            mapContentKind:
              "Repack node_modules sourcesContent is loader-transformed intermediate code, not original ESM",
            intermediateSHA256:
              role === "host" ? transformation.transformedSHA256 : null,
            platform,
            role,
            coreImplementationCount: core.length,
            coreSources: core,
            bundleSHA256: sha(fs.readFileSync(bundle)),
            mapSHA256: sha(fs.readFileSync(map)),
          });
        }
      }
      writeJSON(path.join(evidence, "graph-checks.json"), graphChecks);
      const products = inventory(path.join(app, "dist"));
      for (const product of products) {
        const target = path.join(
          evidence,
          "products",
          path.relative(path.join(app, "dist"), product.path),
        );
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(product.path, target);
        product.archivedPath = target;
        product.path = path.relative(app, product.path);
      }
      const strictSource = `import {createFederationConfig,createFederationShared,readCoreShareIdentity} from '@foundation/federation-build';\nimport {createFederationConfig as config} from '@foundation/federation-build/config';\nimport {CORE_SHARED_VERSION} from '@foundation/federation-build/shared';\nimport plugin from '@foundation/federation-build/runtime-plugin';\nimport {ModuleScope,ScopeError} from '@foundation/core';\nconst scope:ModuleScope=new ModuleScope({moduleId:'types',sessionId:'installed'}); const error:ScopeError=new ScopeError('disposed');\nconst shared=createFederationShared({context:process.cwd(),remote:false}); const identity=readCoreShareIdentity(process.cwd());\nconst value=config({context:process.cwd(),role:'host',name:'Types',entry:'./index.js',mode:'production',platform:'android',output:{}});\nvoid [createFederationConfig,CORE_SHARED_VERSION,plugin,scope,error,shared,identity,value];\n`;
      // Node globals are declared locally, not borrowed from Root @types/node.
      fs.writeFileSync(
        path.join(app, "federation-public.mts"),
        "declare const process: {cwd():string};\n" + strictSource,
      );
      run(
        path.join(app, "node_modules/.bin/tsc"),
        [
          "--noEmit",
          "--strict",
          "--module",
          "NodeNext",
          "--moduleResolution",
          "NodeNext",
          "--target",
          "ES2022",
          "--lib",
          "ES2022,DOM",
          "--types",
          "react",
          "federation-public.mts",
        ],
        app,
        "public-types-" + suffix,
      );
      const nodeDirectory = path.join(app, "node-acceptance");
      fs.mkdirSync(nodeDirectory);
      fs.writeFileSync(
        path.join(nodeDirectory, "build-and-run.mjs"),
        nodeProbe,
      );
      run(
        process.execPath,
        [path.join(nodeDirectory, "build-and-run.mjs")],
        app,
        "node-containers-" + suffix,
      );
      const nodeResult = json(path.join(nodeDirectory, "result.json"));
      writeJSON(path.join(evidence, "node-result.json"), nodeResult);
      writeJSON(path.join(evidence, "node-probe-input.json"), {
        sha256: sha(nodeProbe),
        utf8Source: nodeProbe,
      });
      assert.equal(nodeResult.status, "PASSED");
      const nodeProducts = inventory(nodeDirectory).filter((item) =>
        /\.(cjs|map|log|json)$/.test(item.path),
      );
      for (const product of nodeProducts) {
        const target = path.join(
          evidence,
          "node-products",
          path.relative(nodeDirectory, product.path),
        );
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(product.path, target);
      }
      writeJSON(
        path.join(evidence, "node-products.json"),
        nodeProducts.map((item) => ({
          ...item,
          path: path.relative(nodeDirectory, item.path),
        })),
      );
      // Recheck every installed public member after all build execution.
      for (const member of members)
        assert.equal(
          sha(
            fs.readFileSync(
              path.join(app, "node_modules", member.package, member.path),
            ),
          ),
          member.sha256,
        );
      report.consumers.push({
        name,
        applicationId: "org.example.federation" + suffix.toLowerCase(),
        generatedCount: generated.length,
        installedMemberCount: members.length,
        products,
        node: nodeResult,
        typecheck: "PASSED",
        nativeRuntimeVerified: false,
      });
    }
    validateSuppliedArchives(JSON.parse(fs.readFileSync(ledgerPath)));
    assert.equal(
      sha(fs.readFileSync(fileURLToPath(import.meta.url))),
      sha(executionSource),
      "Acceptance source changed during execution",
    );
    report.status = "PASSED";
  } catch (error) {
    report.status = "FAILED";
    report.error = String(error?.stack ?? error);
    throw error;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    report.temporaryInputsRemoved = !fs.existsSync(work);
    writeJSON(path.join(outputDirectory, "executed-inputs.json"), {
      tool: {
        path: fileURLToPath(import.meta.url),
        sha256: sha(executionSource),
        utf8Source: executionSource.toString("utf8"),
      },
      closureProbe,
      coreTransformProbe,
      nodeProbe,
    });
    writeJSON(path.join(outputDirectory, "verification.json"), report);
  }
  return report;
}

const closureProbe = String.raw`
import fs from 'node:fs'; import path from 'node:path'; import {createRequire} from 'node:module';
const req=createRequire(path.join(process.cwd(),'package.json')); const rows=[];
function resolve(r,s,name,expected){const entry=r.resolve(s);let dir=path.dirname(fs.realpathSync(entry));for(;;){const file=path.join(dir,'package.json');if(fs.existsSync(file)){const m=JSON.parse(fs.readFileSync(file));if(m.name===name){if(m.version!==expected)throw Error('peer mismatch '+name);rows.push({request:s,name,version:m.version,entry,manifest:file});return entry;}}const p=path.dirname(dir);if(p===dir)throw Error('metadata');dir=p;}}
const repack=resolve(req,'@callstack/repack','@callstack/repack','5.4.2');const rr=createRequire(repack);resolve(rr,'@rspack/core','@rspack/core','2.2.6');const enhanced=resolve(rr,'@module-federation/enhanced/rspack','@module-federation/enhanced','2.9.1');const mf=resolve(createRequire(enhanced),'@module-federation/rspack/plugin','@module-federation/rspack','2.9.1');resolve(createRequire(mf),'@rspack/core','@rspack/core','2.2.6');console.log(JSON.stringify(rows));
`;

const coreTransformProbe = String.raw`
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
const require=createRequire(path.join(process.cwd(),'package.json'));const resource=require.resolve('@foundation/core');const source=fs.readFileSync(resource,'utf8');const loaderEntry=require.resolve('@callstack/repack/babel-swc-loader');const loader=require(loaderEntry).default;
const transformed=await new Promise((resolve,reject)=>{loader.call({cacheable(){},async(){return(error,code)=>error?reject(error):resolve(code);},getLogger(){return{warn(){},info(){},debug(){}};},getOptions(){return{hideParallelModeWarning:true};},rootContext:process.cwd(),context:path.dirname(resource),resourcePath:resource,sourceMap:true,_compiler:{options:{}}},source);});
const sha=s=>createHash('sha256').update(s).digest('hex');fs.writeFileSync(process.argv[1],JSON.stringify({scope:'Actual installed Repack loader invoked on the frozen physical Core dist with the generated default Babel configuration; ports only loader-context callbacks.',sourcePath:resource,sourceSHA256:sha(source),loaderPath:loaderEntry,loaderSHA256:sha(fs.readFileSync(loaderEntry)),transformedSHA256:sha(transformed),transformedUTF8:transformed},null,2));
`;

const nodeRunner = String.raw`const assert=require('node:assert/strict');global.__remoteBody=0;(async()=>{try{const value=await require(process.argv[1]).check();assert.equal(process.argv[2],'good');assert.equal(global.__remoteBody,1);console.log(JSON.stringify({variant:process.argv[2],accepted:true,remoteBody:global.__remoteBody,value}));}catch(e){if(process.argv[2]==='good')throw e;const message=String(e&&e.stack||e);assert.match(message,/@foundation\/core/);assert.ok(message.includes('[ Federation Runtime ]'));if(process.argv[2]==='incompatible'){assert.match(message,/0\.2\.0/);assert.match(message,/0\.1\.0-next\.0/);assert.ok(message.includes('does not satisfy'));}else{assert.ok(message.includes('RUNTIME-006'));assert.ok(message.includes('remote_no_provider'));}assert.equal(global.__remoteBody,0);console.log(JSON.stringify({variant:process.argv[2],accepted:false,remoteBody:global.__remoteBody,message}));}})().catch(e=>{console.error(e);process.exitCode=1;});`;

export const nodeProbe = String.raw`
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {spawn} from 'node:child_process';import http from 'node:http';import {createHash} from 'node:crypto';
import {createFederationShared} from '@foundation/federation-build/shared';
const root=process.cwd(),directory=path.join(root,'node-acceptance'),req=createRequire(path.join(root,'package.json'));
const {rspack}=req('@rspack/core');const {ModuleFederationPlugin}=req('@module-federation/enhanced/rspack');
const compile=config=>new Promise((resolve,reject)=>{const compiler=rspack(config);compiler.run((error,stats)=>{compiler.close(()=>{});if(error||stats.hasErrors())reject(error??Error(stats.toString({all:false,errors:true})));else resolve();});});
const results=[];
for(const variant of ['good','incompatible','no-provider']){
 const output=path.join(directory,variant);fs.mkdirSync(output,{recursive:true});const remoteName='remote_'+variant.replace('-','_'),hostName='host_'+variant.replace('-','_');
 const remoteEntry=path.join(output,'remote-entry.js'),hostEntry=path.join(output,'host-entry.js');const requests=[];const server=http.createServer((request,response)=>{const name=path.basename(new URL(request.url,'http://localhost').pathname);const file=path.join(output,name);if(!fs.existsSync(file)){response.writeHead(404);response.end();return;}const bytes=fs.readFileSync(file);requests.push({path:request.url,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});response.end(bytes);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));server.unref();const origin='http://127.0.0.1:'+server.address().port;
 fs.writeFileSync(remoteEntry,"import {ModuleScope,ScopeError} from '@foundation/core';globalThis.__remoteBody=(globalThis.__remoteBody??0)+1;export {ModuleScope,ScopeError};export const createScope=()=>new ModuleScope({moduleId:'remote',sessionId:'node'});export const makeError=()=>new ScopeError('disposed');export const acceptError=value=>value instanceof ScopeError;");
 fs.writeFileSync(hostEntry,"export async function check(){const host=await import('@foundation/core');const remote=await import('probe/Probe');if(host.ModuleScope!==remote.ModuleScope||host.ScopeError!==remote.ScopeError)throw Error('constructor identity');const scope=remote.createScope();if(!(scope instanceof host.ModuleScope)||!(remote.makeError() instanceof host.ScopeError))throw Error('instance identity');if(!remote.acceptError(new host.ScopeError('disposed')))throw Error('reverse error identity');let release=0,started=false,taskSignal;scope.add(()=>release++);const pending=scope.run(signal=>{started=true;taskSignal=signal;return new Promise(()=>{});});await Promise.resolve();scope.dispose();if(!started||!taskSignal.aborted)throw Error('active cancellation');let error;try{await pending;}catch(e){error=e;}if(!(error instanceof remote.ScopeError)||error.code!=='cancelled'||release!==1)throw Error('lifetime');scope.dispose();if(release!==1)throw Error('repeat disposal');return {constructorIdentity:true,errorIdentity:true,reverseErrorIdentity:true,cancelled:true,started,taskAborted:taskSignal.aborted,release};}");
 const remoteShared=createFederationShared({context:root,remote:true})['@foundation/core'];if(variant==='incompatible')remoteShared.requiredVersion='0.2.0';
 const hostShared=createFederationShared({context:root,remote:false})['@foundation/core'];
 const common={mode:'development',context:root,target:'node',devtool:'source-map',optimization:{minimize:false},output:{path:output,library:{type:'commonjs2'},chunkFormat:'commonjs',chunkLoading:'require',chunkFilename:'[name].cjs',publicPath:origin+'/'},resolve:{modules:[path.join(root,'node_modules'),'node_modules']}};
 await compile({...common,entry:{},output:{...common.output,uniqueName:remoteName},plugins:[new (req('@rspack/core').optimize.LimitChunkCountPlugin)({maxChunks:1}),new ModuleFederationPlugin({name:remoteName,filename:'container.cjs',library:{type:'commonjs-module'},exposes:{'./Probe':remoteEntry},shared:{'@foundation/core':remoteShared},dts:false})]});
 await compile({...common,entry:hostEntry,output:{...common.output,filename:'host.cjs',uniqueName:hostName},plugins:[new ModuleFederationPlugin({name:hostName,remotes:{probe:{external:remoteName+'@'+origin+'/container.cjs',externalType:'script'}},shared:variant==='no-provider'?{}:{'@foundation/core':hostShared},dts:false})]});
 const runner=__RUNNER_JSON__;
 const run=await new Promise(resolve=>{const child=spawn(process.execPath,['-e',runner,path.join(output,'host.cjs'),variant]);let stdout='',stderr='';child.stdout.on('data',v=>stdout+=v);child.stderr.on('data',v=>stderr+=v);const timeout=setTimeout(()=>child.kill('SIGKILL'),60000);child.on('close',status=>{clearTimeout(timeout);resolve({status,stdout,stderr});});});server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.writeFileSync(path.join(output,'execution.log'),run.stdout+run.stderr);if(run.status!==0)throw Error(run.stdout+run.stderr);const result=JSON.parse(run.stdout.trim().split('\n').at(-1));results.push({...result,requests});
}
fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify({status:'PASSED',scope:'Actual installed enhanced/Rspack Node containers using public Core share policy; explicit Node target/commonjs transport. Not Repack ScriptManager or RN/Hermes runtime.',results},null,2));
`.replace("__RUNNER_JSON__", JSON.stringify(nodeRunner));

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [flag, ledgerPath, outFlag, outputDirectory, ...rest] =
    process.argv.slice(2);
  if (
    flag !== "--ledger" ||
    outFlag !== "--output" ||
    !ledgerPath ||
    !outputDirectory ||
    rest.length
  )
    throw Error(
      "Usage: node tests/consumers/native-consumer/verify-federation.mjs --ledger /absolute/pack-ledger.json --output /new/evidence-directory",
    );
  verifyFederation({ ledgerPath, outputDirectory });
}
