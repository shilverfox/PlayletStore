import * as React from "react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { FlatList, View } from "react-native";
import {
  UIButton,
  UIEmpty,
  UIError,
  UILoading,
  UIText,
} from "./components.tsx";
import { useFoundationUI } from "./theme.tsx";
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
function parsePage<T>(raw: unknown): UIPage<T> {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("items" in raw) ||
    !Array.isArray(raw.items) ||
    !("nextCursor" in raw) ||
    (raw.nextCursor !== null &&
      (typeof raw.nextCursor !== "string" || !raw.nextCursor))
  )
    throw Error("Invalid UI page");
  return raw as UIPage<T>;
}

/** UI request lifetime only. The port remains responsible for auth/session,
 * server cursor semantics and networking policy. No global retries/cache. */
export function useUIPaging<T>({
  queryKey,
  loadPage,
  itemKey,
  onError,
}: {
  queryKey: string;
  loadPage: (cursor: string | null, signal: AbortSignal) => Promise<UIPage<T>>;
  itemKey: (item: T) => string;
  onError?: (error: unknown) => void;
}): UIPaging<T> {
  const owner = useMemo(() => ({ queryKey }), [queryKey]);
  const [state, setState] = useState({
      items: [] as readonly T[],
      loading: true,
      refreshing: true,
      failed: false,
      hasMore: false,
    }),
    current = useRef({ owner, loadPage, itemKey, onError }),
    active = useRef<AbortController | null>(null),
    inFlight = useRef<{ refresh: boolean; promise: Promise<void> } | null>(
      null,
    ),
    mounted = useRef(false),
    cursor = useRef<string | null>(null),
    seen = useRef(new Set<string>()),
    items = useRef<readonly T[]>([]),
    lastFailedRefresh = useRef(true),
    failed = useRef(false);
  useLayoutEffect(() => {
    current.current = { owner, loadPage, itemKey, onError };
  });
  const owns = useCallback(
    (operation: AbortController) => active.current === operation,
    [],
  );
  const live = useCallback(
    (operation: AbortController, expectedOwner: typeof owner) =>
      mounted.current &&
      owns(operation) &&
      !operation.signal.aborted &&
      current.current.owner === expectedOwner,
    [owns],
  );
  const request = useCallback(
    (
      refresh: boolean,
      expectedOwner: typeof owner,
      explicitRetry = false,
    ): Promise<void> => {
      if (
        !mounted.current ||
        current.current.owner !== expectedOwner ||
        (!refresh &&
          (active.current ||
            cursor.current === null ||
            (failed.current && !explicitRetry)))
      )
        return Promise.resolve();
      if (refresh && active.current && inFlight.current?.refresh)
        return inFlight.current.promise;
      if (refresh) active.current?.abort();
      const operation = new AbortController(),
        props = current.current,
        requestedCursor = refresh ? null : cursor.current;
      active.current = operation;
      failed.current = false;
      setState((s) => ({
        ...s,
        loading: true,
        refreshing: refresh,
        failed: false,
      }));
      const run = async () => {
        try {
          if (!live(operation, expectedOwner)) return;
          const raw = await props.loadPage(requestedCursor, operation.signal);
          if (!live(operation, expectedOwner)) return;
          const page = parsePage<T>(raw);
          if (
            page.nextCursor !== null &&
            (page.nextCursor === requestedCursor ||
              (!refresh && seen.current.has(page.nextCursor)))
          )
            throw Error("Invalid UI page cursor");
          const merged = new Map<string, T>();
          for (const item of [
            ...(refresh ? [] : items.current),
            ...page.items,
          ]) {
            const key = props.itemKey(item);
            if (typeof key !== "string" || !key)
              throw Error("Invalid UI page item key");
            merged.set(key, item);
          }
          items.current = [...merged.values()];
          cursor.current = page.nextCursor;
          if (refresh) seen.current = new Set();
          if (requestedCursor !== null) seen.current.add(requestedCursor);
          setState({
            items: items.current,
            loading: false,
            refreshing: false,
            failed: false,
            hasMore: page.nextCursor !== null,
          });
        } catch (error) {
          if (live(operation, expectedOwner)) {
            setState((s) => ({
              ...s,
              loading: false,
              refreshing: false,
              failed: true,
            }));
            lastFailedRefresh.current = refresh;
            failed.current = true;
            props.onError?.(error);
          }
        } finally {
          if (owns(operation)) {
            active.current = null;
            inFlight.current = null;
          }
        }
      };
      // Install the coalescing handle before invoking the caller's port, even
      // when it throws or synchronously causes another refresh event.
      const promise = Promise.resolve().then(run);
      inFlight.current = { refresh, promise };
      return promise;
    },
    [live, owns],
  );
  useLayoutEffect(() => {
    mounted.current = true;
    items.current = [];
    cursor.current = null;
    seen.current.clear();
    failed.current = false;
    setState({
      items: [],
      loading: true,
      refreshing: true,
      failed: false,
      hasMore: false,
    });
    void request(true, owner);
    return () => {
      mounted.current = false;
      active.current?.abort();
      active.current = null;
      inFlight.current = null;
    };
  }, [owner, request]);
  return {
    ...state,
    refresh: () => request(true, owner),
    loadMore: () => request(false, owner),
    retry: () => request(lastFailedRefresh.current, owner, true),
  };
}

/** Place directly in a bounded parent, never inside UIScreen's vertical
 * ScrollView. Native pull refresh and explicit accessible buttons share state. */
export function UIPagedList<T>({
  paging,
  itemKey,
  renderItem,
  label,
  header,
}: {
  paging: UIPaging<T>;
  itemKey: (item: T) => string;
  renderItem: (item: T) => ReactElement;
  label: string;
  header?: ReactElement;
}) {
  const { tokens, direction, messages } = useFoundationUI();
  return (
    <View style={{ flex: 1, direction }}>
      <FlatList
        style={{ flex: 1 }}
        data={paging.items}
        keyExtractor={itemKey}
        renderItem={({ item }) => renderItem(item)}
        accessibilityLabel={label}
        keyboardShouldPersistTaps="handled"
        refreshing={paging.refreshing}
        onRefresh={() => {
          void paging.refresh();
        }}
        onEndReached={() => {
          void paging.loadMore();
        }}
        contentContainerStyle={{
          gap: tokens.space,
          paddingBottom: tokens.space,
        }}
        ListHeaderComponent={
          <View style={{ gap: tokens.space }}>
            {header}
            <UIButton
              label={messages.refresh}
              loading={paging.refreshing}
              onPress={paging.refresh}
            />
            {paging.failed ? <UIError onRetry={paging.retry} /> : null}
          </View>
        }
        ListEmptyComponent={
          paging.loading ? <UILoading /> : paging.failed ? null : <UIEmpty />
        }
        ListFooterComponent={
          paging.hasMore ? (
            <UIButton
              label={messages.loadMore}
              loading={paging.loading && !paging.refreshing}
              disabled={paging.refreshing || paging.failed}
              onPress={paging.loadMore}
            />
          ) : paging.items.length ? (
            <UIText>{messages.endOfList}</UIText>
          ) : null
        }
      />
    </View>
  );
}
