import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createArtifactManifest,sha256,canonicalJson} from '../module-contracts/artifact-manifest.mjs';
import {NodeModuleStorage} from './src/node.ts';
import {matchesInventory,commitRepair} from './src/repair-transactions.ts';
import type {SignedArtifact} from './src/index.ts';

async function fixture(t: any) {
 const root=await fs.mkdtemp(path.join(tmpdir(),'native-inventory-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'source');await fs.mkdir(path.join(source,'assets'),{recursive:true});
 await fs.writeFile(path.join(source,'entry.bundle'),'verified bundle');
 await fs.writeFile(path.join(source,'assets','icon.png'),'verified image bytes');
 const fingerprint=sha256('inventory-regression');
 const manifest=createArtifactManifest(source,{platform:'android',engineId:'hermes',bundleFormat:'metro-js',runtimeId:`android:sha256:${fingerprint}`,runtimeScope:'build-inputs',basePackageFingerprint:fingerprint,moduleId:'demo',moduleVersion:'1.0.0',buildId:'inventory-regression',entry:'entry.bundle',sdkVersionRange:'*',routes:['App'],sdkCapabilities:[],dependencies:{}});
 const keys=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const artifact:SignedArtifact={manifest,signature:{algorithm:'ecdsa-p256-sha256',keyId:'test',value:sign('sha256',Buffer.from(canonicalJson(manifest)),keys.privateKey).toString('base64')}};
 const storage=new NodeModuleStorage(path.join(root,'cache'));let sequence=0;
 const stage=async()=>{
  const handle=await storage.createStage('release/demo',manifest.artifactId);
  for(const file of manifest.files){const target=await storage.resolve(`${handle}/${file.path}`);await fs.mkdir(path.dirname(target),{recursive:true});await fs.copyFile(path.join(source,file.path),target);}
  await storage.writeManifest(handle,artifact);return handle;
 };
 // Native adapters return [] for absent directories. All bytes and directory operations remain real FS.
 assert.deepEqual(await storage.listChildren('staging/not-present'),[]);
 return {storage,artifact,stage,id:()=>`repair-${++sequence}`};
}

test('native inventory accepts signed root/nested files and rejects an extra root file with unchanged digests',async t=>{
 const f=await fixture(t),stage=await f.stage();
 assert.equal(await matchesInventory(f.storage,stage,f.artifact),true);
 await fs.writeFile(await f.storage.resolve(`${stage}/extra.bundle`),'not signed');
 assert.equal(await matchesInventory(f.storage,stage,f.artifact),false);
});
test('native inventory rejects an extra nested file and an unregistered empty directory',async t=>{
 const f=await fixture(t),stage=await f.stage();
 await fs.writeFile(await f.storage.resolve(`${stage}/assets/extra.png`),'not signed');
 assert.equal(await matchesInventory(f.storage,stage,f.artifact),false);
 await fs.unlink(await f.storage.resolve(`${stage}/assets/extra.png`));
 await fs.mkdir(await f.storage.resolve(`${stage}/extra-directory`));
 assert.equal(await matchesInventory(f.storage,stage,f.artifact),false);
});
test('native repair refuses extra staged inventory before publishing any target',async t=>{
 const f=await fixture(t),stage=await f.stage(),target=`installed/release/demo/${f.artifact.manifest.artifactId.slice(7)}`;
 await fs.writeFile(await f.storage.resolve(`${stage}/extra.bundle`),'not signed');
 await f.storage.withExclusiveLock(async()=>{
  await assert.rejects(commitRepair(f.storage,stage,target,f.id),/Staged inventory invalid/);
  await assert.rejects(fs.stat(await f.storage.resolve(target)),{code:'ENOENT'});
 });
});
test('native repair quarantines extra-only installation and preserves verified bytes in new target',async t=>{
 const f=await fixture(t),target=`installed/release/demo/${f.artifact.manifest.artifactId.slice(7)}`;
 await f.storage.withExclusiveLock(async()=>{
  await commitRepair(f.storage,await f.stage(),target,f.id);
  await fs.writeFile(await f.storage.resolve(`${target}/extra.bundle`),'not signed');
  await commitRepair(f.storage,await f.stage(),target,f.id);
  assert.equal(await matchesInventory(f.storage,target,f.artifact),true);
  await assert.rejects(fs.stat(await f.storage.resolve(`${target}/extra.bundle`)),{code:'ENOENT'});
  const isolated=await f.storage.listChildren('quarantine');assert.equal(isolated.length,1);
  assert.equal(await fs.readFile(await f.storage.resolve(`quarantine/${isolated[0].name}/extra.bundle`),'utf8'),'not signed');
 });
});
