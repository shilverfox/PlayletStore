/** Latin diagnostic sample only. RNInstanceRegistry registers this map in both
 * ArkUI and the instance's C++ FontRegistry before its JS bundles are mounted. */
export function getDiagnosticFontResources(): Record<string, Resource> {
  return {
    'StintUltraCondensed-Regular': $rawfile('fonts/StintUltraCondensed-Regular.ttf')
  };
}
