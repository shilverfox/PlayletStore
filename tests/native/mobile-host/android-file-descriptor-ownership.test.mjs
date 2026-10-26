import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const enabled=process.env.FOUNDATION_ANDROID_FILE_FD_TESTS==='1';
const serial=process.env.FOUNDATION_ANDROID_FILE_FD_SERIAL;
test('SDK compiles actual owned file adapters and exact image lock; optional isolated ART proves zero descriptor growth', {skip:!enabled,timeout:180000},()=>{
  const temporary=process.env.FOUNDATION_ANDROID_FILE_FD_OUTPUT;
  const parent=temporary?undefined:mkdtempSync(path.join(tmpdir(),'foundation-file-fd-'));
  const output=temporary?path.resolve(temporary):path.join(parent,'evidence');
  const script=path.resolve(import.meta.dirname,'test-tools/android-file-fd-probe.py');
  const run=(args)=>{
    const result=spawnSync('python3',[script,...args],{encoding:'utf8',timeout:150000});
    assert.equal(result.status,0,result.stdout+result.stderr);
  };
  try{
    run(['build','--output',output]);
    const manifest=JSON.parse(readFileSync(path.join(output,'source-and-binary.json'),'utf8'));
    assert.match(manifest.variants.current.dexSha256,/^[a-f0-9]{64}$/u);
    if(serial){
      run(['run','--output',output,'--serial',serial]);
      const report=JSON.parse(readFileSync(path.join(output,'report.json'),'utf8'));
      assert.equal(report.passed,true);
      assert.equal(report.ownRootRemoved,true);
      const observed=report.variants.current;
      assert.equal(observed.uid,2000);
      assert.equal(Object.keys(observed.operations).length,8);
      for(const row of Object.values(observed.operations))assert.equal(row.ownedDelta,0);
    }
  }finally{
    if(parent){rmSync(parent,{recursive:true,force:true});assert.equal(existsSync(parent),false);}
  }
});
