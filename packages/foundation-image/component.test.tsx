import React from "react";
import { act, create } from "react-test-renderer";
import type { ReactTestRenderer } from "react-test-renderer";
import { FoundationImage } from "./src/FoundationImage.tsx";
import { ScopedImageLoader } from "./src/controlled.ts";
import { ModuleScope } from "../foundation-core/src/index.ts";

jest.mock("react-native", () => ({
  Image: "PublicImage",
  PixelRatio: { get: () => 1 },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  requireNativeComponent: () => "NativeTokenView",
}));
const request = {
  kind: "remote" as const,
  uri: "https://images.example/a.png",
  authorizationIdentity: "scope-a",
  headers: { Authorization: "Bearer synthetic-test" },
};
const owner = { moduleId: "pictures", sessionId: "test-module" };
const value = {
  token: "opaque-token-123456789",
  width: 32,
  height: 32,
  cache: "network" as const,
  durationMs: 1,
};
function setup(load: () => Promise<typeof value>) {
  const nativeLoad = jest.fn(load),
    release = jest.fn(async () => {});
  const loader = new ScopedImageLoader(
    {
      capabilities: {},
      setAccount: async () => {},
      load: nativeLoad,
      cancel: async () => true,
      query: async () => ({ cache: "none" }),
      clear: async () => {},
      release,
    },
    owner,
  );
  return { loader, nativeLoad, release };
}
let tree: ReactTestRenderer | undefined;
beforeEach(() => {
  jest.useFakeTimers({
    doNotFake: ["nextTick", "queueMicrotask", "setImmediate"],
  });
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  if (tree)
    await act(async () => {
      tree?.unmount();
    });
  tree = undefined;
  jest.useRealTimers();
});
const mount = async (
  loader: ScopedImageLoader,
  onState: (state: string) => void,
  scope?: ModuleScope,
  maxRetries = 2,
) => {
  await loader.setAccount({
    appId: "fixture",
    environment: "internal",
    accountId: "full-account-a",
    generation: 1,
  });
  await act(async () => {
    tree = create(
      <FoundationImage
        source={request}
        loader={loader}
        privacy="private"
        width={32}
        height={32}
        maxRetries={maxRetries}
        onState={onState}
        scope={scope}
      />,
    );
  });
};
test("actual component retries native congestion then displays the safe token view", async () => {
  let attempts = 0;
  const native = setup(async () => {
    if (++attempts === 1)
      throw Object.assign(Error("congested"), { code: "E_IMAGE_BUSY" });
    return value;
  });
  const states: string[] = [];
  await mount(native.loader, (state) => states.push(state));
  expect(native.nativeLoad).toHaveBeenCalledTimes(1);
  expect(states.at(-1)).toBe("loading");
  await act(async () => {
    await jest.advanceTimersByTimeAsync(120);
  });
  expect(native.nativeLoad).toHaveBeenCalledTimes(2);
  expect(states.at(-1)).toBe("loaded");
  expect(tree?.root.findByType("NativeTokenView").props.binding.token).toBe(
    value.token,
  );
  expect(tree?.root.findAllByType("PublicImage")).toHaveLength(0);
});
test("persistent busy exhausts the shared retry limit instead of polling forever", async () => {
  const native = setup(async () => {
    throw Object.assign(Error("busy"), { code: "E_IMAGE_BUSY" });
  });
  const states: string[] = [];
  await mount(native.loader, (state) => states.push(state));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(120);
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(240);
  });
  expect(native.nativeLoad).toHaveBeenCalledTimes(3);
  expect(states.at(-1)).toBe("error");
  expect(tree?.root.findByType("Pressable").props.disabled).toBe(true);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
  });
  expect(native.nativeLoad).toHaveBeenCalledTimes(3);
  expect(jest.getTimerCount()).toBe(0);
});
test("nonbusy HTTP failure stays manual and does not schedule automatic requests", async () => {
  const native = setup(async () => {
    throw Object.assign(Error("HTTP failed"), { code: "E_IMAGE_HTTP" });
  });
  const states: string[] = [];
  await mount(native.loader, (state) => states.push(state));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
  });
  expect(native.nativeLoad).toHaveBeenCalledTimes(1);
  expect(states.at(-1)).toBe("error");
  await act(async () => {
    tree?.root.findByType("Pressable").props.onPress();
  });
  expect(native.nativeLoad).toHaveBeenCalledTimes(2);
  expect(jest.getTimerCount()).toBe(0);
});
test.each(["scope", "unmount", "account"] as const)(
  "busy backoff is cleared by %s before another native dispatch",
  async (stop) => {
    const native = setup(async () => {
      throw Object.assign(Error("busy"), { code: "E_IMAGE_BUSY" });
    });
    const states: string[] = [],
      scope = new ModuleScope(owner);
    await mount(native.loader, (state) => states.push(state), scope);
    expect(jest.getTimerCount()).toBe(1);
    await act(async () => {
      if (stop === "scope") scope.dispose();
      else if (stop === "unmount") {
        tree?.unmount();
        tree = undefined;
      } else
        await native.loader.setAccount({
          appId: "fixture",
          environment: "internal",
          accountId: "full-account-b",
          generation: 2,
        });
    });
    const endCount = states.length;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    expect(native.nativeLoad).toHaveBeenCalledTimes(1);
    expect(states).toHaveLength(endCount);
    expect(jest.getTimerCount()).toBe(0);
  },
);
test("maxRetries zero never auto-retries a busy producer", async () => {
  const native = setup(async () => {
    throw Object.assign(Error("busy"), { code: "E_IMAGE_BUSY" });
  });
  const states: string[] = [];
  await mount(native.loader, (state) => states.push(state), undefined, 0);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
  });
  expect(native.nativeLoad).toHaveBeenCalledTimes(1);
  expect(states.at(-1)).toBe("error");
  expect(tree?.root.findByType("Pressable").props.disabled).toBe(true);
});
test("changing the source retires the old busy timer and gives the new source its own budget", async () => {
  let attempts = 0;
  const native = setup(async () => {
    if (++attempts === 1)
      throw Object.assign(Error("busy"), { code: "E_IMAGE_BUSY" });
    return value;
  });
  const states: string[] = [];
  await mount(native.loader, (state) => states.push(state));
  expect(jest.getTimerCount()).toBe(1);
  await act(async () => {
    tree?.update(
      <FoundationImage
        source={{ ...request, uri: "https://images.example/b.png" }}
        loader={native.loader}
        privacy="private"
        width={32}
        height={32}
        onState={(state) => states.push(state)}
      />,
    );
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
  });
  expect(native.nativeLoad).toHaveBeenCalledTimes(2);
  expect(states.at(-1)).toBe("loaded");
  expect(jest.getTimerCount()).toBe(0);
});
