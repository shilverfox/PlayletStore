import BuildProfile from 'BuildProfile';
import { FOUNDATION_INTERNAL_HOST } from './InternalBuild';
import { FoundationPermissionsConfiguration, PermissionCameraAvailability } from '@foundation/native-permissions';

export const HOST_PHOTOS_PERMISSION: string = 'ohos.permission.READ_IMAGEVIDEO';

export interface HostPermissionsOptions {
  enableCamera?: boolean;
  enablePhotos?: boolean;
}

export interface HostPermissionsCapabilities {
  camera: PermissionCameraAvailability;
  photos: boolean;
  photosPermission: string;
}

let hostPhotosEnabled: boolean = false;
let hostPhotosFrozen: boolean = false;

export function resolveHostPermissionsCapabilities(
  options?: HostPermissionsOptions,
): HostPermissionsCapabilities {
  const defaultCameraEnabled =
    !BuildProfile.FOUNDATION_PRODUCTION &&
    BuildProfile.DEBUG &&
    FOUNDATION_INTERNAL_HOST;
  const cameraEnabled =
    typeof options?.enableCamera === 'boolean'
      ? options.enableCamera
      : defaultCameraEnabled;
  const photosEnabled =
    typeof options?.enablePhotos === 'boolean' ? options.enablePhotos : false;
  return {
    camera: cameraEnabled
      ? PermissionCameraAvailability.SYSTEM_CAMERA
      : PermissionCameraAvailability.UNAVAILABLE,
    photos: photosEnabled,
    photosPermission: HOST_PHOTOS_PERMISSION,
  };
}

/** Trusted host initialization, before any RN permission factory or scanner use. */
export function configureHostPermissions(
  options?: HostPermissionsOptions,
): HostPermissionsCapabilities {
  const capabilities = resolveHostPermissionsCapabilities(options);
  FoundationPermissionsConfiguration.configure(capabilities.camera);
  if (hostPhotosFrozen && hostPhotosEnabled !== capabilities.photos) {
    throw new Error('E_CONFIGURATION_FROZEN');
  }
  hostPhotosEnabled = capabilities.photos;
  hostPhotosFrozen = true;
  return capabilities;
}

export function isHostPhotosEnabled(): boolean {
  hostPhotosFrozen = true;
  return hostPhotosEnabled;
}

export function getHostPermissionsCapabilities(): HostPermissionsCapabilities {
  return {
    camera: FoundationPermissionsConfiguration.cameraAvailability(),
    photos: isHostPhotosEnabled(),
    photosPermission: HOST_PHOTOS_PERMISSION,
  };
}
