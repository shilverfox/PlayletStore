import common from '@ohos.app.ability.common';
import { SessionService,SessionIdentity,SessionFence,SessionError,PublicSession,HarmonyLiteHost,FileLiteStoragePort,LiteAuthenticationProvider,LiteNetworkPort } from '@foundation/native-session';
import { FoundationImageIdentityProvider,FoundationImageIdentityAuthority } from '@foundation/native-image';
import { NativeSessionAccess,HttpSessionIdentity,HttpSessionFence } from '@foundation/native-http';
export interface HostLiteSessionOptions {
  readonly provider?: LiteAuthenticationProvider | null;
  readonly network?: LiteNetworkPort | null;
}
/** Native configuration and authority delegation only; no second Session store. */
export function initializeHostSession(context:common.UIAbilityContext,production:boolean):void{SessionService.initialize(context,production?'production':'development');}
export function initializeHostLiteSession(context:common.UIAbilityContext,options?:HostLiteSessionOptions):void{if(!HarmonyLiteHost.isInstalled()){HarmonyLiteHost.install({storage:new FileLiteStoragePort(context.filesDir+'/foundation-session-lite'),provider:options?.provider??null,network:options?.network??null});}}
export class HostSessionHttpAccess implements NativeSessionAccess {
 async assertAvailable():Promise<void>{await SessionService.current().assertAvailable();}
 private identity(value:HttpSessionIdentity):SessionIdentity{if(Object.keys(value).sort().join(',')!=='accountId,appId,environment,generation,installation')throw new SessionError('Invalid HTTP Session identity','E_INVALID_REQUEST');return {accountId:value.accountId,appId:value.appId,environment:value.environment,generation:value.generation,installation:value.installation};}
 private fence(value:HttpSessionFence):SessionFence{if(Object.keys(value).sort().join(',')!=='bootId,environment,generation,installation,realmId,revision')throw new SessionError('Invalid HTTP Session fence','E_INVALID_REQUEST');return {installation:value.installation,bootId:value.bootId,realmId:value.realmId,environment:value.environment,generation:value.generation,revision:value.revision};}
 async withFence<T>(identity:HttpSessionIdentity,fence:HttpSessionFence,authentication:string,work:(token:string|null)=>Promise<T>):Promise<T>{return SessionService.current().withFence<T>(this.identity(identity),this.fence(fence),authentication,work);}
 async retireIdentity(identity:HttpSessionIdentity,work:()=>Promise<void>):Promise<void>{return SessionService.current().retire(this.identity(identity),work);}
}

export class HostSessionImageIdentityAccess implements FoundationImageIdentityProvider {
 async withCurrentIdentity<T>(work:(identity:FoundationImageIdentityAuthority)=>Promise<T>):Promise<T>{const service=SessionService.current();return service.withIdentityContext<T>(async(state:PublicSession,_previous:PublicSession|null,_intent:string|null,_ticket:string|null):Promise<T>=>{const target:FoundationImageIdentityAuthority={appId:service.applicationId(),installation:state.fence.installation,environment:state.fence.environment,accountId:state.accountId,generation:state.fence.generation,phase:state.phase,cleanupPending:state.cleanupPending};return work(target);});}
}
