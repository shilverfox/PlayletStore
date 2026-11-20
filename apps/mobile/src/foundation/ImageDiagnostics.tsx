import type { ImageBinding } from '@foundation/image';

import { FoundationImageTokenView } from '@foundation/image/FoundationImage';
import { useEffect, useState } from 'react';
import {
  Platform,
  requireNativeComponent,
  Text,
  View,
  type ViewProps,
} from 'react-native';

import { useHostServices } from './HostContext';
import {
  type PortableImageBinding,
  portableImageRequest,
} from './portable-image';

type PortableTokenViewProps = { readonly token: string } & ViewProps;

let cachedTokenView:
  | ReturnType<typeof requireNativeComponent<PortableTokenViewProps>>
  | undefined;

function getPortableTokenView() {
  if (Platform.OS !== 'android') return undefined;
  cachedTokenView ??= requireNativeComponent<PortableTokenViewProps>(
    'FoundationPortableImageView',
  );
  return cachedTokenView;
}

let sequence = 0;

export default function ImageDiagnostics() {
  const host = useHostServices();
  const [token, setToken] = useState<string>();
  const [binding, setBinding] = useState<ImageBinding>();
  const [presentation, setPresentation] = useState<'controlled' | 'portable'>(
    'portable',
  );
  const [state, setState] = useState('idle');
  useEffect(() => {
    if (!host.session) {
      setState('blocked · current identity required');
      return;
    }
    let alive = true;
    let request: ReturnType<typeof portableImageRequest>;
    try {
      request = portableImageRequest({
        moduleId: 'host-session',
        native: host.session.resources().image as PortableImageBinding,
        public: true,
        requestId: `host-image-${++sequence}`,
        resources: host.session.resources(),
        uri: 'http://localhost:9200/image.png',
      });
    } catch {
      setState('blocked · portable image provider required');
      return;
    }
    setState('loading');
    void request.promise.then(
      (value) => {
        if (alive) {
          const image = host.session?.resources().image;
          if (!image) {
            setToken(undefined);
            setState('blocked');
            return;
          }
          setPresentation(image.presentation);
          setBinding(image.bindingFor?.(value));
          setToken(value);
          setState('ready');
          // eslint-disable-next-line no-console -- Session Lite diagnostic readiness marker for host probes.
          console.info('FoundationSessionLite IMAGE_RENDER_READY');
        }
      },
      () => {
        if (alive) {
          setToken(undefined);
          setState('blocked');
        }
      },
    );
    return () => {
      alive = false;
      request.dispose();
    };
  }, [host.session, host.sessionIdentityKey]);

  const TokenView =
    token && presentation !== 'controlled' ? getPortableTokenView() : undefined;

  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: 12 }}>
      {token && presentation === 'controlled' ? (
        <FoundationImageTokenView
          // eslint-disable-next-line unicorn/no-null -- FoundationImageTokenView requires null when binding is absent.
          binding={binding ?? null}
          resizeMode="cover"
          style={{ height: 48, width: 48 }}
        />
      ) : token && TokenView ? (
        <TokenView
          accessibilityLabel="Foundation image probe"
          style={{ height: 48, width: 48 }}
          token={token}
        />
      ) : undefined}
      <Text>Image: {state}</Text>
    </View>
  );
}
