import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {createModule} from './create-module.mjs';
import {readModuleDefinitions,selectModules,validateModuleDefinition,MODULE_DEFINITION,projectRoot} from './module-definitions.mjs';

function fixture(t) {
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'foundation-module-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'modules'));fs.mkdirSync(path.join(root,'packages/foundation-ui/assets'),{recursive:true});
  fs.copyFileSync(path.join(projectRoot,'packages/foundation-ui/assets/foundation-sample.png'),path.join(root,'packages/foundation-ui/assets/foundation-sample.png'));
  return root;
}
test('actual CLI creates a third module with exact identity, local PNG and production selector inputs', t=>{
  const root=fixture(t);
  for(const name of ['first_mod','second_mod'])createModule({root,moduleId:name});
  const child=spawnSync(process.execPath,[path.join(projectRoot,'packages/tooling/create-module.mjs'),'--id','catalog_probe','--project',root],{encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);const result=JSON.parse(child.stdout);assert.equal(result.hostRegistrationChanged,false);
  const defs=readModuleDefinitions(root);assert.equal(defs.length,3);const selected=selectModules(['--module','catalog_probe','--platform','android'],root);
  fs.writeFileSync(path.join(root,'modules/README.md'),'module authoring notes');assert.equal(readModuleDefinitions(root).length,3);
  assert.deepEqual(selected.platforms,['android']);assert.equal(selected.modules[0].runtimeIdentity,'catalog_probe:v1');
  assert.match(fs.readFileSync(selected.modules[0].entryFile,'utf8'),/onFoundationReady\?\.\(foundationModuleIdentity\)/);
  assert.deepEqual(fs.readFileSync(path.join(result.directory,'assets/sample.png')),fs.readFileSync(path.join(projectRoot,'packages/foundation-ui/assets/foundation-sample.png')));
  assert.equal(fs.readdirSync(path.join(root,'modules')).some(n=>n.startsWith('.module-create-')),false);
});
test('existing empty destination, duplicate ID and aliases never overwrite original bytes',t=>{
  const root=fixture(t);createModule({root,moduleId:'first_mod'});const entry=path.join(root,'modules/first_mod/index.tsx'),old=fs.readFileSync(entry);
  assert.throws(()=>createModule({root,moduleId:'first_mod',directory:'other'}),/identity already exists/);
  fs.mkdirSync(path.join(root,'modules/empty')); // Deliberately missing definition; the project is invalid until removed.
  assert.throws(()=>createModule({root,moduleId:'third_mod',directory:'empty'}));assert.equal(fs.readdirSync(path.join(root,'modules/empty')).length,0);
  fs.rmdirSync(path.join(root,'modules/empty'));
  for(const directory of ['../outside','A_Mod','/absolute','first_mod'])assert.throws(()=>createModule({root,moduleId:'third_mod',directory}));
  assert.deepEqual(fs.readFileSync(entry),old);
});
test('metadata reuses artifact contract constraints and rejects unsupported platforms/unknown inputs',t=>{
  const root=fixture(t);createModule({root,moduleId:'first_mod'});const {directory,entryFile,metadata,...d}=readModuleDefinitions(root)[0];
  for(const patch of [{extra:1},{moduleId:'bad-id'},{moduleVersion:'1.0'},{dependencies:{first_mod:'0.1.0'}},{routes:['App','App']},{sdkVersionRange:'latest'},{platforms:['harmony']},{platforms:['ios','ios']},{entry:'../escape.tsx'},{runtimeIdentity:'other:v1'}])assert.throws(()=>validateModuleDefinition({...d,...patch}));
  for(const args of [['--module','missing'],['--platform','harmony'],['--module','first_mod','--module','first_mod'],['--wat','x'],['--module']])assert.throws(()=>selectModules(args,root));
});
test('definition/entry/member/ancestor symlinks and nonregular entries refuse without following outside',t=>{
  for(const kind of ['definition','entry','member','ancestor']){
    const root=fixture(t);createModule({root,moduleId:'first_mod'});const directory=path.join(root,'modules/first_mod');fs.writeFileSync(path.join(root,'outside'),'do not read');
    if(kind==='definition'||kind==='entry'){const file=path.join(directory,kind==='entry'?'index.tsx':MODULE_DEFINITION);fs.unlinkSync(file);fs.symlinkSync(path.join(root,'outside'),file);}
    else if(kind==='member')fs.symlinkSync(directory,path.join(root,'modules/linked'));
    else {fs.renameSync(path.join(root,'modules'),path.join(root,'original'));fs.symlinkSync(path.join(root,'original'),path.join(root,'modules'));}
    assert.throws(()=>readModuleDefinitions(root),/symlink|plain directories/);
  }
});
test('duplicate IDs, malformed UTF8 and oversized definitions reject before build',t=>{
  const root=fixture(t);createModule({root,moduleId:'first_mod'});createModule({root,moduleId:'second_mod'});const file=path.join(root,'modules/second_mod',MODULE_DEFINITION),original=fs.readFileSync(file);
  const d=JSON.parse(original);d.moduleId='first_mod';d.runtimeIdentity='first_mod:v1';fs.writeFileSync(file,JSON.stringify(d));assert.throws(()=>readModuleDefinitions(root),/Duplicate module/);
  fs.writeFileSync(file,Buffer.from([0xc0,0xaf]));assert.throws(()=>readModuleDefinitions(root));
  fs.writeFileSync(file,Buffer.alloc(65537,32));assert.throws(()=>readModuleDefinitions(root),/too large/);
});
test('failed asset copy input leaves no published module or transaction',t=>{
  const root=fixture(t);fs.writeFileSync(path.join(root,'packages/foundation-ui/assets/foundation-sample.png'),'wrong');
  assert.throws(()=>createModule({root,moduleId:'first_mod'}),/sample PNG/);assert.deepEqual(fs.readdirSync(path.join(root,'modules')),[]);
});
test('a FIFO entry is rejected before reading it',t=>{
  const root=fixture(t);createModule({root,moduleId:'first_mod'});const entry=path.join(root,'modules/first_mod/index.tsx');fs.unlinkSync(entry);
  const child=spawnSync('mkfifo',[entry]);assert.equal(child.status,0);assert.throws(()=>readModuleDefinitions(root),/invalid file type/);
});
