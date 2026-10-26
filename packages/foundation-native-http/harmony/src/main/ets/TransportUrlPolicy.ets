/** Scheme admission shared by native request/download/upload validation.
 * Preserve the default host's existing URL grammar; production requires TLS.
 * Redirect suppression, owner checks and transport errors remain at call sites.
 */
export function isFoundationTransportUrlAllowed(value: string, production: boolean): boolean {
  if (typeof value !== 'string') return false;
  if (production && !value.startsWith('https://')) return false;
  return /^https?:\/\/[^\s/@]+(?::\d+)?(?:[/?#]|$)/.test(value);
}
