import type { NativeConfigFiles } from '../../../../packages/foundation-config/src/native-storage.ts';
import type {
  NativeIntegrityBinding,
  NativeSecurityBinding,
} from '../../../../packages/foundation-security/src/index.ts';

import { z } from 'zod';

import { canonical } from '../../../../packages/foundation-config/src/index.ts';
import { NativeConfigStore } from '../../../../packages/foundation-config/src/native-storage.ts';
import {
  createNativeDigest,
  createNativeIntegrity,
  createSecureStore,
} from '../../../../packages/foundation-security/src/index.ts';

const FLOOR_LIMIT = 2048;
const floorSchema = z
  .object({
    installationId: z.string().regex(/^[\da-f]{32}$/),
    revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    schemaVersion: z.literal(1),
    scopeKey: z.string().regex(/^[\da-f]{64}$/),
    version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
type Floor = { revision: number; version: number };

/** Separate enrollment/floor/MAC domains; configuration retains its historical exact identities. */
export function createNativePolicyPersistence(
  files: NativeConfigFiles,
  security: NativeIntegrityBinding & NativeSecurityBinding,
  installationId: string,
  profile: 'app-upgrade' | 'configuration',
) {
  const digest = createNativeDigest(security);
  const secure = createSecureStore(
    security,
    profile === 'configuration'
      ? 'config-enrollment-v1'
      : 'app-upgrade-enrollment-v1',
  );
  const secureFloor = createSecureStore(
    security,
    profile === 'configuration'
      ? 'config-watermark-v1'
      : 'app-upgrade-watermark-v1',
  );
  const floorKey = (scopeKey: string, installationId: string) =>
    digest(
      canonical({
        domain:
          profile === 'configuration'
            ? 'foundation-config-watermark-v1'
            : 'foundation-app-upgrade-watermark-v1',
        installationId,
        scopeKey,
      }),
    );
  const readFloor = async (
    scopeKey: string,
    installationId: string,
  ): Promise<Floor | null> => {
    const raw = await secureFloor.read(
      await floorKey(scopeKey, installationId),
    );
    if (raw === null) return raw;
    if (raw.length > FLOOR_LIMIT) throw new Error('invalid-watermark');
    const parsed: unknown = JSON.parse(raw);
    const value = floorSchema.parse(parsed);
    if (value.scopeKey !== scopeKey || value.installationId !== installationId)
      throw new Error('watermark-scope');
    return { revision: value.revision, version: value.version };
  };

  const marker = (scopeKey: string, installationId: string) =>
    digest(
      canonical({
        domain:
          profile === 'configuration'
            ? 'foundation-config-enrollment-v1'
            : 'foundation-app-upgrade-enrollment-v1',
        installationId,
        scopeKey,
      }),
    );
  const integrityNamespace = async (scopeKey: string) =>
    profile === 'configuration'
      ? scopeKey
      : digest(
          canonical({
            domain: 'foundation-app-upgrade-native-integrity-v1',
            scopeKey,
          }),
        );
  const integrity = {
    seal: (scopeKey: string, body: string) =>
      integrityNamespace(scopeKey).then((namespace) =>
        createNativeIntegrity(security, namespace).seal(body),
      ),
    verify: (scopeKey: string, body: string, tag: string) =>
      integrityNamespace(scopeKey).then((namespace) =>
        createNativeIntegrity(security, namespace).verify(body, tag),
      ),
  };
  const store = new NativeConfigStore(files, {
    enrollment: {
      enroll: async (scopeKey, installationId) => {
        const key = await marker(scopeKey, installationId);
        const previous = await secure.read(key);
        if (previous !== null && previous !== '1')
          throw new Error('invalid-enrollment');
        if (previous === null) await secure.write(key, '1');
      },
      isEnrolled: async (scopeKey, installationId) => {
        const value = await secure.read(await marker(scopeKey, installationId));
        if (value === null) return false;
        if (value !== '1') throw new Error('invalid-enrollment');
        return true;
      },
    },
    installationId: installationId,
    integrity,
    watermark: {
      advance: async (
        scopeKey: string,
        installationId: string,
        expected: Floor | null,
        next: Floor,
      ) => {
        const current = await readFloor(scopeKey, installationId);
        if (
          current === null
            ? expected !== null
            : current.version !== expected?.version ||
              current.revision !== expected.revision
        )
          return false;
        const record = floorSchema.parse({
          installationId,
          revision: next.revision,
          schemaVersion: 1,
          scopeKey,
          version: next.version,
        });
        if (
          record.version !== (current?.version ?? 0) + 1 ||
          record.revision < (current?.revision ?? 0)
        )
          throw new Error('watermark-regression');
        await secureFloor.write(
          await floorKey(scopeKey, installationId),
          JSON.stringify(record),
        );
        return true;
      },
      read: readFloor,
    },
  });
  return { digest, integrity, store };
}
