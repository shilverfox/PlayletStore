import fs from '@ohos.file.fs';
import { BusinessError } from '@kit.BasicServicesKit';
import { FoundationFiles } from '@foundation/native-files';
import { debugCheck } from './FoundationDebugIdentityStore';
export interface DebugOwner {moduleId:string;sessionId:string;}
export interface DebugRepair {journal:string;stage:string;target:string;quarantine:string;}
export interface DebugHandoff {link:string;digest:string;expiresAt:number;}
export interface DebugSession {debugSessionId:string;moduleId:string;namespace:string;owner:DebugOwner;creatorRealmId:string;executionRealmId:string|null;stages:string[];repairs:DebugRepair[];handoff:DebugHandoff|null;}
export interface DebugIdentity {installation:string;appId:string;environment:string;accountId:string|null;generation:number;}
export interface DebugRecord {identity:DebugIdentity;status:string;sessions:DebugSession[];}
export interface DebugEscrow {sourceIdentity:DebugIdentity;targetGeneration:number;restoreTicket:string;eligibleIdentity:DebugIdentity|null;debugSessionId:string;moduleId:string;namespace:string;link:string;digest:string;expiresAt:number;}
export interface DebugRegistry {schemaVersion:number;records:DebugRecord[];handoffEscrow:DebugEscrow|null;}
interface RepairJournal {schemaVersion:number;stage:string;target:string;quarantine:string;phase:string;}
function exists(path:string):boolean{try{const st=fs.lstatSync(path);debugCheck(!st.isSymbolicLink(),'E_DEBUG_MIGRATION_REQUIRED');return true;}catch(e){if((e as BusinessError).code===13900002)return false;throw e as Error;}}
/** Inventory is checked in full before deleting any exact registered path. The
 * caller holds ModuleStorage's same OS lock throughout Session authorization. */
export class FoundationDebugIdentityFiles {
 private readonly files:FoundationFiles;
 constructor(files:FoundationFiles){this.files=files;}
 async inventory(registry:DebugRegistry):Promise<boolean>{
  const sessions:DebugSession[]=[];for(const r of registry.records)if(r.status!=='completed')sessions.push(...r.sessions);
  let empty=true;
  for(const prefix of ['installed','pointers']){for(const owner of await this.files.listChildren(prefix+'/debug')){debugCheck(owner.isDirectory&&sessions.some((s:DebugSession)=>s.namespace.startsWith('debug/'+owner.name+'/')),'E_DEBUG_MIGRATION_REQUIRED');for(const module of await this.files.listChildren(prefix+'/debug/'+owner.name)){debugCheck(module.isDirectory&&sessions.some((s:DebugSession)=>s.namespace==='debug/'+owner.name+'/'+module.name),'E_DEBUG_MIGRATION_REQUIRED');this.tree(prefix+'/debug/'+owner.name+'/'+module.name,0);empty=false;}}}
  for(const area of ['staging','quarantine','journals'])for(const child of await this.files.listChildren(area)){const relevant=area==='staging'?child.name.startsWith('modules-debug-'):child.name.startsWith('debug-');if(!relevant)continue;const path=area+'/'+child.name;const stage=area==='staging'&&sessions.some((s:DebugSession)=>s.stages.includes(path));const quarantine=area==='quarantine'&&sessions.some((s:DebugSession)=>s.repairs.some((r:DebugRepair)=>r.quarantine===path));const repair=sessions.flatMap((s:DebugSession)=>s.repairs).find((r:DebugRepair)=>r.journal===path);debugCheck(stage||quarantine||repair!==undefined,'E_DEBUG_MIGRATION_REQUIRED');if(area==='journals'){debugCheck(!child.isDirectory&&repair!==undefined,'E_DEBUG_MIGRATION_REQUIRED');const raw=await this.files.readText(path);debugCheck(raw!==null,'E_DEBUG_MIGRATION_REQUIRED');const j=JSON.parse(raw!) as RepairJournal;debugCheck(Object.keys(j).sort().join(',')==='phase,quarantine,schemaVersion,stage,target'&&j.schemaVersion===1&&j.stage===repair!.stage&&j.target===repair!.target&&j.quarantine===repair!.quarantine&&['prepared','isolated','committed'].includes(j.phase),'E_DEBUG_MIGRATION_REQUIRED');}else debugCheck(child.isDirectory,'E_DEBUG_MIGRATION_REQUIRED');this.tree(path,0);empty=false;}
  return empty;
 }
 private tree(relative:string,depth:number):void{debugCheck(depth<=32,'E_DEBUG_MIGRATION_REQUIRED');const path=this.files.target(relative);if(!exists(path))return;const st=fs.lstatSync(path);if(st.isDirectory()){const children=fs.listFileSync(path);debugCheck(children.length<=10000,'E_DEBUG_MIGRATION_REQUIRED');for(const n of children)this.tree(relative+'/'+n,depth+1);}else debugCheck(st.isFile(),'E_DEBUG_MIGRATION_REQUIRED');}
 private remove(relative:string,depth:number):void{debugCheck(depth<=32);const path=this.files.target(relative);if(!exists(path))return;const st=fs.lstatSync(path);if(st.isDirectory()){for(const n of fs.listFileSync(path))this.remove(relative+'/'+n,depth+1);fs.rmdirSync(path);}else{debugCheck(st.isFile());fs.unlinkSync(path);}this.files.syncParent(path);}
 removeRecord(record:DebugRecord):void{const paths:string[]=[];for(const s of record.sessions){paths.push('installed/'+s.namespace,'pointers/'+s.namespace,...s.stages);for(const r of s.repairs)paths.push(r.journal,r.quarantine);}for(const p of paths)this.tree(p,0);for(const p of paths)this.remove(p,0);}
}
