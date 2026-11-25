/**
 * High-level per-user + epoch isolated KV store built for Session Lite business modules.
 * Guarantees zero cross-account leakage on account switch or logout.
 */
export type ScopedKVBackingStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
};

export function createMemoryKVBackingStore(): ScopedKVBackingStore {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    keys: () => [...map.keys()],
  };
}

export type ScopedKVIdentity = Readonly<{
  userId: string | null;
  epoch: number;
}>;

export type ScopedKV = Readonly<{
  get<T>(key: string): T | null;
  set<T>(key: string, value: T): boolean;
  remove(key: string): void;
  clearActiveScope(): void;
  clearUser(userId: string): void;
}>;

/**
 * Creates a lightweight per-user scoped KV facade bound to a live identity reader.
 * Anonymous sessions (userId === null) never persist to disk/backing store.
 */
export function createScopedKV(
  getIdentity: () => ScopedKVIdentity,
  backing: ScopedKVBackingStore = createMemoryKVBackingStore(),
  namespacePrefix = "fkv",
): ScopedKV {
  const fullKey = (userId: string, epoch: number, key: string) =>
    `${namespacePrefix}:${userId}:e${epoch}:${key}`;

  return Object.freeze({
    get<T>(key: string): T | null {
      const { userId, epoch } = getIdentity();
      if (!userId) return null;
      const raw = backing.getItem(fullKey(userId, epoch, key));
      if (raw === null) return null;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return null;
      }
    },
    set<T>(key: string, value: T): boolean {
      const { userId, epoch } = getIdentity();
      if (!userId) return false;
      backing.setItem(fullKey(userId, epoch, key), JSON.stringify(value));
      return true;
    },
    remove(key: string): void {
      const { userId, epoch } = getIdentity();
      if (!userId) return;
      backing.removeItem(fullKey(userId, epoch, key));
    },
    clearActiveScope(): void {
      const { userId, epoch } = getIdentity();
      if (!userId) return;
      const prefix = `${namespacePrefix}:${userId}:e${epoch}:`;
      for (const k of backing.keys()) {
        if (k.startsWith(prefix)) backing.removeItem(k);
      }
    },
    clearUser(userId: string): void {
      const prefix = `${namespacePrefix}:${userId}:`;
      for (const k of backing.keys()) {
        if (k.startsWith(prefix)) backing.removeItem(k);
      }
    },
  });
}
