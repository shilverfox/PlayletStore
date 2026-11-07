import { createNativeBoot, type NativeBootBinding } from '@foundation/boot';
import { useEffect, useState } from 'react';
import {
  NativeEventEmitter,
  NativeModules,
  Button,
  Text,
  View,
} from 'react-native';
import {
  LiteCoordinator,
  type LiteSnapshot,
  type NativeSessionLite,
} from '@foundation/session/lite';

/** Deliberately isolated P2a consumer. Legacy image/files/debug/release UI is not mounted. */
export default function LiteHostRuntime() {
  const [snapshot, setSnapshot] = useState<LiteSnapshot>();
  const [resource, setResource] =
    useState<ReturnType<LiteCoordinator['resources']>>();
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
      cancelNetworkRequest: (input) =>
        NativeModules.FoundationNetwork.cancel(input),
      readScoped: (input) => NativeModules.FoundationFiles.readScoped(input),
      compareAndSetScoped: (input) =>
        NativeModules.FoundationFiles.compareAndSetScoped(input),
      storageGet: (input) => NativeModules.FoundationFiles.storageGet(input),
      storageSet: (input) => NativeModules.FoundationFiles.storageSet(input),
      networkRequest: (input) => NativeModules.FoundationNetwork.request(input),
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
        setResource(value.resources(undefined));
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
      <Text>Session Lite P3a</Text>
      <Button
        title="Run files/network smoke"
        onPress={() => {
          void (async () => {
            if (!resource) throw Error('not-ready');
            const store = await resource.openStorage('host-smoke', (raw) => {
              if (!raw || typeof raw !== 'object' || Array.isArray(raw))
                throw Error('invalid-data');
              return Object.fromEntries(
                Object.entries(raw).map(([k, v]) => [k, String(v)]),
              );
            });
            const before = await store.read();
            const ok = await store.compareAndSet(before.version, {
              smoke: 'persisted',
            });
            if (!ok || (await store.read()).data.smoke !== 'persisted')
              throw Error('storage-smoke-failed');
            console.info(
              'FoundationSessionLite FILES_SMOKE_OK namespace=identity',
            );
            store.dispose();
            const response = await resource.request({
              url: 'https://localhost:9443/health',
              authenticated: false,
            });
            setMessage('files OK · network status ' + response.status);
            console.info(
              'FoundationSessionLite NETWORK_SMOKE status=' + response.status,
            );
          })().catch(() => setMessage('smoke failed · inspect HTTPS/identity'));
        }}
      />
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
