/** Native-only policy; this class is not registered as a JS TurboModule. */
export enum PermissionCameraAvailability {
  UNAVAILABLE = "unavailable",
  SYSTEM_CAMERA = "system-camera",
}
export class FoundationPermissionsConfiguration {
  private static availability: PermissionCameraAvailability =
    PermissionCameraAvailability.UNAVAILABLE;
  private static frozen: boolean = false;
  static configure(availability: PermissionCameraAvailability): void {
    if (
      availability !== PermissionCameraAvailability.UNAVAILABLE &&
      availability !== PermissionCameraAvailability.SYSTEM_CAMERA
    )
      throw new Error("E_INVALID_CONFIGURATION");
    if (
      FoundationPermissionsConfiguration.frozen &&
      FoundationPermissionsConfiguration.availability !== availability
    )
      throw new Error("E_CONFIGURATION_FROZEN");
    FoundationPermissionsConfiguration.availability = availability;
    FoundationPermissionsConfiguration.frozen = true;
  }
  static cameraAvailability(): PermissionCameraAvailability {
    FoundationPermissionsConfiguration.frozen = true;
    return FoundationPermissionsConfiguration.availability;
  }
}
