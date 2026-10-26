import * as React from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PropsWithChildren, ReactNode } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import type { TextInputProps } from "react-native";
import { useFoundationUI } from "./theme.tsx";

export function UIText({
  children,
  label,
  role,
}: PropsWithChildren<{
  label?: string;
  role?: "header" | "alert" | "text";
}>) {
  const { tokens, direction } = useFoundationUI();
  return (
    <Text
      accessibilityLabel={label}
      accessibilityRole={role}
      allowFontScaling
      style={{
        color: tokens.color.text,
        fontSize: tokens.fontSize,
        writingDirection: direction,
        textAlign: direction === "rtl" ? "right" : "left",
        flexShrink: 1,
      }}
    >
      {children}
    </Text>
  );
}

/** onError is optional because a localized visible error is always provided.
 * A caller's thrown onError still rejects the handler; the guard is released. */
export function UIButton({
  label,
  onPress,
  disabled = false,
  loading = false,
  onError,
  testID,
}: {
  label: string;
  onPress: (signal: AbortSignal) => void | Promise<void>;
  disabled?: boolean;
  loading?: boolean;
  onError?: (error: unknown) => void;
  testID?: string;
}) {
  const { tokens, direction, messages } = useFoundationUI(),
    [pending, setPending] = useState(false),
    [failed, setFailed] = useState(false),
    current = useRef({ disabled, loading, onPress, onError }),
    active = useRef<AbortController | null>(null),
    mounted = useRef(false);
  useLayoutEffect(() => {
    current.current = { disabled, loading, onPress, onError };
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
      active.current = null;
    };
  }, []);
  const owns = (request: AbortController) => active.current === request;
  const live = (request: AbortController) =>
    mounted.current && owns(request) && !request.signal.aborted;
  async function press() {
    const props = current.current;
    if (!mounted.current || props.disabled || props.loading || active.current)
      return;
    const request = new AbortController();
    active.current = request;
    setPending(true);
    setFailed(false);
    try {
      await props.onPress(request.signal);
    } catch (error) {
      if (live(request)) {
        setFailed(true);
        props.onError?.(error);
      }
    } finally {
      if (owns(request)) {
        active.current = null;
        setPending(false);
      }
    }
  }
  const busy = loading || pending,
    blocked = disabled || busy;
  return (
    <View style={{ gap: 4, maxWidth: "100%" }}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: blocked, busy }}
        disabled={blocked}
        // RN ignores the return value; retaining the Promise also lets callers
        // observe a thrown error-observer. The action itself always gets safe UI.
        // eslint-disable-next-line @typescript-eslint/no-misused-promises
        onPress={press}
        style={{
          minHeight: Math.max(48, tokens.touchTarget),
          minWidth: 48,
          maxWidth: "100%",
          backgroundColor: tokens.color.primary,
          padding: tokens.space,
          borderRadius: tokens.radius,
          alignItems: "center",
          justifyContent: "center",
          opacity: blocked ? 0.55 : 1,
        }}
      >
        {busy ? (
          <ActivityIndicator
            color={tokens.color.onPrimary}
            accessible={false}
          />
        ) : null}
        <Text
          allowFontScaling
          style={{
            color: tokens.color.onPrimary,
            fontSize: tokens.fontSize,
            writingDirection: direction,
            textAlign: "center",
            flexShrink: 1,
          }}
        >
          {label}
        </Text>
      </Pressable>
      {failed ? <UIText role="alert">{messages.actionFailed}</UIText> : null}
    </View>
  );
}

type FieldProps = Omit<
  TextInputProps,
  | "value"
  | "onChangeText"
  | "editable"
  | "accessibilityLabel"
  | "allowFontScaling"
  | "style"
> & {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  disabled?: boolean;
  error?: string;
  hint?: string;
};
export function UIField({
  label,
  value,
  onChangeText,
  disabled = false,
  error,
  hint,
  ...props
}: FieldProps) {
  const { tokens, direction } = useFoundationUI();
  const current = useRef({ disabled, onChangeText });
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    current.current = { disabled, onChangeText };
  });
  return (
    <View style={{ gap: 4 }}>
      <UIText>{label}</UIText>
      <TextInput
        {...props}
        value={value}
        onChangeText={(next) => {
          if (mounted.current && !current.current.disabled)
            current.current.onChangeText(next);
        }}
        editable={!disabled}
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        accessibilityState={{ disabled }}
        allowFontScaling
        style={{
          minHeight: Math.max(48, tokens.touchTarget),
          borderWidth: 1,
          borderRadius: tokens.radius,
          borderColor: error ? tokens.color.danger : tokens.color.border,
          color: tokens.color.text,
          backgroundColor: tokens.color.surface,
          padding: tokens.space,
          fontSize: tokens.fontSize,
          writingDirection: direction,
          textAlign: direction === "rtl" ? "right" : "left",
        }}
      />
      {error ? (
        <UIText role="alert">{error}</UIText>
      ) : hint ? (
        <UIText>{hint}</UIText>
      ) : null}
    </View>
  );
}

export function UILoading({ label }: { label?: string }) {
  const { messages, tokens } = useFoundationUI();
  return (
    <View
      accessibilityLabel={label ?? messages.loading}
      accessibilityState={{ busy: true }}
      accessibilityLiveRegion="polite"
      style={{ gap: tokens.space, padding: tokens.space }}
    >
      <ActivityIndicator color={tokens.color.primary} accessible={false} />
      <UIText>{label ?? messages.loading}</UIText>
    </View>
  );
}
export function UIEmpty({ label }: { label?: string }) {
  const { messages } = useFoundationUI();
  return <UIText>{label ?? messages.empty}</UIText>;
}
export function UIError({
  label,
  onRetry,
}: {
  label?: string;
  onRetry?: () => void | Promise<void>;
}) {
  const { messages } = useFoundationUI();
  return (
    <View style={{ gap: 8 }}>
      <UIText role="alert">{label ?? messages.actionFailed}</UIText>
      {onRetry ? <UIButton label={messages.retry} onPress={onRetry} /> : null}
    </View>
  );
}
export function UINotice({
  message,
  kind = "info",
}: {
  message: string;
  kind?: "info" | "error";
}) {
  const { tokens } = useFoundationUI();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        padding: tokens.space,
        backgroundColor: tokens.color.surface,
        borderStartWidth: 4,
        borderStartColor:
          kind === "error" ? tokens.color.danger : tokens.color.primary,
      }}
    >
      <UIText role={kind === "error" ? "alert" : "text"}>{message}</UIText>
    </View>
  );
}

/** Screen owns keyboard avoidance/scrolling only. Host keeps SafeAreaProvider,
 * SafeScreen, navigation bars and edge insets as their single owner. */
export function UIScreen({
  children,
  scroll = true,
  keyboardOffset = 0,
}: PropsWithChildren<{
  scroll?: boolean;
  keyboardOffset?: number;
}>) {
  const { tokens, direction } = useFoundationUI();
  const content = scroll ? (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        flexGrow: 1,
        gap: tokens.space,
        padding: tokens.space,
        direction,
      }}
    >
      {children}
    </ScrollView>
  ) : (
    <View
      style={{ flex: 1, gap: tokens.space, padding: tokens.space, direction }}
    >
      {children}
    </View>
  );
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: tokens.color.background }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={keyboardOffset}
    >
      {content}
    </KeyboardAvoidingView>
  );
}

export function UIDialog({
  visible,
  title,
  children,
  onClose,
  action,
  busy = false,
}: PropsWithChildren<{
  visible: boolean;
  title: string;
  onClose: () => void;
  busy?: boolean;
  action?: {
    label: string;
    onPress: (signal: AbortSignal) => void | Promise<void>;
  };
}>) {
  const { messages, tokens, direction } = useFoundationUI();
  const cycle = useMemo(() => ({ visible }), [visible]);
  const [acting, setActing] = useState(false),
    blocked = busy || acting,
    actionPending = useRef(false),
    mounted = useRef(false),
    current = useRef({ visible, busy, onClose, cycle });
  useLayoutEffect(() => {
    current.current = { visible, busy, onClose, cycle };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!visible) {
      actionPending.current = false;
      setActing(false);
    }
  }, [visible]);
  const requestClose = () => {
    if (
      mounted.current &&
      current.current.cycle === cycle &&
      current.current.visible &&
      !current.current.busy &&
      !actionPending.current
    )
      current.current.onClose();
  };
  if (!visible) return null;
  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={requestClose}
    >
      <View
        style={{
          flex: 1,
          padding: tokens.space,
          justifyContent: "center",
          backgroundColor: "#00000088",
        }}
      >
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={requestClose}
          style={{
            maxHeight: "90%",
            padding: tokens.space,
            gap: tokens.space,
            direction,
            backgroundColor: tokens.color.background,
            borderRadius: tokens.radius,
          }}
        >
          <UIText role="header">{title}</UIText>
          <ScrollView keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {action ? (
            <UIButton
              label={action.label}
              disabled={busy}
              onPress={async (signal) => {
                actionPending.current = true;
                setActing(true);
                try {
                  await action.onPress(signal);
                } finally {
                  if (!signal.aborted) {
                    actionPending.current = false;
                    setActing(false);
                  }
                }
              }}
            />
          ) : null}
          <UIButton
            label={messages.close}
            disabled={blocked}
            onPress={requestClose}
          />
        </View>
      </View>
    </Modal>
  );
}

export type UIFormValues = Readonly<Record<string, string>>;
type FormErrors<T> = Partial<Record<keyof T, string>>;
export function UIForm<T extends UIFormValues>({
  formKey,
  values,
  onChange,
  validate,
  onSubmit,
  submitLabel,
  children,
  disabled = false,
  onError,
}: {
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
}) {
  const [busy, setBusy] = useState(false),
    [errors, setErrors] = useState<FormErrors<T>>({}),
    [failed, setFailed] = useState(false),
    current = useRef({
      formKey,
      values,
      onChange,
      validate,
      onSubmit,
      disabled,
      onError,
    }),
    active = useRef<AbortController | null>(null),
    mounted = useRef(false),
    { messages } = useFoundationUI();
  useLayoutEffect(() => {
    current.current = {
      formKey,
      values,
      onChange,
      validate,
      onSubmit,
      disabled,
      onError,
    };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setErrors({});
    setFailed(false);
    return () => {
      mounted.current = false;
      active.current?.abort();
      active.current = null;
    };
  }, [formKey]);
  const owns = (request: AbortController) => active.current === request;
  const live = (request: AbortController) =>
    mounted.current && owns(request) && !request.signal.aborted;
  async function submit() {
    if (!mounted.current || current.current.disabled || active.current) return;
    const props = current.current,
      value = Object.freeze({ ...props.values }) as T,
      request = new AbortController();
    active.current = request;
    setBusy(true);
    setFailed(false);
    try {
      const nextErrors = props.validate(value);
      setErrors(nextErrors);
      if (Object.values(nextErrors).some(Boolean)) return;
      await props.onSubmit(value, request.signal);
    } catch (error) {
      if (live(request)) {
        setFailed(true);
        props.onError?.(error);
      }
    } finally {
      if (owns(request)) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <View style={{ gap: 12 }}>
      {children({
        values,
        errors,
        busy,
        change: (key, value) => {
          if (
            mounted.current &&
            current.current.formKey === formKey &&
            !current.current.disabled &&
            !active.current
          )
            current.current.onChange({
              ...current.current.values,
              [key]: value,
            });
        },
      })}
      {failed ? <UIText role="alert">{messages.actionFailed}</UIText> : null}
      <UIButton
        key={formKey}
        label={submitLabel}
        disabled={disabled}
        loading={busy}
        onPress={submit}
      />
    </View>
  );
}
