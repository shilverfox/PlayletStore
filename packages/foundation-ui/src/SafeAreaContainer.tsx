import * as React from "react";
import type { PropsWithChildren } from "react";
import { Platform, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

declare function require(id: string): unknown;

export type SafeAreaEdge = "top" | "bottom";

export type SafeAreaInsets = Readonly<{
  top: number;
  bottom: number;
}>;

export type SafeAreaContainerProps = PropsWithChildren<{
  edges?: readonly SafeAreaEdge[];
  backgroundColor?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}>;

type NativeSafeAreaInsets = {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
};

type SafeAreaContextModule = {
  useSafeAreaInsets?: () => NativeSafeAreaInsets;
};

const FALLBACK_INSETS: Readonly<Record<string, SafeAreaInsets>> = {
  ios: { top: 54, bottom: 20 },
  harmony: { top: 44, bottom: 16 },
  android: { top: 0, bottom: 0 },
};

const DEFAULT_EDGES: readonly SafeAreaEdge[] = ["top", "bottom"];

let cachedSafeAreaModule: SafeAreaContextModule | null | undefined;

function loadSafeAreaContextModule(): SafeAreaContextModule | null {
  if (cachedSafeAreaModule !== undefined) {
    return cachedSafeAreaModule;
  }
  try {
    const loaded = require("react-native-safe-area-context");
    cachedSafeAreaModule =
      loaded && typeof loaded === "object"
        ? (loaded as SafeAreaContextModule)
        : null;
  } catch {
    cachedSafeAreaModule = null;
  }
  return cachedSafeAreaModule;
}

/**
 * Resolves effective top/bottom safe area insets.
 * Uses real non-zero window insets from react-native-safe-area-context when available,
 * and falls back gracefully when outside SafeAreaProvider or on platforms where native
 * insets are unavailable (e.g., HarmonyOS). Android non-edge-to-edge windows stay at 0
 * to avoid double top padding.
 */
export function resolveSafeAreaInsets(
  platform: string,
  nativeInsets: Partial<SafeAreaInsets> | null | undefined,
): SafeAreaInsets {
  const top =
    typeof nativeInsets?.top === "number" &&
    Number.isFinite(nativeInsets.top) &&
    nativeInsets.top > 0
      ? nativeInsets.top
      : 0;
  const bottom =
    typeof nativeInsets?.bottom === "number" &&
    Number.isFinite(nativeInsets.bottom) &&
    nativeInsets.bottom > 0
      ? nativeInsets.bottom
      : 0;

  if (top > 0 || bottom > 0) {
    return { top, bottom };
  }

  return FALLBACK_INSETS[platform] ?? { top: 0, bottom: 0 };
}

export function useSafeAreaContainerInsets(): SafeAreaInsets {
  const safeArea = loadSafeAreaContextModule();
  let nativeInsets: NativeSafeAreaInsets | null = null;
  if (typeof safeArea?.useSafeAreaInsets === "function") {
    try {
      nativeInsets = safeArea.useSafeAreaInsets();
    } catch {
      nativeInsets = null;
    }
  }
  return resolveSafeAreaInsets(String(Platform.OS), nativeInsets);
}

export function SafeAreaContainer({
  edges = DEFAULT_EDGES,
  backgroundColor,
  style,
  testID,
  children,
}: SafeAreaContainerProps) {
  const insets = useSafeAreaContainerInsets();
  const paddingTop = edges.includes("top") ? insets.top : 0;
  const paddingBottom = edges.includes("bottom") ? insets.bottom : 0;

  return (
    <View
      {...(testID !== undefined ? { testID } : {})}
      style={[
        {
          flex: 1,
          ...(backgroundColor !== undefined ? { backgroundColor } : {}),
          paddingTop,
          paddingBottom,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
