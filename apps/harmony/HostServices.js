import {NativeEventEmitter,TurboModuleRegistry} from 'react-native';
import {LifecycleCoordinator} from '../../packages/foundation-lifecycle/src/index.ts';
import {createAppInfoProvider} from '../../packages/foundation-app-info/src/index.ts';
/** runtimeId/capabilities must come from the compiled host policy, never downloaded module input. */
export function createHarmonyHostServices(trusted,observe) {
 const native=TurboModuleRegistry.getEnforcing('FoundationLifecycle');
 const lifecycle=new LifecycleCoordinator(native,new NativeEventEmitter(native));
 const unsubscribe=lifecycle.subscribe(observe);
 const appInfo=createAppInfoProvider(TurboModuleRegistry.getEnforcing('FoundationAppInfo'),trusted);
 return {lifecycle,appInfo,start:()=>lifecycle.start(),dispose:()=>{unsubscribe();lifecycle.dispose();}};
}
