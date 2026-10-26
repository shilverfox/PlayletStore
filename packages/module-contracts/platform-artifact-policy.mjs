/** Publication/execution policy, separate from immutable historical decoding.
 * Call only after the existing general manifest/path validator succeeds.
 * Harmony native releasePath counts JS characters; its ASCII subset makes the
 * 512-character bound equal to a 512-byte UTF-8 bound. Keep native gate intact.
 */
export function assertPlatformArtifactPaths(manifest) {
  if (!['android', 'ios', 'harmony'].includes(manifest.platform))
    throw Error('Unsupported artifact platform');
  if (manifest.platform !== 'harmony') return;
  for (const file of [manifest.entry, manifest.federationManifest, ...manifest.files.map(f => f.path)].filter(file => file !== undefined)) {
    if (typeof file !== 'string' || file.length < 1 || file.length > 512 || file.split('/').length > 32 || !file.split('/').every(part => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) && part !== '.' && part !== '..'))
      throw Error(`Unsupported Harmony artifact path: ${file}`);
  }
}
