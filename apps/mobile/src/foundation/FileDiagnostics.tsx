import type { NativeFileBinding } from '../../../../packages/foundation-files/src/native.ts';

import { useEffect, useState } from 'react';
import { NativeModules, Text } from 'react-native';

import { FileService } from '../../../../packages/foundation-files/src/index.ts';
import { createNativeFileAdapter } from '../../../../packages/foundation-files/src/native.ts';
export default function FileDiagnostics() {
  const [status, setStatus] = useState('loading');
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const probe = async () => {
      const binding: unknown = NativeModules.FoundationFiles;
      const files = new FileService(
        createNativeFileAdapter(binding as NativeFileBinding),
        {
          business: 1_048_576,
          'debug-artifacts': 1_048_576,
          images: 1_048_576,
          'release-artifacts': 1_048_576,
          temporary: 1_048_576,
        },
      );
      const ns = {
        area: 'business' as const,
        environment: 'development',
        moduleId: 'host-diagnostics',
      };
      await files.writeAtomic(
        ns,
        'probe.bin',
        Uint8Array.from('FILE', letter => letter.codePointAt(0) ?? 0),
        controller.signal,
      );
      const read = await files.read(ns, 'probe.bin');
      if (String.fromCodePoint(...read) !== 'FILE')
        throw new Error('File round trip failed');
      if (active) setStatus('ok');
    };
    void probe().catch(() => {
      if (active) setStatus('unavailable');
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);
  return <Text>Native file round trip: {status}</Text>;
}
