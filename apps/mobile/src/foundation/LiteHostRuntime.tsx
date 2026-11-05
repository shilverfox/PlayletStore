import { createNativeBoot, type NativeBootBinding } from '@foundation/boot';
import { useEffect, useState } from 'react';
import { NativeEventEmitter, NativeModules, Text, View } from 'react-native';
import {
  LiteCoordinator,
  type LiteSnapshot,
  type NativeSessionLite,
} from '@foundation/session/lite';

/** Deliberately isolated P2a consumer. Legacy image/files/debug/release UI is not mounted. */
export default function LiteHostRuntime() {
  const [snapshot, setSnapshot] = useState<LiteSnapshot>();
  const [message, setMessage] = useState('initializing');
  useEffect(() => {
    let alive = true;
    let session: LiteCoordinator | undefined;
    let remove: (() => void) | undefined;
    const raw = NativeModules.FoundationSessionLite;
    const emitter = new NativeEventEmitter(raw);
    const native: NativeSessionLite = {
      getCapabilities: () => raw.getCapabilities(),
      open: (input) => raw.open(input),
      createRealm: () => raw.createRealm(),
      closeRealm: (input) => raw.closeRealm(input),
      getSnapshot: () => raw.getSnapshot(),
      login: (input) => raw.login(input),
      logout: (input) => raw.logout(input),
      switchEnvironment: (input) => raw.switchEnvironment(input),
      refresh: (input) => raw.refresh(input),
      storageGet: (input) => raw.storageGet(input),
      storageSet: (input) => raw.storageSet(input),
      networkRequest: (input) => raw.networkRequest(input),
      subscribe(listener) {
        const subscription = emitter.addListener(
          'FoundationSessionLiteChanged',
          listener,
        );
        return () => subscription.remove();
      },
    };
    void LiteCoordinator.open(native, 'development')
      .then(async (value) => {
        if (!alive) {
          await value.dispose();
          return;
        }
        session = value;
        const boot = createNativeBoot(
          NativeModules.FoundationBoot as NativeBootBinding,
        );
        const bootState = await boot.attach();
        if (bootState.recoveryRequired)
          throw new Error('lite-boot-recovery-required');
        if (!alive) {
          await value.dispose();
          return;
        }
        await boot.markHostReady();
        if (!alive) {
          await value.dispose();
          return;
        }
        setSnapshot(value.snapshot());
        remove = value.subscribe(setSnapshot);
        setMessage('ready · session-lite · http/storage');
        console.info('FoundationSessionLite JS_READY protocol=4');
      })
      .catch(() => {
        void session?.dispose().catch(() => undefined);
        if (alive) setMessage('blocked · session-lite');
      });
    return () => {
      alive = false;
      remove?.();
      void session?.dispose().catch(() => undefined);
    };
  }, []);
  return (
    <View testID="foundation-session-lite">
      <Text>Session Lite P2a</Text>
      <Text>{message}</Text>
      <Text>
        {snapshot ? JSON.stringify(snapshot) : 'First frame · session loading'}
      </Text>
      <Text>
        Native HTTP/storage available through @foundation/session/lite. Other
        domains await P2b.
      </Text>
    </View>
  );
}
