export interface CacheEntry { name: string; bytes: number; createdAt: number; accessedAt: number; }
export interface CachePlan { remove: string[]; admitted: boolean; }
export function cacheBudget(isPrivate: boolean): number { return (isPrivate ? 64 : 128) * 1024 * 1024; }
export function cacheTtl(isPrivate: boolean): number { return (isPrivate ? 1 : 7) * 86400000; }
// Protected entries include active readers and another request's pending commit.
export function planCache(entries: CacheEntry[], protectedNames: string[], now: number, budget: number, ttl: number, incomingBytes: number): CachePlan {
  const remove: string[] = []; let retained = 0; const candidates: CacheEntry[] = [];
  for (const entry of entries) {
    const protectedEntry = protectedNames.includes(entry.name);
    const valid = Number.isSafeInteger(entry.bytes) && entry.bytes >= 0 && Number.isFinite(entry.createdAt) && Number.isFinite(entry.accessedAt) && entry.createdAt <= now && entry.accessedAt <= now;
    if (!protectedEntry && (!valid || now - entry.createdAt >= ttl)) { remove.push(entry.name); continue; }
    retained += valid ? entry.bytes : budget;
    if (!protectedEntry) candidates.push(entry);
  }
  candidates.sort((a: CacheEntry,b: CacheEntry): number => a.accessedAt - b.accessedAt || a.name.localeCompare(b.name));
  for (const entry of candidates) { if (retained + incomingBytes <= budget) break; remove.push(entry.name); retained -= entry.bytes; }
  return {remove,admitted: incomingBytes >= 0 && retained + incomingBytes <= budget};
}
