import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {captureFederationBuildInputs,resolveFederationBuildPackage} from './federation-build-inputs.mjs';
import {copyInstalledFederationBuildInputs} from './runtime-fixture-inputs.mjs';

const source=path.resolve(import.meta.dirname,'../..');
function fixture(t,{installed=true}={}) {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'foundation-installed-build-inputs-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'apps/mobile'),{recursive:true});
  fs.writeFileSync(path.join(root,'apps/mobile/package.json'),'{"private":true}');
  fs.copyFileSync(path.join(source,'package-lock.json'),path.join(root,'package-lock.json'));
  fs.copyFileSync(path.join(source,'apps/mobile/yarn.lock'),path.join(root,'apps/mobile/yarn.lock'));
  if(installed)copyInstalledFederationBuildInputs(root,source);
  return root;
}
function packageFile(root,file) {return path.join(root,'packages/foundation-federation-build',file);}

test('installed public exports and exact executable closure bind actual bytes without a source fallback',t=>{
  const root=fixture(t),before=captureFederationBuildInputs(root);
  assert.equal(before.name,'@foundation/federation-build');
  assert.deepEqual(before.files.map(file=>path.basename(file.path)),['config.mjs','index.mjs','package.json','runtime-identity.mjs','runtime-plugin.cjs','shared.mjs']);
  assert.deepEqual(before.locks.map(file=>file.path),['package-lock.json','apps/mobile/yarn.lock']);
  const expected=resolveFederationBuildPackage(path.join(source,'apps/mobile'));
  for(const file of before.files)assert.deepEqual(fs.readFileSync(packageFile(root,path.basename(file.path))),fs.readFileSync(path.join(expected.directory,path.basename(file.path))));
  const resolved=createRequire(path.join(root,'apps/mobile/package.json')).resolve('@foundation/federation-build/shared');
  assert.equal(resolved,packageFile(root,'shared.mjs'));
  assert.equal(fs.existsSync(packageFile(root,'src')),false);
  for(const name of ['index.mjs','shared.mjs','config.mjs','runtime-plugin.cjs','runtime-identity.mjs','package.json']) {
    const file=packageFile(root,name),original=fs.readFileSync(file);
    fs.appendFileSync(file,name==='package.json'?'\n':'\n// changed installed executable bytes\n');
    const changed=captureFederationBuildInputs(root);
    assert.notDeepEqual(changed,before,name);
    assert.notEqual(changed.files.find(item=>item.path.endsWith('/'+name)).sha256,before.files.find(item=>item.path.endsWith('/'+name)).sha256);
    fs.writeFileSync(file,original);assert.deepEqual(captureFederationBuildInputs(root),before);
  }
});

test('older published packages keep the original public input envelope without the new build-only entry',t=>{
  const root=fixture(t),file=packageFile(root,'package.json'),manifest=JSON.parse(fs.readFileSync(file,'utf8'));
  delete manifest.exports['./runtime-identity'];
  manifest.files=manifest.files.filter(f=>!f.startsWith('runtime-identity.'));
  delete manifest.bin;
  fs.writeFileSync(file,JSON.stringify(manifest));
  const captured=captureFederationBuildInputs(root);
  assert.deepEqual(captured.publicEntries,{'.':'index.mjs','./shared':'shared.mjs','./config':'config.mjs','./runtime-plugin':'runtime-plugin.cjs','./package.json':'package.json'});
  assert.deepEqual(captured.files.map(f=>path.basename(f.path)),['config.mjs','index.mjs','package.json','runtime-plugin.cjs','shared.mjs']);
  manifest.files.push('runtime-identity.mjs');fs.writeFileSync(file,JSON.stringify(manifest));
  assert.throws(()=>captureFederationBuildInputs(root),/Unregistered Federation runtime input/);
  manifest.exports['./runtime-identity']={import:'./shared.mjs',default:'./shared.mjs'};fs.writeFileSync(file,JSON.stringify(manifest));
  assert.throws(()=>captureFederationBuildInputs(root),/Unsupported Federation public runtime export/);
});

test('missing installed package fails even when an authored source-like directory is present',t=>{
  const root=fixture(t,{installed:false});
  fs.mkdirSync(packageFile(root,'src'),{recursive:true});
  fs.writeFileSync(packageFile(root,'src/index.ts'),'export {};');
  assert.throws(()=>captureFederationBuildInputs(root),{code:'MODULE_NOT_FOUND'});
});

test('runtime export redirection and undeclared executable expansion fail closed',t=>{
  const root=fixture(t),file=packageFile(root,'package.json'),original=fs.readFileSync(file),metadata=JSON.parse(original);
  metadata.exports['./config'].import='./shared.mjs';fs.writeFileSync(file,JSON.stringify(metadata));
  assert.throws(()=>captureFederationBuildInputs(root),/Unsupported Federation public runtime export/);
  const expanded=JSON.parse(original);expanded.files.push('hidden.mjs');fs.writeFileSync(file,JSON.stringify(expanded));
  assert.throws(()=>captureFederationBuildInputs(root),/Unregistered Federation runtime input/);
});

test('root and app effective locks bind bytes; optional npm lock presence and removal remain visible',t=>{
  const root=fixture(t),before=captureFederationBuildInputs(root);
  for(const relative of ['package-lock.json','apps/mobile/yarn.lock']) {
    const file=path.join(root,relative),original=fs.readFileSync(file);fs.appendFileSync(file,'\n');
    assert.notDeepEqual(captureFederationBuildInputs(root),before,relative);
    fs.writeFileSync(file,original);assert.deepEqual(captureFederationBuildInputs(root),before);
  }
  const optional=path.join(root,'apps/mobile/package-lock.json');fs.writeFileSync(optional,'{"lockfileVersion":3}');
  const present=captureFederationBuildInputs(root);assert.notDeepEqual(present,before);
  fs.appendFileSync(optional,'\n');assert.notDeepEqual(captureFederationBuildInputs(root),present);
  fs.unlinkSync(optional);assert.deepEqual(captureFederationBuildInputs(root),before);
});

test('installed runtime files and effective locks cannot be symlink or nonregular aliases',t=>{
  for(const relative of ['packages/foundation-federation-build/shared.mjs','package-lock.json','apps/mobile/yarn.lock','apps/mobile/package-lock.json']) {
    const root=fixture(t),file=path.join(root,relative),outside=path.join(root,'outside');
    fs.writeFileSync(outside,'outside unchanged');fs.rmSync(file,{force:true});fs.symlinkSync(outside,file);
    assert.throws(()=>captureFederationBuildInputs(root),/regular file|public entry/);
    assert.equal(fs.readFileSync(outside,'utf8'),'outside unchanged');
    fs.unlinkSync(file);fs.mkdirSync(file);assert.throws(()=>captureFederationBuildInputs(root),/regular file/);
  }
});

test('controlled fixture refuses a public binding to another physical package',t=>{
  const root=fixture(t,{installed:false}),link=path.join(root,'node_modules/@foundation/federation-build');
  fs.mkdirSync(path.dirname(link),{recursive:true});
  fs.symlinkSync(resolveFederationBuildPackage(path.join(source,'apps/mobile')).directory,link,'dir');
  assert.throws(()=>copyInstalledFederationBuildInputs(root,source),/fixture package identity mismatch/);
});
