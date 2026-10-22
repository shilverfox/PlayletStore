/** Capture first-party native methods before untrusted module code runs. Not a JS sandbox. */
export interface HarmonyStateSealBinding {
  seal(scope: string, payload: string): Promise<string>;
  verifySeal(scope: string, payload: string, tag: string): Promise<boolean>;
}
export function captureHarmonyStateSeal(native: HarmonyStateSealBinding): Readonly<HarmonyStateSealBinding> {
  if (typeof native?.seal !== 'function' || typeof native?.verifySeal !== 'function') throw Error('Native state authentication unavailable');
  const seal = native.seal.bind(native), verifySeal = native.verifySeal.bind(native);
  return Object.freeze({seal, verifySeal});
}
