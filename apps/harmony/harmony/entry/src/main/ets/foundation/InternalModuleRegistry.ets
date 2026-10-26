import { UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import BuildProfile from 'BuildProfile';
import { FOUNDATION_INTERNAL_HOST } from './InternalBuild';
export type InternalModuleFactory = (ctx: UITurboModuleContext) => UITurboModule;
/** No production source imports an internal implementation. */
export class InternalModuleRegistry {
  private static factories: Map<string, InternalModuleFactory> = new Map();
  private static finish: ((text?: string, code?: string) => boolean) | undefined = undefined;
  static install(factories: Map<string, InternalModuleFactory>, finish: (text?: string, code?: string) => boolean): void {
    if (!BuildProfile.DEBUG || !FOUNDATION_INTERNAL_HOST) return;
    InternalModuleRegistry.factories = factories; InternalModuleRegistry.finish = finish;
  }
  static factory(name: string): InternalModuleFactory | undefined {
    if (!BuildProfile.DEBUG || !FOUNDATION_INTERNAL_HOST) return undefined;
    return InternalModuleRegistry.factories.get(name);
  }
  static finishScan(text?: string, code?: string): boolean {
    return InternalModuleRegistry.finish?.(text, code) ?? false;
  }
}
