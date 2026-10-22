import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {canonicalJson,validateArtifactDirectory,FOUNDATION_MANIFEST_FILENAME} from '../module-contracts/artifact-manifest.mjs';
import {selectModules,projectRoot,plainPath} from './module-definitions.mjs';
import {verifyModuleBuildReceipt,withModuleBuildLock} from './module-build-receipt.mjs';

export function checkModuleManifests(argv=process.argv.slice(2),root=projectRoot) {
  const selection=selectModules(argv,root);
  for(const platform of selection.platforms)
    for(const {moduleId:name} of selection.modules.filter(m=>m.platforms.includes(platform))) {
      withModuleBuildLock(root,name,platform,()=>{
        const {receipt,baseline,definition}=verifyModuleBuildReceipt(root,name,platform);
        const host={...baseline,runtimeScope:baseline.scope,sdkVersion:'0.1.0',sdkCapabilities:[],modules:{}};
        const output=path.join(root,'artifacts/modules',platform,name),file=path.join(output,FOUNDATION_MANIFEST_FILENAME);plainPath(file);
        const manifest=JSON.parse(readFileSync(file,'utf8'));
        for(const [key,value] of Object.entries(definition.metadata))
          if(canonicalJson(manifest[key])!==canonicalJson(value)) throw Error('Manifest metadata differs from module descriptor; rebuild required');
        if(manifest.buildId!==receipt.buildId) throw Error('Manifest buildId differs from verified build receipt');
        console.log(validateArtifactDirectory(output,manifest,host));
      });
    }
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {checkModuleManifests();}catch(error){console.error(error.message);process.exitCode=1;}
}
