import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {applyPrebuiltCachePatch,prebuiltCachePatch} from './patch-react-native-prebuilt-cache.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const opt=process.env.FOUNDATION_PREBUILT_CACHE_ARTIFACTS==='1';
const sha=b=>createHash('sha256').update(b).digest('hex');
function temporary(t,parentOverride){const parent=parentOverride??process.env.FOUNDATION_PREBUILT_TEST_TMP??os.tmpdir();fs.mkdirSync(parent,{recursive:true});const d=fs.mkdtempSync(path.join(parent,'prebuilt-cache-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
function seed(t){const project=temporary(t);const rn=path.join(project,'apps/mobile/node_modules/react-native');fs.mkdirSync(rn,{recursive:true});fs.writeFileSync(path.join(rn,'package.json'),'{"version":"0.84.0"}');const files=prebuiltCachePatch.patches.map(p=>{const f=path.join(rn,p.path);fs.mkdirSync(path.dirname(f),{recursive:true});fs.copyFileSync(path.join(root,'packages/tooling/fixtures/rn084-prebuilt-cache',path.basename(p.path)),f);return f;});return {project,rn,files,bytes:()=>files.map(f=>fs.readFileSync(f))};}
test('exact two locked official scripts patch idempotently and match reviewed output SHA',t=>{const f=seed(t);assert.equal(applyPrebuiltCachePatch(f.project).changed,2);assert.deepEqual(f.bytes().map(sha),prebuiltCachePatch.patches.map(p=>p.patchedSha256));assert.equal(applyPrebuiltCachePatch(f.project).changed,0);});
test('unknown second script refuses before changing either file',t=>{const f=seed(t);fs.appendFileSync(f.files[1],'\n// drift');const before=f.bytes();assert.throws(()=>applyPrebuiltCachePatch(f.project),/Unreviewed PrebuiltCache script bytes/);assert.deepEqual(f.bytes(),before);});
test('unreviewed version and linked script refuse before dependency mutation',t=>{const f=seed(t),before=f.bytes();fs.writeFileSync(path.join(f.rn,'package.json'),'{"version":"0.85.0"}');assert.throws(()=>applyPrebuiltCachePatch(f.project),/Unreviewed React Native version/);assert.deepEqual(f.bytes(),before);fs.writeFileSync(path.join(f.rn,'package.json'),'{"version":"0.84.0"}');const moved=f.files[1]+'.original';fs.renameSync(f.files[1],moved);fs.symlinkSync(moved,f.files[1]);assert.throws(()=>applyPrebuiltCachePatch(f.project),/Plain dependency path required/);assert.equal(sha(fs.readFileSync(f.files[0])),prebuiltCachePatch.patches[0].originalSha256);});
function runtime(t,patch,parentOverride){const directory=temporary(t,parentOverride);const pod=patch.path.includes('rncore')?'React-Core-prebuilt':'ReactNativeDependencies';const archiveRoot=pod==='React-Core-prebuilt'?'ReactNativeCore-artifacts':'ReactNativeDependencies-artifacts';const prefix=pod==='React-Core-prebuilt'?'reactnative-core':'reactnative-dependencies';const final=path.join(directory,pod,pod==='React-Core-prebuilt'?'':'framework');const marker=path.join(directory,pod,'.last_build_configuration');fs.mkdirSync(path.join(directory,archiveRoot));for(const config of ['debug','release']){const name=`${prefix}-0.84.0-${config}.tar.gz`;fs.copyFileSync(path.join(root,'apps/mobile/ios/Pods',archiveRoot,name),path.join(directory,archiveRoot,name),fs.constants.COPYFILE_FICLONE);}const script=path.join(root,'apps/mobile/node_modules/react-native',patch.path);assert.equal(sha(fs.readFileSync(script)),patch.patchedSha256);return {directory,pod,final,marker,patch,archive:config=>path.join(directory,archiveRoot,`${prefix}-0.84.0-${config.toLowerCase()}.tar.gz`),run:(config,extra={},podsOverride=directory)=>spawnSync(process.execPath,[script,'-c',config,'-r','0.84.0','-p',podsOverride],{cwd:directory,env:{...process.env,...extra},encoding:'utf8'}),check:config=>{assert.equal(fs.readFileSync(marker,'utf8'),config);for(const f of patch.reviewedArtifacts[config].files){const file=path.join(final,f.path);assert.equal(fs.statSync(file).size,f.bytes);assert.equal(sha(fs.readFileSync(file)),f.sha256,f.path);}}};}
function passed(r){assert.equal(r.status,0,r.stderr+'\n'+r.stdout);}
for(const patch of prebuiltCachePatch.patches){const label=path.basename(patch.path);for(const config of ['Debug','Release'])test(`${label}: missing marker actually extracts reviewed ${config} tar and records verified images`,{skip:!opt},t=>{const f=runtime(t,patch);passed(f.run(config));f.check(config);});
test(`${label}: known-marker reuse is byte-verified, idempotent, and switches both directions`,{skip:!opt},t=>{const f=runtime(t,patch);passed(f.run('Debug'));const stamp=fs.statSync(f.marker).mtimeMs;fs.renameSync(f.archive('Debug'),f.archive('Debug')+'.hidden');passed(f.run('Debug'));assert.equal(fs.statSync(f.marker).mtimeMs,stamp);fs.renameSync(f.archive('Debug')+'.hidden',f.archive('Debug'));passed(f.run('Release'));f.check('Release');passed(f.run('Debug'));f.check('Debug');});
test(`${label}: synthetic stale/wrong marker cannot reuse the other configuration`,{skip:!opt},t=>{const f=runtime(t,patch);passed(f.run('Release'));fs.writeFileSync(f.marker,'Debug');const r=f.run('Debug');passed(r);assert.ok(r.stdout.includes('Extracting the tarball'));f.check('Debug');const info=patch.reviewedArtifacts.Debug.files[0];fs.writeFileSync(path.join(f.final,info.path),'synthetic stale Info bytes');passed(f.run('Debug'));f.check('Debug');});
test(`${label}: missing/wrong/config-renamed tar and invalid request fail before clearing valid old cache`,{skip:!opt},t=>{const f=runtime(t,patch);passed(f.run('Release'));const before=fs.readFileSync(f.marker);fs.unlinkSync(f.archive('Debug'));assert.notEqual(f.run('Debug').status,0);f.check('Release');fs.copyFileSync(f.archive('Release'),f.archive('Debug'));assert.notEqual(f.run('Debug').status,0);f.check('Release');const child=spawnSync(process.execPath,[path.join(root,'apps/mobile/node_modules/react-native',patch.path),'-c','Debug','-r','9.0.0','-p',f.directory],{cwd:f.directory,encoding:'utf8'});assert.notEqual(child.status,0);assert.notEqual(f.run('Profile').status,0);assert.deepEqual(fs.readFileSync(f.marker),before);f.check('Release');});
for(const failure of ['nonzero','spawn-error','zero-empty'])test(`${label}: actual synthetic tar subprocess ${failure} cannot leave a success marker`,{skip:!opt},t=>{const f=runtime(t,patch);passed(f.run('Release'));const bin=path.join(f.directory,'test-bin');fs.mkdirSync(bin);if(failure!=='spawn-error')fs.writeFileSync(path.join(bin,'tar'),'#!'+process.execPath+'\nprocess.exit('+(failure==='nonzero'?23:0)+');\n',{mode:0o700});const r=f.run('Debug',{PATH:bin});assert.notEqual(r.status,0);assert.equal(fs.existsSync(f.marker),false);assert.ok(!r.stdout.includes('Done replacing'));});
test(`${label}: actual CocoaPods cleanup removes marker then actual Debug extraction restores correct cache`,{skip:!opt},t=>{const f=runtime(t,patch);passed(f.run('Release'));const spec=path.join(root,'packages/tooling/fixtures/rn084-prebuilt-cache',f.pod+'.podspec.json');const ruby=`require 'cocoapods'; root=Pathname.new(ARGV[0]);spec=Pod::Specification.from_file(ARGV[1]);Pod::Sandbox::PodDirCleaner.new(root,{Pod::Platform.new(:ios,'15.1')=>[spec]}).clean!;raise 'marker remained' if (root+'.last_build_configuration').exist?`;const r=spawnSync('/opt/homebrew/bin/ruby',['-e',ruby,path.join(f.directory,f.pod),spec],{env:{...process.env,GEM_HOME:'/opt/homebrew/Cellar/cocoapods/1.17.0/libexec'},encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(fs.existsSync(f.marker),false);passed(f.run('Debug'));f.check('Debug');});}

// macOS exposes the normal temporary roots through reviewed system aliases. These
// are real filesystem/process tests, including cache reuse before any tar spawn.
for (const patch of prebuiltCachePatch.patches) {
  const label = path.basename(patch.path);
  for (const [alias, canonicalParent] of [['/tmp', '/private/tmp'], ['/var', fs.realpathSync(os.tmpdir())]]) {
    test(`${label}: actual ${alias} system alias supports initial extraction and known-marker reuse`, {skip: !opt || process.platform !== 'darwin'}, t => {
      const target = alias === '/tmp' ? '/private/tmp' : '/private/var';
      assert.equal(fs.lstatSync(alias).isSymbolicLink(), true);
      assert.equal(path.resolve(path.dirname(alias), fs.readlinkSync(alias)), target);
      assert.equal(fs.realpathSync(alias), target);
      assert.ok(canonicalParent === target || canonicalParent.startsWith(target + '/'));
      const f = runtime(t, patch, canonicalParent);
      const podsAlias = alias + f.directory.slice(target.length);
      passed(f.run('Debug', {}, podsAlias));
      f.check('Debug');
      const stamp = fs.statSync(f.marker).mtimeMs;
      const emptyBin = path.join(f.directory, 'empty-bin');
      fs.mkdirSync(emptyBin);
      passed(f.run('Debug', {PATH: emptyBin}, podsAlias));
      assert.equal(fs.statSync(f.marker).mtimeMs, stamp);
      f.check('Debug');
      passed(f.run('Release', {}, podsAlias));
      f.check('Release');
    });
  }
  test(`${label}: user-created root symlink cannot bypass known-marker path validation`, {skip: !opt}, t => {
    const f = runtime(t, patch);
    passed(f.run('Release'));
    const link = path.join(temporary(t), 'same-pods');
    fs.symlinkSync(fs.realpathSync(f.directory), link);
    const r = f.run('Release', {}, link);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /inner symlink or unreviewed alias/);
    f.check('Release');
  });
  test(`${label}: inner archive symlink cannot bypass known-marker path validation`, {skip: !opt}, t => {
    const f = runtime(t, patch);
    passed(f.run('Release'));
    const archive = f.archive('Release');
    fs.renameSync(archive, archive + '.original');
    fs.symlinkSync(path.basename(archive) + '.original', archive);
    const r = f.run('Release');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /symlink/);
    f.check('Release');
  });
}
