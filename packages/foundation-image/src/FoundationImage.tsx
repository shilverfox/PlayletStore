import React, { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Image,
  Pressable,
  Text,
  View,
  requireNativeComponent,
  PixelRatio,
} from "react-native";
import type { ViewProps } from "react-native";
import type { ImageResizeMode, ImageSourcePropType } from "react-native";
import { ImageLoadController, validatePublicImageUri } from "./index.ts";
import type { ImageState, ResourceScope } from "./index.ts";
import type {
  ControlledImageSource,
  ImageBinding,
  ScopedImageLoader,
} from "./controlled.ts";
const BUSY_RETRY_BASE_DELAY_MS = 120;
export type FoundationImageProps = {
  source: number | { uri: string } | ControlledImageSource;
  loader?: ScopedImageLoader;
  privacy?: "public" | "private";
  cachePolicy?: "default" | "refresh" | "cache-only" | "memory-only";
  maxRetries?: number;
  borderRadius?: number;
  width: number;
  height: number;
  resizeMode?: ImageResizeMode;
  placeholder?: ReactNode;
  failure?: (retry: () => void) => ReactNode;
  scope?: ResourceScope;
  onState?: (state: ImageState) => void;
  accessibilityLabel?: string;
};
export function FoundationImage(props: FoundationImageProps) {
  if (
    !Number.isFinite(props.width) ||
    props.width <= 0 ||
    !Number.isFinite(props.height) ||
    props.height <= 0
  )
    throw Error("Image dimensions must be positive");
  if (
    props.maxRetries !== undefined &&
    (!Number.isInteger(props.maxRetries) ||
      props.maxRetries < 0 ||
      props.maxRetries > 10)
  )
    throw Error("Invalid image retry limit");
  if (
    props.borderRadius !== undefined &&
    (!Number.isFinite(props.borderRadius) || props.borderRadius < 0)
  )
    throw Error("Invalid image border radius");
  if (typeof props.source === "object" && "kind" in props.source) {
    if (!props.loader)
      throw Error("Controlled image source requires a scoped native loader");
    return (
      <ControlledImage {...props} source={props.source} loader={props.loader} />
    );
  }
  if (props.privacy === "private")
    throw Error("Private images require the controlled native token producer");
  if (
    typeof props.source !== "number" &&
    (!props.source ||
      Object.keys(props.source).some((key) => key !== "uri") ||
      typeof props.source.uri !== "string" ||
      !props.source.uri)
  )
    throw Error(
      "Only local asset IDs or public URI sources are supported; authenticated image sources require a private-cache adapter",
    );
  if (typeof props.source !== "number")
    validatePublicImageUri(props.source.uri);
  return <ImageInstance key={JSON.stringify(props.source)} {...props} />;
}
/** Single shared registration: consumers must reuse this component. */
export const FoundationImageTokenView = requireNativeComponent<
  ViewProps & { binding: ImageBinding | null; resizeMode: string }
>("FoundationImageView");
function ControlledImage(
  props: FoundationImageProps & {
    source: ControlledImageSource;
    loader: ScopedImageLoader;
  },
) {
  const [binding, setBinding] = useState<ImageBinding | null>(null),
    [state, setState] = useState<ImageState>("idle"),
    [attempt, setAttempt] = useState(0);
  const retryIdentity = JSON.stringify([
    props.source,
    props.privacy,
    props.cachePolicy,
    props.width,
    props.height,
  ]);
  const count = useRef(0),
    budgetIdentity = useRef(retryIdentity),
    callback = useRef(props.onState);
  callback.current = props.onState;
  useEffect(() => {
    let mounted = true,
      accountChanged = false,
      token: string | undefined,
      busyTimer: ReturnType<typeof setTimeout> | undefined;
    if (budgetIdentity.current !== retryIdentity) {
      budgetIdentity.current = retryIdentity;
      count.current = 0;
    }
    const stopBusyRetry = () => {
      if (busyTimer !== undefined) clearTimeout(busyTimer);
      busyTimer = undefined;
    };
    const publish = (state: ImageState) => {
      if (mounted) {
        setState(state);
        callback.current?.(state);
      }
    };
    setBinding(null);
    publish("loading");
    const disposeView = () => {
      accountChanged = true;
      stopBusyRetry();
      setBinding(null);
      publish("disposed");
      if (token) void props.loader.release(token);
    };
    let task: ReturnType<ScopedImageLoader["load"]> | undefined;
    const hide = props.loader.subscribe((scope) => {
      if (
        ((props.privacy ?? "public") === "private") ===
        (scope === "account")
      ) {
        accountChanged = true;
        stopBusyRetry();
        task?.cancel();
        setBinding(null);
        publish("disposed");
      }
    });
    if (props.scope?.signal.aborted) {
      publish("disposed");
      hide();
      return;
    }
    try {
      task = props.loader.load(
        {
          source: props.source,
          privacy: props.privacy ?? "public",
          ...(props.cachePolicy === undefined
            ? {}
            : { cachePolicy: props.cachePolicy }),
          width: Math.min(
            2048,
            Math.max(1, Math.round(props.width * PixelRatio.get())),
          ),
          height: Math.min(
            2048,
            Math.max(1, Math.round(props.height * PixelRatio.get())),
          ),
        },
        props.scope,
      );
    } catch {
      publish("error");
      hide();
      return;
    }
    const releaseView = props.scope?.add(() => {
      disposeView();
      task?.cancel();
    });
    props.scope?.signal.addEventListener("abort", disposeView, { once: true });
    task.promise.then(
      (result) => {
        token = result.token;
        if (!mounted) {
          void props.loader.release(result.token);
          return;
        }
        setBinding(result.binding);
        publish("loaded");
      },
      (error: unknown) => {
        if (!mounted || accountChanged || props.scope?.signal.aborted) return;
        const busy =
          (error instanceof Error && error.message === "E_IMAGE_BUSY") ||
          (typeof error === "object" &&
            error !== null &&
            "code" in error &&
            error.code === "E_IMAGE_BUSY");
        if (busy && count.current < (props.maxRetries ?? 2)) {
          count.current++;
          // Congestion is transient; share the manual retry budget and never poll other failures.
          busyTimer = setTimeout(
            () => {
              busyTimer = undefined;
              if (mounted && !accountChanged && !props.scope?.signal.aborted)
                setAttempt((value) => value + 1);
            },
            BUSY_RETRY_BASE_DELAY_MS * 2 ** (count.current - 1),
          );
        } else publish("error");
      },
    );
    return () => {
      mounted = false;
      stopBusyRetry();
      hide();
      releaseView?.();
      props.scope?.signal.removeEventListener("abort", disposeView);
      task?.cancel();
      if (token) void props.loader.release(token);
    };
  }, [
    props.source,
    props.loader,
    props.privacy,
    props.cachePolicy,
    props.width,
    props.height,
    props.scope,
    props.maxRetries,
    retryIdentity,
    attempt,
  ]);
  const retry = () => {
    if (count.current >= (props.maxRetries ?? 2)) return;
    count.current++;
    setAttempt((v) => v + 1);
  };
  return (
    <View
      style={{
        width: props.width,
        height: props.height,
        borderRadius: props.borderRadius ?? 0,
        overflow: "hidden",
      }}
    >
      {binding && state === "loaded" && (
        <FoundationImageTokenView
          binding={binding}
          resizeMode={props.resizeMode ?? "cover"}
          accessibilityLabel={props.accessibilityLabel}
          style={{ width: props.width, height: props.height }}
        />
      )}
      {(state === "idle" || state === "loading") && props.placeholder}
      {state === "error" &&
        (props.failure?.(retry) ?? (
          <Pressable
            accessibilityRole="button"
            onPress={retry}
            disabled={count.current >= (props.maxRetries ?? 2)}
          >
            <Text>
              {count.current >= (props.maxRetries ?? 2)
                ? "已达到重试上限"
                : `图片加载失败，点击重试（最多${props.maxRetries ?? 2}次）`}
            </Text>
          </Pressable>
        ))}
    </View>
  );
}
function ImageInstance({
  source,
  width,
  height,
  resizeMode = "cover",
  placeholder,
  failure,
  scope,
  onState,
  accessibilityLabel,
  borderRadius,
  maxRetries = 2,
}: FoundationImageProps) {
  const [state, setState] = useState<ImageState>("idle");
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<{
    controller: ImageLoadController;
    generation: number;
  } | null>(null);
  const callback = useRef(onState);
  callback.current = onState;
  useEffect(() => {
    let mounted = true;
    const controller = new ImageLoadController((next) => {
      if (mounted) {
        setState(next);
        callback.current?.(next);
      }
    });
    if (scope?.signal.aborted) {
      setState("disposed");
      return;
    }
    const generation = controller.begin();
    setLoad({ controller, generation });
    const release = scope?.add(() => controller.dispose());
    return () => {
      mounted = false;
      release?.();
      controller.dispose();
    };
  }, [scope, attempt]);
  const retry = () => {
    if (attempt >= maxRetries || state === "disposed") return;
    load?.controller.dispose();
    setLoad(null);
    setState("loading");
    setAttempt((value) => value + 1);
  };
  return (
    <View
      style={{
        width,
        height,
        borderRadius: borderRadius ?? 0,
        overflow: "hidden",
      }}
    >
      {load && state !== "disposed" && (
        <Image
          key={attempt}
          source={source as ImageSourcePropType}
          accessibilityLabel={accessibilityLabel}
          resizeMode={resizeMode}
          style={{ width, height }}
          onLoad={() => load.controller.complete(load.generation, true)}
          onError={() => load.controller.complete(load.generation, false)}
        />
      )}
      {(state === "idle" || state === "loading") && (
        <View pointerEvents="none" style={{ position: "absolute", inset: 0 }}>
          {placeholder ?? <Text>图片加载中</Text>}
        </View>
      )}
      {state === "error" && (
        <View style={{ position: "absolute", inset: 0 }}>
          {failure?.(retry) ?? (
            <Pressable
              accessibilityRole="button"
              onPress={retry}
              disabled={attempt >= maxRetries}
            >
              <Text>
                {attempt >= maxRetries
                  ? "已达到重试上限"
                  : "图片加载失败，点击重试"}
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}
