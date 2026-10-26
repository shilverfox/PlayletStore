import { UITurboModule, RNInstance } from '@rnoh/react-native-openharmony';
import { FoundationError } from './FoundationNetwork';
import { LocalPlan } from './HarmonyBundlePlan';
import { ModuleResourceRequest, ModuleResourceReceipt } from './HarmonyModuleResources';
interface Ack { accepted: boolean; }
interface Health { namespace: string; artifactId: string; launchGeneration: number; }
interface Status { namespace: string | null; artifactId: string | null; loaded: boolean; launchGeneration: number | null; }
interface ResourceCapabilities {schemaVersion:number;completeInventory:boolean;images:boolean;fonts:boolean;verifiedInstallerRequired:boolean;internalOnly:boolean;maxConcurrent:number;maxFontsPerRealm:number;maxFontsPerProcess:number;}
/** Stable production adapter. Local debug plans are absent from production. */
export class FoundationBundleRuntime extends UITurboModule {
  async openModules(): Promise<void> { throw new FoundationError('E_NOT_INTERNAL','Internal host required'); }
  async prepare(_plan: LocalPlan): Promise<Ack> { throw new FoundationError('E_NOT_INTERNAL','Internal host required'); }
  static async loadFresh(_instance: RNInstance): Promise<boolean> { return false; }
  async getResourceCapabilities(): Promise<ResourceCapabilities> { throw new FoundationError('E_NOT_INTERNAL','Internal host required'); }
  async resolveResource(_input: ModuleResourceRequest): Promise<ModuleResourceReceipt> { throw new FoundationError('E_NOT_INTERNAL','Internal host required'); }
  async confirmHealthy(_input: Health): Promise<Ack> { throw new FoundationError('E_NOT_INTERNAL','Internal host required'); }
  async getStatus(): Promise<Status> { throw new FoundationError('E_NOT_INTERNAL','Internal host required'); }
  async exit(_namespace: string): Promise<Ack> { throw new FoundationError('E_NOT_INTERNAL','Internal host required'); }
}
