import * as React from "react";
import { createContext, useContext, useMemo } from "react";
import type { PropsWithChildren } from "react";
export type UIDirection = "ltr" | "rtl";
export type UISemanticColors = Readonly<{
  success?: string;
  warning?: string;
  info?: string;
  accent?: string;
  surfaceElevated?: string;
}>;
export type UITokens = Readonly<{
  mode: "light" | "dark";
  color: Readonly<{
    background: string;
    surface: string;
    text: string;
    muted: string;
    primary: string;
    onPrimary: string;
    danger: string;
    border: string;
  }> & UISemanticColors;
  space: number;
  radius: number;
  touchTarget: number;
  fontSize: number;
}>;
export function extendThemeTokens(
  base: UITokens,
  overrides: {
    color?: Partial<UITokens["color"]>;
    space?: number;
    radius?: number;
    touchTarget?: number;
    fontSize?: number;
  },
): UITokens {
  return Object.freeze({
    ...base,
    ...(overrides.space !== undefined ? { space: overrides.space } : {}),
    ...(overrides.radius !== undefined ? { radius: overrides.radius } : {}),
    ...(overrides.touchTarget !== undefined
      ? { touchTarget: overrides.touchTarget }
      : {}),
    ...(overrides.fontSize !== undefined
      ? { fontSize: overrides.fontSize }
      : {}),
    color: Object.freeze({
      ...base.color,
      ...(overrides.color ?? {}),
    }),
  });
}
export type UIMessages = Readonly<{
  actionFailed: string;
  loading: string;
  empty: string;
  retry: string;
  loadMore: string;
  refresh: string;
  close: string;
  endOfList: string;
}>;
export const defaultMessages: UIMessages = Object.freeze({
  actionFailed: "Unable to complete the action.",
  loading: "Loading…",
  empty: "Nothing here yet.",
  retry: "Retry",
  loadMore: "Load more",
  refresh: "Refresh",
  close: "Close",
  endOfList: "End of list",
});
export const lightTokens: UITokens = Object.freeze({
  mode: "light",
  color: Object.freeze({
    background: "#ffffff",
    surface: "#f3f4f6",
    text: "#171923",
    muted: "#475569",
    primary: "#373177",
    onPrimary: "#ffffff",
    danger: "#a51d2d",
    border: "#64748b",
  }),
  space: 12,
  radius: 8,
  touchTarget: 48,
  fontSize: 16,
});
export const darkTokens: UITokens = Object.freeze({
  ...lightTokens,
  mode: "dark",
  color: Object.freeze({
    background: "#181821",
    surface: "#252732",
    text: "#f1f1f6",
    muted: "#c0c1cd",
    primary: "#b8b4ff",
    onPrimary: "#181821",
    danger: "#ffabb4",
    border: "#a1a1b5",
  }),
});

/** Structural adapter: the app's existing TCM ThemeProvider remains the owner. */
export function tokensFromTCM(theme: {
  variant: string;
  colors: {
    gray400: string;
    gray800: string;
    purple100: string;
    purple500: string;
  };
}): UITokens {
  const base = theme.variant === "dark" ? darkTokens : lightTokens;
  return {
    ...base,
    color: {
      ...base.color,
      primary: theme.colors.purple500,
      text: theme.colors.gray800,
      muted: theme.colors.gray400,
      surface: theme.colors.purple100,
    },
  };
}
type UIContextValue = Readonly<{
  tokens: UITokens;
  direction: UIDirection;
  locale: string;
  timeZone: string;
  messages: UIMessages;
}>;
const Context = createContext<UIContextValue | null>(null);
export function FoundationUIProvider({
  children,
  tokens,
  direction,
  locale,
  timeZone,
  messages = defaultMessages,
}: PropsWithChildren<{
  tokens: UITokens;
  direction: UIDirection;
  locale: string;
  timeZone: string;
  messages?: UIMessages;
}>) {
  if (!locale || !timeZone || !["ltr", "rtl"].includes(direction))
    throw Error("Explicit UI locale, timeZone and direction required");
  const value = useMemo(
    () => ({ tokens, direction, locale, timeZone, messages }),
    [tokens, direction, locale, timeZone, messages],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useFoundationUI(): UIContextValue {
  const value = useContext(Context);
  if (!value) throw Error("FoundationUIProvider required");
  return value;
}

/** Global I18nManager is never mutated. A changed native layout direction needs
 * a host-owned fresh launch before native navigation/controls match this UI. */
export function nativeDirectionStatus(
  direction: UIDirection,
  nativeIsRTL: boolean,
) {
  return (direction === "rtl") === nativeIsRTL ? "aligned" : "restart-required";
}
