import * as React from "react";
import {
  StyleSheet,
  UIManager,
  requireNativeComponent,
  type HostComponent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { VideoSourcePolicy } from "./types.ts";

export interface NativeVideoSurfaceProps {
  readonly sourceUri?: string | undefined;
  readonly preloadUri?: string | undefined;
  readonly policy?: VideoSourcePolicy | undefined;
  readonly authToken?: string | undefined;
  readonly sessionEpoch?: number | undefined;
  readonly paused?: boolean | undefined;
  readonly muted?: boolean | undefined;
  readonly playbackRate?: number | undefined;
  readonly seekToSec?: number | undefined;
  readonly style?: StyleProp<ViewStyle> | undefined;
  readonly testID?: string | undefined;
}

const NATIVE_VIEW_NAME = "FoundationVideoView";

let cachedNativeComponent: HostComponent<NativeVideoSurfaceProps> | null = null;

/**
 * Safely checks whether the native `FoundationVideoView` ViewManager is registered
 * in the current React Native runtime (Android/iOS/HarmonyOS).
 * Returns `false` in Jest/Node environments without crashing.
 */
export function isNativeVideoSurfaceAvailable(): boolean {
  try {
    if (
      UIManager == null ||
      typeof UIManager.getViewManagerConfig !== "function"
    ) {
      return false;
    }
    return UIManager.getViewManagerConfig(NATIVE_VIEW_NAME) != null;
  } catch {
    return false;
  }
}

function getNativeVideoComponent(): HostComponent<NativeVideoSurfaceProps> | null {
  if (!isNativeVideoSurfaceAvailable()) {
    return null;
  }
  if (cachedNativeComponent === null) {
    cachedNativeComponent =
      requireNativeComponent<NativeVideoSurfaceProps>(NATIVE_VIEW_NAME);
  }
  return cachedNativeComponent;
}

/**
 * Hardware-accelerated native video surface bridging to `FoundationVideoView`.
 * Renders `StyleSheet.absoluteFill` on native runtimes where the ViewManager is registered,
 * and cleanly returns `null` in Jest/Node test environments.
 */
export function NativeVideoSurface({
  sourceUri,
  preloadUri,
  policy = "public",
  authToken,
  sessionEpoch = 0,
  paused = false,
  muted = false,
  playbackRate = 1.0,
  seekToSec = -1,
  style,
  testID,
}: NativeVideoSurfaceProps): React.ReactElement | null {
  const NativeComponent = getNativeVideoComponent();
  if (NativeComponent === null) {
    return null;
  }

  return (
    <NativeComponent
      authToken={policy === "private" ? authToken : undefined}
      muted={muted}
      paused={paused}
      playbackRate={playbackRate}
      policy={policy}
      preloadUri={preloadUri}
      seekToSec={seekToSec}
      sessionEpoch={sessionEpoch}
      sourceUri={sourceUri}
      style={[StyleSheet.absoluteFill, style]}
      testID={testID}
    />
  );
}
