import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {selectModules,projectRoot} from './module-definitions.mjs';
import {captureModuleBuildInputs,invalidateModuleBuildReceipt,withModuleBuildLock,prepareModuleBuildOutput,recordSuccessfulModuleBuild} from './module-build-receipt.mjs';

export function buildModules(argv=process.argv.slice(2),root=projectRoot) {
  const selection=selectModules(argv,root);
  for(const platform of selection.platforms)
    for(const definition of selection.modules.filter(m=>m.platforms.includes(platform))) {
      const name=definition.moduleId;
      withModuleBuildLock(root,name,platform,()=>{
        invalidateModuleBuildReceipt(root,name,platform);
        const before=captureModuleBuildInputs(root,name,platform);
        const out=prepareModuleBuildOutput(root,name,platform);
        const result=spawnSync(process.execPath,[
          'node_modules/@react-native-community/cli/build/bin.js','bundle','--platform',platform,'--dev','false',
          '--bundle-output',path.join(out,'index.bundle'),'--assets-dest',out,
        ],{cwd:path.join(root,'apps/mobile'),env:{...process.env,FOUNDATION_MODULE:name},stdio:'inherit'});
        if(result.error || result.status!==0) throw Error(`Module bundle failed (${result.signal || result.status || result.error?.code || 'unknown'}); no build receipt published`);
        const receipt=recordSuccessfulModuleBuild(root,name,platform,before);
        console.log(platform,name,'build receipt',receipt.buildId);
      });
    }
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {buildModules();}catch(error){console.error(error.message);process.exitCode=1;}
}
