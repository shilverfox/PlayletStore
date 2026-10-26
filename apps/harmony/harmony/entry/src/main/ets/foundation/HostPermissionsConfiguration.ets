import BuildProfile from 'BuildProfile';
import { FOUNDATION_INTERNAL_HOST } from './InternalBuild';
import { FoundationPermissionsConfiguration, PermissionCameraAvailability } from '@foundation/native-permissions';
/** Trusted host initialization, before any RN permission factory or scanner use. */
export function configureHostPermissions(): void {
  FoundationPermissionsConfiguration.configure(!BuildProfile.FOUNDATION_PRODUCTION && BuildProfile.DEBUG && FOUNDATION_INTERNAL_HOST
    ? PermissionCameraAvailability.SYSTEM_CAMERA : PermissionCameraAvailability.UNAVAILABLE);
}
