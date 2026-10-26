import { FoundationDebugIdentityService,DebugIdentityInput,CapabilityInput } from './FoundationDebugIdentityService';
import { DebugOwner } from './FoundationDebugIdentityFiles';
import { UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationError } from './FoundationNetwork';
import { InternalModuleRegistry } from './InternalModuleRegistry';
interface Owner { moduleId: string; sessionId: string; }
interface ScanInput extends Owner { requestId: string; }
interface Capabilities { internalHost: boolean; scan: boolean; reload: boolean; cameraPermission: string; }
interface ReloadAck { accepted: boolean; }
/** Stable lifecycle hook; production has no installed scanner callback. */
export class ScanSession {
  static finish(text?: string, code: string = 'E_CANCELLED'): boolean { return InternalModuleRegistry.finishScan(text, code); }
}
/** Production keeps the bridge name and rejects debug operations explicitly. */
export class FoundationDebug extends UITurboModule {
  private readonly identities:FoundationDebugIdentityService;
  constructor(ctx:UITurboModuleContext){super(ctx);this.identities=new FoundationDebugIdentityService(ctx,this.identityInternal(),async(owner:DebugOwner):Promise<void>=>this.cancelIdentityOwner(owner));}
  protected identityInternal():boolean{return false;}
  protected async cancelIdentityOwner(_owner:DebugOwner):Promise<void>{}
  async getIdentityCapabilities(input:CapabilityInput):Promise<Object>{return this.identities.capabilities(input);}
  async prepareIdentity(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('prepareIdentity',input);}
  async registerIdentitySession(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('registerIdentitySession',input);}
  async registerIdentityStage(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('registerIdentityStage',input);}
  async registerIdentityRepair(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('registerIdentityRepair',input);}
  async registerIdentityHandoff(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('registerIdentityHandoff',input);}
  async consumeIdentityHandoff(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('consumeIdentityHandoff',input);}
  async clearIdentityHandoff(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('clearIdentityHandoff',input);}
  async markIdentityExecuting(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('markIdentityExecuting',input);}
  async beginIdentityCleanup(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('beginIdentityCleanup',input);}
  async completeIdentityCleanup(input:DebugIdentityInput):Promise<Object>{return this.identities.operate('completeIdentityCleanup',input);}
  async getCapabilities(): Promise<Capabilities> { return {internalHost:false,scan:false,reload:false,cameraPermission:'denied'}; }
  async scan(_input: ScanInput): Promise<string> { throw new FoundationError('E_NOT_INTERNAL','Internal host disabled'); }
  async cancel(_input: ScanInput): Promise<boolean> { throw new FoundationError('E_NOT_INTERNAL','Internal host disabled'); }
  async cancelScope(_owner: Owner): Promise<number> { throw new FoundationError('E_NOT_INTERNAL','Internal host disabled'); }
  async reload(_input: ScanInput): Promise<ReloadAck> { throw new FoundationError('E_NOT_INTERNAL','Internal host disabled'); }
}
