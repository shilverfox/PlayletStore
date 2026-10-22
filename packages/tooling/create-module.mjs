#!/usr/bin/env node
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {projectRoot, MODULE_DEFINITION, plainPath, readModuleDefinitions, validateModuleDefinition} from './module-definitions.mjs';

export function createModule({root=projectRoot,moduleId,directory=moduleId,moduleVersion='0.1.0'} = {}) {
  if (typeof root !== 'string' || typeof directory !== 'string' || !/^[a-z][a-z0-9_-]{1,63}$/.test(directory)) throw Error('Invalid module destination');
  root=path.resolve(root);const parent=path.join(root,'modules');plainPath(parent,true);
  const existing=readModuleDefinitions(root);
  if (existing.some((m) => m.moduleId===moduleId)) throw Error('Module identity already exists');
  const definition=validateModuleDefinition({schemaVersion:1,moduleId,moduleVersion,entry:'index.tsx',platforms:['android','ios'],runtimeIdentity:moduleId+':v1',sdkVersionRange:'*',sdkCapabilities:[],routes:['App'],dependencies:{}});
  const target=path.join(parent,directory);
  const absent=() => {
    if (readdirSync(parent).some((name) => name.normalize('NFC').toLowerCase()===directory.normalize('NFC').toLowerCase())) throw Error('Module destination already exists');
    try {lstatSync(target);throw Error('Module destination already exists');}catch(error){if(error.code!=='ENOENT')throw error;}
  };
  absent();
  // Copy only the reviewed sample; no remote downloads, auth or Host changes.
  const sample=path.join(root,'packages/foundation-ui/assets/foundation-sample.png');plainPath(sample);const image=readFileSync(sample);
  if (createHash('sha256').update(image).digest('hex')!=='30f4aec4ebc53ee890bf19b9cd05ff1d0433a91e3e8b39d186d1cff10c5302ff') throw Error('Invalid sample PNG');
  const staging=mkdtempSync(path.join(parent,'.module-create-'));
  try {
    writeFileSync(path.join(staging,MODULE_DEFINITION),JSON.stringify(definition,null,2)+'\n',{flag:'wx'});
    mkdirSync(path.join(staging,'assets'));
    writeFileSync(path.join(staging,'assets/sample.png'),image,{flag:'wx'});
    writeFileSync(path.join(staging,'index.tsx'),`import React from 'react';
import {Image, Text, View} from 'react-native';
export const foundationModuleIdentity = ${JSON.stringify(definition.runtimeIdentity)};
export default function ModuleApp({onFoundationReady}: {onFoundationReady?: (identity: string) => void}) {
  React.useEffect(() => {onFoundationReady?.(foundationModuleIdentity);}, [onFoundationReady]);
  return <View accessibilityLabel=${JSON.stringify(moduleId)}>
    <Text>${moduleId} module</Text>
    <Text style={{fontFamily: 'StintUltraCondensed-Regular'}}>Foundation ABC 012345</Text>
    <Image accessibilityLabel="Local sample" source={require('./assets/sample.png')} style={{width:48,height:48}} />
  </View>;
}
`,{flag:'wx'});
    writeFileSync(path.join(staging,'README.md'),`# ${moduleId}

Generated Android/iOS Re.Pack module. Edit foundation-module.json for version, routes and required SDK capabilities. The Latin font sample uses the host's registered StintUltraCondensed font; it does not install a font or claim CJK coverage. PNG is a local bundled asset.

First install the locked dependencies and prepare the actual native codegen/host baseline for each selected platform. Missing native generated inputs block the build; this tool does not invent a runtime baseline. Successful builds publish local build receipts outside the artifact inventory. Changes to the descriptor, local imports/assets, runtime/configuration or output require a rebuild.

From the project root:

\x60\x60\x60sh
npm run modules:build -- --module ${moduleId}
npm run modules:check -- --module ${moduleId}
npm run modules:manifest -- --module ${moduleId}
npm run modules:verify -- --module ${moduleId}
\x60\x60\x60

Build output is artifacts/modules/{android,ios}/${moduleId}. Host remotes, trust, site registration, signing and deployment remain explicit. A module descriptor does not authorize runtime loading. Default host compatibility verification has no other installed modules; declared module dependencies require a separately verified host/combination.

Harmony uses the separate Metro/RNOH adapter; these Federation outputs do not support Harmony. Production native acceptance, signing, upload and device execution require the existing release gates.
`,{flag:'wx'});
    plainPath(parent,true);absent();renameSync(staging,target);
    return {moduleId,directory:target,platforms:definition.platforms,hostRegistrationChanged:false};
  } finally {if (existsSync(staging))rmSync(staging,{recursive:true,force:true});}
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const options={};const keys={'--project':'root','--id':'moduleId','--directory':'directory','--version':'moduleVersion'};
    const args=process.argv.slice(2);
    for(let i=0;i<args.length;i+=2){const key=keys[args[i]],value=args[i+1];if(!key||!value||key in options)throw Error('Usage: create-module --id module_id [--project path] [--directory name] [--version 0.1.0]');options[key]=value;}
    console.log(JSON.stringify(createModule(options),null,2));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
