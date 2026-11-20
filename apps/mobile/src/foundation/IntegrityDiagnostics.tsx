/* eslint-disable unicorn/no-null -- Persisted combo schema uses explicit null pointers. */
import type { NativeModuleFileBinding } from '@foundation/module-runtime/native-storage';
import type { ComboState } from '@foundation/release-runtime';
import type {
  NativeIntegrityBinding,
  NativeSecurityBinding,
} from '@foundation/security';

import { useEffect, useState } from 'react';
import { NativeModules, Text } from 'react-native';

import { canonicalJson } from '@foundation/module-runtime';
import { NativeComboStorage } from '@foundation/release-runtime/native-storage';
import {
  createNativeDigest,
  createNativeIntegrity,
} from '@foundation/security';

/** Probe persists only a harmless payload/tag, never a key. */
export default function IntegrityDiagnostics() {
  const [status, setStatus] = useState('initializing');
  useEffect(() => {
    let active = true;
    const run = async () => {
      const native =
        NativeModules.FoundationSecurity as NativeIntegrityBinding &
          NativeSecurityBinding;
      const files = NativeModules.FoundationFiles as NativeModuleFileBinding;
      const scope = await createNativeDigest(native)('integrity-diagnostic-v1');
      const integrity = createNativeIntegrity(native, scope);
      const other = createNativeIntegrity(
        native,
        await createNativeDigest(native)('integrity-diagnostic-other'),
      );
      const path = 'pointers/integrity-probe/state.json';
      const saved = await files.readText(path);
      let restored = false;
      if (saved !== null) {
        const old = JSON.parse(saved) as { payload: string; seal: string };
        restored = await integrity.verify(old.payload, old.seal);
        if (!restored) throw new Error('old-seal-invalid');
      }
      const payload = JSON.stringify({ probe: '中文😀', revision: 1 });
      const seal = await integrity.seal(payload);
      if (!(await integrity.verify(payload, seal)))
        throw new Error('seal-invalid');
      if (await integrity.verify(`${payload} `, seal))
        throw new Error('tamper-accepted');
      if (await other.verify(payload, seal)) throw new Error('scope-accepted');
      await files.writeTextAtomic(path, JSON.stringify({ payload, seal }));
      const digest = createNativeDigest(native);
      const comboScope = {
        appId: 'integrity-lab',
        channel: 'probe',
        environment: 'development' as const,
      };
      const comboIntegrity = createNativeIntegrity(
        native,
        await digest(canonicalJson(comboScope)),
      );
      const storage = await NativeComboStorage.create(files, {
        digest,
        integrity: comboIntegrity,
        scope: comboScope,
      });
      const competing = await NativeComboStorage.create(files, {
        digest,
        integrity: comboIntegrity,
        scope: comboScope,
      });
      const before = await storage.read();
      const revision = before?.state.revision ?? 0;
      const state: ComboState = {
        candidate: null,
        current: null,
        decisionReleaseId: null,
        launching: null,
        maxGeneration: 0,
        previous: null,
        records: {},
        revision: revision + 1,
        schemaVersion: 1,
      };
      const next = {
        seal: await comboIntegrity.seal(canonicalJson(state)),
        state,
      };
      const results = await Promise.all([
        storage.compareAndSwap(revision, next),
        competing.compareAndSwap(revision, next),
      ]);
      const after = await storage.read();
      if (
        results.filter(Boolean).length !== 1 ||
        after?.state.revision !== revision + 1
      )
        throw new Error('cas-race-invalid');
      if (active)
        setStatus(
          `sealed · tamper:rejected · scope:isolated · restored:${restored} · CAS:single-winner · revision:${revision + 1}`,
        );
    };
    void run().catch(() => {
      if (active) setStatus('failed');
    });
    return () => {
      active = false;
    };
  }, []);
  return <Text>Integrity: {status}</Text>;
}
