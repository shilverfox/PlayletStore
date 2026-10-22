import { NativePolicyCrypto } from './HarmonyReleaseAdmission';
import { ReleaseCombo, ReleaseConfig, ReleaseHost, ReleaseLayout, ReleaseManifest, releaseCanonical, releasePath, validateReleaseLayout } from './HarmonyReleasePlan';
/** Content verification only. Existing CachedCombo signatures do not authorize
 * channel/generation/TTL, a native owner, draw evidence, or any Boot commit. */
interface ContentHost extends ReleaseHost {platform:string;engineId:string;bundleFormat:string;runtimeScope:string;sdkVersion:string;sdkCapabilities:string[];osApi?:number;modules?:Record<string,string>;}
interface ContentSignature {algorithm:string;keyId:string;value:string;}
interface ContentManifest extends ReleaseManifest {schemaVersion:number;buildId:string;platform:string;engineId:string;runtimeScope:string;sdkVersionRange:string;sdkCapabilities:string[];routes:string[];dependencies:Record<string,string>;osApiRange?:ContentApiRange;federationManifest?:string;}
interface ContentApiRange {min:number;max?:number;}
interface ContentVariant {runtimeId:string;host:ContentHost;artifacts:Record<string,string>;}
interface ContentSpec {schemaVersion:number;buildSource:string;variants:Record<string,ContentVariant>;}
interface ReleaseSignaturePayload {schemaVersion:number;appId:string;environment:string;releaseId:string;spec:ContentSpec;}
interface ContentCombo extends ReleaseCombo {schemaVersion:number;spec:ContentSpec;releaseSignature:ContentSignature;}
interface JsonBudget {nodes:number;}
function exact(value:Object,required:string[],optional:string[]=[]):void {
 if(!value||typeof value!=='object'||Array.isArray(value)||required.some((k:string)=>!Object.keys(value).includes(k))||Object.keys(value).some((k:string)=>!required.includes(k)&&!optional.includes(k)))throw new Error('E_SIGNED_CONTENT_SCHEMA');
}
function text(value:string,max:number=1024):void {if(typeof value!=='string'||!value||value.length>max||value.trim()!==value||/[\x00-\x1f]/.test(value))throw new Error('E_SIGNED_CONTENT_TEXT');}
function identifier(value:string):void {if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)||['__proto__','prototype','constructor'].includes(value))throw new Error('E_SIGNED_CONTENT_ID');}
function integer(value:number,min:number=0):void {if(!Number.isSafeInteger(value)||value<min)throw new Error('E_SIGNED_CONTENT_NUMBER');}
function hex(value:string):void {if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))throw new Error('E_SIGNED_CONTENT_DIGEST');}
function version(value:string):number[] {if(typeof value!=='string'||!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)||value.length>64)throw new Error('E_SIGNED_CONTENT_VERSION');const parts=value.split('.').map((v:string)=>Number(v));parts.forEach((v:number)=>integer(v));return parts;}
function compare(a:string,b:string):number {const av=version(a),bv=version(b);for(let i=0;i<3;i++)if(av[i]!==bv[i])return av[i]<bv[i]?-1:1;return 0;}
function unique(values:string[],max:number=128):void {if(!Array.isArray(values)||values.length>max||new Set(values).size!==values.length)throw new Error('E_SIGNED_CONTENT_LIST');values.forEach((v:string)=>text(v,128));}
function runtime(value:string,platform:string):void {if(!['android','ios','harmony'].includes(platform)||typeof value!=='string'||!new RegExp('^'+platform+':sha256:[a-f0-9]{64}$').test(value))throw new Error('E_SIGNED_CONTENT_RUNTIME');}
function moduleMap(map:Record<string,string>,versions:boolean):void {if(!map||typeof map!=='object'||Array.isArray(map)||Object.keys(map).length>256)throw new Error('E_SIGNED_CONTENT_MODULES');for(const id of Object.keys(map)){identifier(id);if(versions)version(map[id]);else if(typeof map[id]!=='string'||!/^sha256:[a-f0-9]{64}$/.test(map[id]))throw new Error('E_SIGNED_CONTENT_ARTIFACT_ID');}}
function hostShape(host:ContentHost,platform:string):void {
 exact(host,['platform','runtimeId','engineId','bundleFormat','runtimeScope','basePackageFingerprint','sdkVersion','sdkCapabilities'],['osApi','modules']);
 if(host.platform!==platform||!['android','ios','harmony'].includes(platform)||host.runtimeScope!=='build-inputs'||!['metro-js','repack-federation-js','hermes-bytecode'].includes(host.bundleFormat))throw new Error('E_SIGNED_CONTENT_HOST');
 runtime(host.runtimeId,platform);text(host.engineId);hex(host.basePackageFingerprint);version(host.sdkVersion);unique(host.sdkCapabilities);if(host.osApi!==undefined)integer(host.osApi);if(host.modules!==undefined)moduleMap(host.modules,true);
}
/** Reject non-JSON numbers/undefined/cycles before canonicalization can erase
 * them. Production values came from bounded native JSON files, not JS classes. */
function jsonShape(value:Object|null,depth:number,budget:JsonBudget):void {
 if(depth>32||++budget.nodes>20000)throw new Error('E_SIGNED_CONTENT_BUDGET');if(value===null)return;
 if(typeof value==='number'){if(!Number.isFinite(value as number))throw new Error('E_SIGNED_CONTENT_JSON');return;}
 if(typeof value==='string'||typeof value==='boolean')return;
 if(Array.isArray(value)){if(value.length>4096)throw new Error('E_SIGNED_CONTENT_BUDGET');for(const child of value as Object[])jsonShape(child,depth+1,budget);return;}
 if(typeof value!=='object')throw new Error('E_SIGNED_CONTENT_JSON');
 const record=value as Record<string,Object>;if(Object.keys(record).length>4096)throw new Error('E_SIGNED_CONTENT_BUDGET');for(const key of Object.keys(record)){if(['__proto__','prototype','constructor'].includes(key))throw new Error('E_SIGNED_CONTENT_JSON');jsonShape(record[key],depth+1,budget);}
}
function snapshot(value:Object):string {jsonShape(value,0,{nodes:0});const data=releaseCanonical(value);if(data.length>1048576)throw new Error('E_SIGNED_CONTENT_BYTES');let bytes=0;for(let i=0;i<data.length;i++){const c=data.charCodeAt(i);if(c>=0xd800&&c<=0xdbff){const low=data.charCodeAt(++i);if(!(low>=0xdc00&&low<=0xdfff))throw new Error('E_SIGNED_CONTENT_UTF8');bytes+=4;}else if(c>=0xdc00&&c<=0xdfff)throw new Error('E_SIGNED_CONTENT_UTF8');else bytes+=c<128?1:c<2048?2:3;if(bytes>1048576)throw new Error('E_SIGNED_CONTENT_BYTES');}return data;}
function sdkRange(sdk:string,range:string):void {
 version(sdk);text(range,256);if(range==='*')return;
 if(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(range)){if(compare(sdk,range)!==0)throw new Error('E_SIGNED_CONTENT_SDK');return;}
 if(range[0]==='^'||range[0]==='~'){
  const base=range.slice(1),v=version(base);let upper:string;
  if(range[0]==='~')upper=v[0]+'.'+(v[1]+1)+'.0';else if(v[0]>0)upper=(v[0]+1)+'.0.0';else if(v[1]>0)upper='0.'+(v[1]+1)+'.0';else upper='0.0.'+(v[2]+1);
  if(compare(sdk,base)<0||compare(sdk,upper)>=0)throw new Error('E_SIGNED_CONTENT_SDK');return;
 }
 const terms=range.split(' ');if(!terms.length||terms.length>16)throw new Error('E_SIGNED_CONTENT_SDK');for(const term of terms){const match=/^(>=|>|<=|<|=)(\d+\.\d+\.\d+)$/.exec(term);if(!match)throw new Error('E_SIGNED_CONTENT_SDK');const diff=compare(sdk,match[2]);if(!(match[1]==='='?diff===0:match[1]==='>='?diff>=0:match[1]==='>'?diff>0:match[1]==='<='?diff<=0:diff<0))throw new Error('E_SIGNED_CONTENT_SDK');}
}
function signatureShape(signature:ContentSignature,keys:Record<string,string>):string {
 exact(signature,['algorithm','keyId','value']);identifier(signature.keyId);
 if(signature.algorithm!=='ecdsa-p256-sha256'||!Object.keys(keys).includes(signature.keyId)||typeof signature.value!=='string'||signature.value.length>128||!/^[A-Za-z0-9+/]+={0,2}$/.test(signature.value))throw new Error('E_SIGNED_CONTENT_SIGNATURE');return keys[signature.keyId];
}
function keysShape(keys:Record<string,string>):void {if(!keys||typeof keys!=='object'||Array.isArray(keys)||Object.keys(keys).length<1||Object.keys(keys).length>16)throw new Error('E_SIGNED_CONTENT_KEYS');for(const key of Object.keys(keys)){identifier(key);text(keys[key],4096);}}
function manifestShape(m:ContentManifest,host:ContentHost,modules:Record<string,string>,actualOsApi:number):void {
 exact(m,['schemaVersion','moduleId','moduleVersion','buildId','platform','engineId','bundleFormat','runtimeId','runtimeScope','basePackageFingerprint','sdkVersionRange','sdkCapabilities','routes','entry','dependencies','files','artifactId'],['federationManifest','osApiRange']);
 if(m.schemaVersion!==1)throw new Error('E_SIGNED_CONTENT_MANIFEST');identifier(m.moduleId);identifier(m.buildId);version(m.moduleVersion);runtime(m.runtimeId,m.platform);hex(m.basePackageFingerprint);
 for(const key of ['platform','engineId','bundleFormat','runtimeId','runtimeScope','basePackageFingerprint'])if((m as Object as Record<string,Object>)[key]!==((host as Object)as Record<string,Object>)[key])throw new Error('E_SIGNED_CONTENT_HOST');
 if(m.bundleFormat!=='metro-js')throw new Error('E_SIGNED_CONTENT_FORMAT');sdkRange(host.sdkVersion,m.sdkVersionRange);unique(m.sdkCapabilities);unique(m.routes);if(m.sdkCapabilities.some((cap:string)=>!host.sdkCapabilities.includes(cap)))throw new Error('E_SIGNED_CONTENT_CAPABILITY');
 moduleMap(m.dependencies,true);for(const dep of Object.keys(m.dependencies))if(dep===m.moduleId||modules[dep]!==m.dependencies[dep])throw new Error('E_SIGNED_CONTENT_DEPENDENCY');
 if(m.osApiRange!==undefined){exact(m.osApiRange,['min'],['max']);integer(m.osApiRange.min,1);if(m.osApiRange.max!==undefined){integer(m.osApiRange.max,m.osApiRange.min);}if(actualOsApi<m.osApiRange.min||(m.osApiRange.max!==undefined&&actualOsApi>m.osApiRange.max))throw new Error('E_SIGNED_CONTENT_OS_API');}
 releasePath(m.entry);if(m.federationManifest!==undefined)releasePath(m.federationManifest);
 if(!Array.isArray(m.files)||m.files.length<1||m.files.length>2048)throw new Error('E_SIGNED_CONTENT_INVENTORY');const paths:string[]=[];let bytes=0;
 for(const file of m.files){exact(file,['path','size','sha256']);releasePath(file.path);integer(file.size);hex(file.sha256);if(file.size>536870912||file.path==='foundation-manifest.json'||paths.some((p:string)=>p===file.path||p.startsWith(file.path+'/')||file.path.startsWith(p+'/')))throw new Error('E_SIGNED_CONTENT_INVENTORY');paths.push(file.path);bytes+=file.size;}
 if(bytes>536870912||!paths.includes(m.entry)||(m.federationManifest!==undefined&&!paths.includes(m.federationManifest))||!/^sha256:[a-f0-9]{64}$/.test(m.artifactId))throw new Error('E_SIGNED_CONTENT_INVENTORY');
}
/** Native-only content revalidation. No TM/public JS method and no health sink.
 * All mutable producer input is captured before the first await; every crypto
 * completion rechecks the exact native Realm closure supplied by the consumer. */
export async function verifySignedReleaseContent(combo:ReleaseCombo,config:ReleaseConfig,layout:ReleaseLayout,actualOsApi:number,crypto:NativePolicyCrypto,assertLive:()=>void):Promise<ReleaseCombo> {
 assertLive();const captured=JSON.parse(snapshot(combo))as ContentCombo,c=JSON.parse(snapshot(config))as ReleaseConfig,l=JSON.parse(snapshot(layout))as ReleaseLayout;
 validateReleaseLayout(l);integer(actualOsApi,1);assertLive();exact(c.scope,['appId','environment','channel']);identifier(c.scope.appId);identifier(c.scope.channel);if(!['development','staging','production'].includes(c.scope.environment))throw new Error('E_SIGNED_CONTENT_SCOPE');
 const host=c.host as ContentHost;hostShape(host,'harmony');keysShape(c.releasePublicKeys);keysShape(c.artifactPublicKeys);
 exact(captured,['schemaVersion','appId','environment','channel','generation','releaseId','platform','runtimeId','spec','releaseSignature','artifacts']);
 if(captured.schemaVersion!==1||captured.appId!==c.scope.appId||captured.environment!==c.scope.environment||captured.channel!==c.scope.channel||captured.platform!=='harmony'||captured.runtimeId!==host.runtimeId||!/^r-[a-f0-9]{64}$/.test(captured.releaseId))throw new Error('E_SIGNED_CONTENT_SCOPE');integer(captured.generation,1);
 const spec=captured.spec;exact(spec,['schemaVersion','buildSource','variants']);if(spec.schemaVersion!==1)throw new Error('E_SIGNED_CONTENT_SPEC');text(spec.buildSource);
 if(!spec.variants||typeof spec.variants!=='object'||Array.isArray(spec.variants)||Object.keys(spec.variants).length<1||Object.keys(spec.variants).some((platform:string)=>!['android','ios','harmony'].includes(platform)))throw new Error('E_SIGNED_CONTENT_SPEC');
 for(const platform of Object.keys(spec.variants)){const variant=spec.variants[platform];exact(variant,['runtimeId','host','artifacts']);hostShape(variant.host,platform);if(variant.runtimeId!==variant.host.runtimeId)throw new Error('E_SIGNED_CONTENT_RUNTIME');moduleMap(variant.artifacts,false);if(!Object.keys(variant.artifacts).length)throw new Error('E_SIGNED_CONTENT_ARTIFACT_SET');}
 const variant=spec.variants['harmony'];if(!variant||variant.runtimeId!==host.runtimeId)throw new Error('E_SIGNED_CONTENT_RUNTIME');for(const key of ['engineId','bundleFormat','basePackageFingerprint','sdkVersion'])if(((variant.host as Object)as Record<string,Object>)[key]!==((host as Object)as Record<string,Object>)[key])throw new Error('E_SIGNED_CONTENT_HOST');if(variant.host.sdkCapabilities.some((cap:string)=>!host.sdkCapabilities.includes(cap)))throw new Error('E_SIGNED_CONTENT_CAPABILITY');
 const digest=await crypto.sha256(releaseCanonical(spec));assertLive();hex(digest);if('r-'+digest!==captured.releaseId)throw new Error('E_SIGNED_CONTENT_RELEASE_ID');
 const releaseKey=signatureShape(captured.releaseSignature,c.releasePublicKeys);const releasePayload:ReleaseSignaturePayload={schemaVersion:1,appId:c.scope.appId,environment:c.scope.environment,releaseId:captured.releaseId,spec};
 if(await crypto.verify({algorithm:captured.releaseSignature.algorithm,payload:releaseCanonical(releasePayload),signature:captured.releaseSignature.value,publicKey:releaseKey})!==true){assertLive();throw new Error('E_SIGNED_CONTENT_RELEASE_SIGNATURE');}assertLive();
 if(!Array.isArray(captured.artifacts)||captured.artifacts.length!==Object.keys(variant.artifacts).length||captured.artifacts.length!==l.modules.length)throw new Error('E_SIGNED_CONTENT_ARTIFACT_SET');
 const modules:Record<string,string>={},seen:Record<string,ContentManifest>={};for(const a of captured.artifacts){exact(a,['manifest','signature']);const m=a.manifest as ContentManifest;identifier(m.moduleId);if(Object.keys(modules).includes(m.moduleId)||variant.artifacts[m.moduleId]!==m.artifactId)throw new Error('E_SIGNED_CONTENT_ARTIFACT_SET');version(m.moduleVersion);modules[m.moduleId]=m.moduleVersion;}
 for(const a of captured.artifacts){const m=a.manifest as ContentManifest;manifestShape(m,host,modules,actualOsApi);const part=l.modules.find((part)=>part.moduleId===m.moduleId);if(!part||m.entry!==part.entry||![part.entry,part.imagePath,part.fontPath].every((path:string)=>m.files.some((file)=>file.path===path))||m.files.some((file)=>file.path.endsWith('.js')&&file.path!==part.entry)||releaseCanonical(Object.keys(m.dependencies).sort())!==releaseCanonical(part.dependsOn.slice().sort()))throw new Error('E_SIGNED_CONTENT_LAYOUT');
  const unsigned:Record<string,Object>={};for(const key of Object.keys(m))if(key!=='artifactId')unsigned[key]=((m as Object)as Record<string,Object>)[key];const id=await crypto.sha256(releaseCanonical(unsigned));assertLive();hex(id);if('sha256:'+id!==m.artifactId)throw new Error('E_SIGNED_CONTENT_ARTIFACT_ID');
  const signature=a.signature as ContentSignature,key=signatureShape(signature,c.artifactPublicKeys);if(await crypto.verify({algorithm:signature.algorithm,payload:releaseCanonical(m),signature:signature.value,publicKey:key})!==true){assertLive();throw new Error('E_SIGNED_CONTENT_ARTIFACT_SIGNATURE');}assertLive();seen[m.moduleId]=m;
 }
 // The native code-owned layout and signed dependency versions must agree;
 // neither standalone content checks nor the prior selector waive this order.
 const done:string[]=[];for(const part of l.modules){if(!seen[part.moduleId]||Object.keys(seen[part.moduleId].dependencies).some((id:string)=>!done.includes(id)))throw new Error('E_SIGNED_CONTENT_DEPENDENCY');done.push(part.moduleId);}
 assertLive();return captured;
}
