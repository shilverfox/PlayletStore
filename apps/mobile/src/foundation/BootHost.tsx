import type { ComponentProps } from 'react';
import { Platform } from 'react-native';
import BootHostRuntime from './BootHostRuntime';
import { createHostControlServices } from './host-control-services';
import { bootstrapHostSession } from './host-session-bootstrap';
import fixture from './installationFixture.json';

const INTERNAL_CAPABILITIES = Object.freeze([
  'files.v1',
  'network.v1',
  'security.v1',
  'app-info.v1',
  'lifecycle.v1',
  'connectivity.v1',
  'permissions.camera.v1',
]);
/** Compatibility entry for the internal lab and its existing regressions. */
export default function BootHost(
  props: Omit<
    ComponentProps<typeof BootHostRuntime>,
    'runtimeId' | 'runtimeCapabilities' | 'createControls' | 'bootstrapSession'
  >,
) {
  return (
    <BootHostRuntime
      {...props}
      runtimeId={
        Platform.OS === 'android'
          ? fixture.android.host.runtimeId
          : fixture.ios.host.runtimeId
      }
      runtimeCapabilities={INTERNAL_CAPABILITIES}
      createControls={createHostControlServices}
      bootstrapSession={bootstrapHostSession}
    />
  );
}
