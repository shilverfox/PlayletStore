import { RNOHPackage,UITurboModule,UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationSession } from './FoundationSession';
export class FoundationSessionPackage extends RNOHPackage {
 override getUITurboModuleFactoryByNameMap():Map<string,(ctx:UITurboModuleContext)=>UITurboModule|null>{return new Map<string,(ctx:UITurboModuleContext)=>UITurboModule|null>().set('FoundationSession',(ctx:UITurboModuleContext)=>new FoundationSession(ctx));}
}
