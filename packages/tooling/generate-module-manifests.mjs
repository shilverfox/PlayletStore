import {writeFileSync,mkdirSync,openSync,closeSync,fsyncSync,renameSync,unlinkSync,constants} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createArtifactManifest,FOUNDATION_MANIFEST_FILENAME} from '../module-contracts/artifact-manifest.mjs';
import {selectModules,projectRoot,plainPath} from './module-definitions.mjs';
import {verifyModuleBuildReceipt,withModuleBuildLock} from './module-build-receipt.mjs';

function writeRuntimeBaseline(root,platform,baseline) {
  const directory=path.join(root,'artifacts/runtime');
  // The build lock already checks this parent chain; repeat before publishing.
  plainPath(directory,true);
  const file=path.join(directory,`${platform}.json`);
  const checkTarget=()=>{try {plainPath(file);}catch(error){if(error.code!=='ENOENT')throw error;}};
  checkTarget();
  const temporary=path.join(directory,`.${platform}.${randomUUID()}.tmp`);
  let fd;
  try {
    fd=openSync(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    writeFileSync(fd,JSON.stringify(baseline,null,2)+'\n');fsyncSync(fd);closeSync(fd);fd=undefined;
    plainPath(directory,true);checkTarget();
    renameSync(temporary,file);
    const parent=openSync(directory,constants.O_RDONLY|constants.O_NOFOLLOW);
    try {fsyncSync(parent);}finally{closeSync(parent);}
  } finally {
    if(fd!==undefined)closeSync(fd);
    try {unlinkSync(temporary);}catch(error){if(error.code!=='ENOENT')throw error;}
  }
}

export function generateModuleManifests(argv=process.argv.slice(2),root=projectRoot) {
  const selection=selectModules(argv,root);
  for(const platform of selection.platforms)
    for(const {moduleId:name} of selection.modules.filter(m=>m.platforms.includes(platform))) {
      withModuleBuildLock(root,name,platform,()=>{
        const {receipt,baseline,definition}=verifyModuleBuildReceipt(root,name,platform);
        // This is a declared build-input baseline, never a native-device acceptance claim.
        mkdirSync(path.join(root,'artifacts/runtime'),{recursive:true});plainPath(path.join(root,'artifacts/runtime'),true);
        writeRuntimeBaseline(root,platform,baseline);
        const output=path.join(root,'artifacts/modules',platform,name);
        const manifest=createArtifactManifest(output,{
          ...definition.metadata,buildId:receipt.buildId,
          platform,engineId:baseline.engineId,bundleFormat:baseline.bundleFormat,runtimeId:baseline.runtimeId,runtimeScope:baseline.scope,
          basePackageFingerprint:baseline.basePackageFingerprint,entry:`${name}.container.bundle`,federationManifest:'mf-manifest.json',
        });
        // Ignore only the generated foundation manifest in the receipt inventory.
        verifyModuleBuildReceipt(root,name,platform);
        writeFileSync(path.join(output,FOUNDATION_MANIFEST_FILENAME),JSON.stringify(manifest,null,2)+'\n');
        console.log(platform,name,manifest.artifactId);
      });
    }
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {generateModuleManifests();}catch(error){console.error(error.message);process.exitCode=1;}
}
