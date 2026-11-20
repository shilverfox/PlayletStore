import type { PortableImageBinding } from './portable-image';
import type { ImageBinding } from '@foundation/image';
export type HostImagePort = {
  bindingFor?(token: string): ImageBinding;
  readonly presentation: 'controlled' | 'portable';
} & PortableImageBinding;
export function createPortableHostImagePort(
  native: PortableImageBinding,
): HostImagePort {
  return {
    cancelPortable: (id) => native.cancelPortable(id),
    loadPortable: (input) => native.loadPortable(input),
    portableImage: 1,
    presentation: 'portable',
    releasePortable: (token) => native.releasePortable(token),
  };
}
