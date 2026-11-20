/** Source3 control requests identify the actual installed binary. Legacy
 * fixture runtimeIds are only a Source2 configuration field, not a new hash
 * embedded in the source inputs from which that same hash is computed. */
export function selectControlRuntimeId(input: {
  installedRuntime?: boolean;
  platform: 'android' | 'ios';
  runtimeId: string;
  runtimeIds?: Readonly<Record<'android' | 'ios', string>>;
}): string {
  if (input.installedRuntime === true) {
    if (
      !new RegExp(`^${input.platform}:sha256:[a-f0-9]{64}$`).test(
        input.runtimeId,
      )
    )
      throw new Error('host-control-installed-runtime-required');
    return input.runtimeId;
  }
  if (
    !input.runtimeId ||
    input.runtimeIds?.[input.platform] !== input.runtimeId
  )
    throw new Error('host-control-runtime-mismatch');
  return input.runtimeId;
}
