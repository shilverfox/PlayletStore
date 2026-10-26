// components.d.ts
import * as React from "react";
import type { PropsWithChildren, ReactNode } from "react";
import type { TextInputProps } from "react-native";
export declare function UIText({ children, label, role, }: PropsWithChildren<{
    label?: string;
    role?: "header" | "alert" | "text";
}>): React.JSX.Element;
/** onError is optional because a localized visible error is always provided.
 * A caller's thrown onError still rejects the handler; the guard is released. */
export declare function UIButton({ label, onPress, disabled, loading, onError, testID, }: {
    label: string;
    onPress: (signal: AbortSignal) => void | Promise<void>;
    disabled?: boolean;
    loading?: boolean;
    onError?: (error: unknown) => void;
    testID?: string;
}): React.JSX.Element;
type FieldProps = Omit<TextInputProps, "value" | "onChangeText" | "editable" | "accessibilityLabel" | "allowFontScaling" | "style"> & {
    label: string;
    value: string;
    onChangeText: (value: string) => void;
    disabled?: boolean;
    error?: string;
    hint?: string;
};
export declare function UIField({ label, value, onChangeText, disabled, error, hint, ...props }: FieldProps): React.JSX.Element;
export declare function UILoading({ label }: {
    label?: string;
}): React.JSX.Element;
export declare function UIEmpty({ label }: {
    label?: string;
}): React.JSX.Element;
export declare function UIError({ label, onRetry, }: {
    label?: string;
    onRetry?: () => void | Promise<void>;
}): React.JSX.Element;
export declare function UINotice({ message, kind, }: {
    message: string;
    kind?: "info" | "error";
}): React.JSX.Element;
/** Screen owns keyboard avoidance/scrolling only. Host keeps SafeAreaProvider,
 * SafeScreen, navigation bars and edge insets as their single owner. */
export declare function UIScreen({ children, scroll, keyboardOffset, }: PropsWithChildren<{
    scroll?: boolean;
    keyboardOffset?: number;
}>): React.JSX.Element;
export declare function UIDialog({ visible, title, children, onClose, action, busy, }: PropsWithChildren<{
    visible: boolean;
    title: string;
    onClose: () => void;
    busy?: boolean;
    action?: {
        label: string;
        onPress: (signal: AbortSignal) => void | Promise<void>;
    };
}>): React.JSX.Element | null;
export type UIFormValues = Readonly<Record<string, string>>;
type FormErrors<T> = Partial<Record<keyof T, string>>;
export declare function UIForm<T extends UIFormValues>({ formKey, values, onChange, validate, onSubmit, submitLabel, children, disabled, onError, }: {
    formKey: string;
    values: T;
    onChange: (next: T) => void;
    validate: (value: T) => FormErrors<T>;
    onSubmit: (value: T, signal: AbortSignal) => void | Promise<void>;
    submitLabel: string;
    disabled?: boolean;
    onError?: (error: unknown) => void;
    children: (form: {
        values: T;
        errors: FormErrors<T>;
        busy: boolean;
        change: (key: keyof T, value: string) => void;
    }) => ReactNode;
}): React.JSX.Element;
export {};

// format.d.ts
export type UIFormatResult = Readonly<{
    status: "formatted" | "unsupported" | "invalid";
    text: string;
}>;
export declare function formatUINumber(value: number, locale: string, options?: Intl.NumberFormatOptions): UIFormatResult;
export declare function formatUIDate(value: number | Date, locale: string, timeZone: string, options?: Intl.DateTimeFormatOptions): UIFormatResult;

// index.d.ts
export * from "./theme.js";
export * from "./components.js";
export * from "./paging.js";
export * from "./format.js";

// paging.d.ts
import * as React from "react";
import type { ReactElement } from "react";
export type UIPage<T> = Readonly<{
    items: readonly T[];
    nextCursor: string | null;
}>;
export type UIPaging<T> = Readonly<{
    items: readonly T[];
    loading: boolean;
    refreshing: boolean;
    failed: boolean;
    hasMore: boolean;
    refresh: () => Promise<void>;
    loadMore: () => Promise<void>;
    retry: () => Promise<void>;
}>;
/** UI request lifetime only. The port remains responsible for auth/session,
 * server cursor semantics and networking policy. No global retries/cache. */
export declare function useUIPaging<T>({ queryKey, loadPage, itemKey, onError, }: {
    queryKey: string;
    loadPage: (cursor: string | null, signal: AbortSignal) => Promise<UIPage<T>>;
    itemKey: (item: T) => string;
    onError?: (error: unknown) => void;
}): UIPaging<T>;
/** Place directly in a bounded parent, never inside UIScreen's vertical
 * ScrollView. Native pull refresh and explicit accessible buttons share state. */
export declare function UIPagedList<T>({ paging, itemKey, renderItem, label, header, }: {
    paging: UIPaging<T>;
    itemKey: (item: T) => string;
    renderItem: (item: T) => ReactElement;
    label: string;
    header?: ReactElement;
}): React.JSX.Element;

// theme.d.ts
import * as React from "react";
import type { PropsWithChildren } from "react";
export type UIDirection = "ltr" | "rtl";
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
    }>;
    space: number;
    radius: number;
    touchTarget: number;
    fontSize: number;
}>;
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
export declare const defaultMessages: UIMessages;
export declare const lightTokens: UITokens;
export declare const darkTokens: UITokens;
/** Structural adapter: the app's existing TCM ThemeProvider remains the owner. */
export declare function tokensFromTCM(theme: {
    variant: string;
    colors: {
        gray400: string;
        gray800: string;
        purple100: string;
        purple500: string;
    };
}): UITokens;
type UIContextValue = Readonly<{
    tokens: UITokens;
    direction: UIDirection;
    locale: string;
    timeZone: string;
    messages: UIMessages;
}>;
export declare function FoundationUIProvider({ children, tokens, direction, locale, timeZone, messages, }: PropsWithChildren<{
    tokens: UITokens;
    direction: UIDirection;
    locale: string;
    timeZone: string;
    messages?: UIMessages;
}>): React.JSX.Element;
export declare function useFoundationUI(): UIContextValue;
/** Global I18nManager is never mutated. A changed native layout direction needs
 * a host-owned fresh launch before native navigation/controls match this UI. */
export declare function nativeDirectionStatus(direction: UIDirection, nativeIsRTL: boolean): "aligned" | "restart-required";
export {};
