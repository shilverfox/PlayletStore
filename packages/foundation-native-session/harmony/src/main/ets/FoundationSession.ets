import { UITurboModule } from '@rnoh/react-native-openharmony';
import { SessionService,NativeSessionOwner,SessionCapabilities } from './SessionService';
import { ProtocolInput,AttachInput,ExecuteInput,InspectInput,PublicSession,SessionReply,SessionReceipt,requireSession } from './SessionProtocol';
export class FoundationSession extends UITurboModule {
 private readonly owner=new NativeSessionOwner();
 private service():SessionService{requireSession(!this.owner.closed,'Session disposed');return SessionService.current();}
 async getCapabilities(input:ProtocolInput):Promise<SessionCapabilities>{const r=await this.service().capabilities(this.owner,input);requireSession(!this.owner.closed,'Session disposed');return r;}
 async attach(input:AttachInput):Promise<PublicSession>{const r=await this.service().attach(this.owner,input);requireSession(!this.owner.closed,'Session disposed');return r;}
 async execute(input:ExecuteInput):Promise<SessionReply>{const r=await this.service().execute(this.owner,input);requireSession(!this.owner.closed,'Session disposed');return r;}
 async inspect(input:InspectInput):Promise<SessionReceipt>{const r=await this.service().inspect(this.owner,input);requireSession(!this.owner.closed,'Session disposed');return r;}
 override __onDestroy__():void{this.owner.closed=true;}
}
