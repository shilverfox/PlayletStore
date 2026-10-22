const React = require("react");
const { create, act } = require("react-test-renderer");
jest.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  TextInput: "TextInput",
  Modal: "Modal",
  ActivityIndicator: "ActivityIndicator",
  ScrollView: "ScrollView",
  KeyboardAvoidingView: "KeyboardAvoidingView",
  Image: "Image",
  Platform: { OS: "ios" },
  FlatList: (props) =>
    require("react").createElement(
      "FlatList",
      props,
      props.ListHeaderComponent,
      props.ListEmptyComponent && !props.data.length
        ? props.ListEmptyComponent
        : null,
      ...props.data.map((item) =>
        require("react").createElement(
          "View",
          { key: props.keyExtractor(item) },
          props.renderItem({ item }),
        ),
      ),
      props.ListFooterComponent,
    ),
}));
const {
  FoundationUIProvider,
  lightTokens,
  darkTokens,
  nativeDirectionStatus,
  tokensFromTCM,
  UIButton,
  UIField,
  UIForm,
  UIDialog,
  UIText,
  UIError,
  UILoading,
  UIEmpty,
  useUIPaging,
  UIPagedList,
  formatUIDate,
  formatUINumber,
} = require("./src/index.ts");
const { UIShowcase } = require("./src/UIShowcase.tsx");
global.IS_REACT_ACT_ENVIRONMENT = true;
const originalError = console.error;
beforeEach(() =>
  jest.spyOn(console, "error").mockImplementation((...args) => {
    if (
      typeof args[0] === "string" &&
      args[0].startsWith("react-test-renderer is deprecated.")
    )
      return;
    originalError(...args);
  }),
);
const h = React.createElement,
  trees = [];
const wrap = (child, props = {}) =>
  h(
    FoundationUIProvider,
    {
      tokens: lightTokens,
      direction: "ltr",
      locale: "en-US",
      timeZone: "UTC",
      ...props,
    },
    child,
  );
async function render(child, props) {
  let tree;
  await act(async () => {
    tree = create(wrap(child, props));
  });
  trees.push(tree);
  return tree;
}
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const button = (tree, label) =>
  tree.root
    .findAllByType("Pressable")
    .find((n) => n.props.accessibilityLabel === label);
const json = (tree) =>
  JSON.stringify(tree.root.findAllByType("Text").map((n) => n.props.children));
async function press(tree, label) {
  await act(async () => {
    await button(tree, label).props.onPress();
  });
}
afterEach(async () => {
  await act(async () => {
    trees.splice(0).forEach((t) => t.unmount());
  });
  jest.restoreAllMocks();
});

test("real button rejects disabled/loading and stale callback after disable", async () => {
  const action = jest.fn(),
    tree = await render(
      h(UIButton, { label: "Save", disabled: true, onPress: action }),
    );
  await press(tree, "Save");
  expect(action).not.toHaveBeenCalled();
  await act(async () =>
    tree.update(
      wrap(h(UIButton, { label: "Save", loading: true, onPress: action })),
    ),
  );
  await press(tree, "Save");
  expect(action).not.toHaveBeenCalled();
  await act(async () =>
    tree.update(wrap(h(UIButton, { label: "Save", onPress: action }))),
  );
  const old = button(tree, "Save").props.onPress;
  await act(async () =>
    tree.update(
      wrap(h(UIButton, { label: "Save", disabled: true, onPress: action })),
    ),
  );
  await act(async () => old());
  expect(action).not.toHaveBeenCalled();
});
test("same-event repeated async presses dispatch once; unmount aborts and ignores late failure", async () => {
  const d = deferred(),
    action = jest.fn(() => d.promise),
    error = jest.fn(),
    tree = await render(
      h(UIButton, { label: "Save", onPress: action, onError: error }),
    );
  let pending;
  await act(async () => {
    const invoke = button(tree, "Save").props.onPress;
    pending = invoke();
    void invoke();
  });
  expect(action).toHaveBeenCalledTimes(1);
  expect(button(tree, "Save").props.accessibilityState.busy).toBe(true);
  const signal = action.mock.calls[0][0];
  await act(async () => tree.unmount());
  expect(signal.aborted).toBe(true);
  await act(async () => {
    d.reject(Error("private bearer"));
    await pending;
  });
  expect(error).not.toHaveBeenCalled();
});
test("synchronous action throw releases guard, reports raw error to caller and renders only localized safe failure", async () => {
  const failure = Error("Bearer PRIVATE_SECRET"),
    action = jest.fn(() => {
      throw failure;
    }),
    onError = jest.fn(),
    tree = await render(
      h(UIButton, { label: "Save", onPress: action, onError }),
    );
  await press(tree, "Save");
  await press(tree, "Save");
  expect(action).toHaveBeenCalledTimes(2);
  expect(onError).toHaveBeenCalledWith(failure);
  expect(json(tree)).toContain("Unable to complete");
  expect(json(tree)).not.toContain("PRIVATE_SECRET");
  expect(button(tree, "Save").props.accessibilityState.busy).toBe(false);
});
test("controlled field preserves value, labels error, supports RTL and stale disabled event cannot mutate caller", async () => {
  const change = jest.fn(),
    tree = await render(
      h(UIField, {
        label: "الاسم",
        value: "أمل",
        error: "مطلوب",
        onChangeText: change,
      }),
      { direction: "rtl" },
    );
  const input = tree.root.findByType("TextInput"),
    old = input.props.onChangeText;
  expect(input.props.value).toBe("أمل");
  expect(input.props.accessibilityLabel).toBe("الاسم");
  expect(input.props.accessibilityHint).toBe("مطلوب");
  expect(input.props.style.writingDirection).toBe("rtl");
  expect(input.props.allowFontScaling).toBe(true);
  await act(async () => input.props.onChangeText("سارة"));
  expect(change).toHaveBeenCalledWith("سارة");
  expect(tree.root.findByType("TextInput").props.value).toBe("أمل");
  await act(async () =>
    tree.update(
      wrap(
        h(UIField, {
          label: "الاسم",
          value: "أمل",
          disabled: true,
          onChangeText: change,
        }),
      ),
    ),
  );
  await act(async () => old("must ignore"));
  expect(change).toHaveBeenCalledTimes(1);
});
test("retired native field, form child and modal callbacks cannot mutate caller after unmount", async () => {
  const changed = jest.fn(),
    closed = jest.fn();
  let changeForm;
  const tree = await render(
    h(
      React.Fragment,
      null,
      h(UIField, { label: "Loose field", value: "", onChangeText: changed }),
      h(
        UIForm,
        {
          formKey: "a",
          values: { name: "" },
          onChange: changed,
          validate: () => ({}),
          onSubmit: () => {},
          submitLabel: "Save",
        },
        (form) => {
          changeForm = form.change;
          return null;
        },
      ),
      h(UIDialog, { visible: true, title: "Notice", onClose: closed }),
    ),
  );
  const oldField = tree.root.findByType("TextInput").props.onChangeText,
    oldClose = tree.root.findByType("Modal").props.onRequestClose;
  await act(async () => tree.unmount());
  await act(async () => {
    oldField("late");
    changeForm("name", "late");
    oldClose();
  });
  expect(changed).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
});

function FormCaller({ formKey = "a", submit, onError }) {
  const [values, setValues] = React.useState({ name: "" });
  return h(
    UIForm,
    {
      formKey,
      values,
      onChange: setValues,
      onSubmit: submit,
      onError,
      submitLabel: "Submit",
      validate: (v) => (v.name.trim() ? {} : { name: "Name required" }),
    },
    (f) =>
      h(UIField, {
        label: "Name",
        value: f.values.name,
        error: f.errors.name,
        disabled: f.busy,
        onChangeText: (v) => f.change("name", v),
      }),
  );
}
test("actual controlled form validates before submit, snapshots edited value and prevents duplicate submit", async () => {
  const d = deferred(),
    submit = jest.fn(() => d.promise),
    tree = await render(h(FormCaller, { submit }));
  await press(tree, "Submit");
  expect(submit).not.toHaveBeenCalled();
  expect(json(tree)).toContain("Name required");
  await act(async () =>
    tree.root.findByType("TextInput").props.onChangeText("Ada"),
  );
  let pending;
  await act(async () => {
    const handler = button(tree, "Submit").props.onPress;
    pending = handler();
    void handler();
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0]).toEqual({ name: "Ada" });
  expect(Object.isFrozen(submit.mock.calls[0][0])).toBe(true);
  expect(tree.root.findByType("TextInput").props.editable).toBe(false);
  await act(async () => {
    d.resolve();
    await pending;
  });
  expect(button(tree, "Submit").props.accessibilityState.busy).toBe(false);
});
test("form key change aborts previous submit, late error cannot replace new form and new submit remains available", async () => {
  const d = deferred(),
    submit = jest.fn(() => d.promise),
    onError = jest.fn(),
    tree = await render(h(FormCaller, { submit, onError }));
  await act(async () =>
    tree.root.findByType("TextInput").props.onChangeText("Old"),
  );
  let pending;
  await act(async () => {
    pending = button(tree, "Submit").props.onPress();
  });
  const signal = submit.mock.calls[0][1];
  await act(async () =>
    tree.update(
      wrap(h(FormCaller, { formKey: "b", submit: jest.fn(), onError })),
    ),
  );
  expect(signal.aborted).toBe(true);
  await act(async () => {
    d.reject(Error("late private"));
    await pending;
  });
  expect(onError).not.toHaveBeenCalled();
  expect(json(tree)).not.toContain("Unable to complete");
  expect(button(tree, "Submit").props.disabled).toBe(false);
});
test("form synchronous submit failure is visible, observed and retryable", async () => {
  const submit = jest.fn(() => {
      throw Error("sensitive");
    }),
    onError = jest.fn(),
    tree = await render(h(FormCaller, { submit, onError }));
  await act(async () =>
    tree.root.findByType("TextInput").props.onChangeText("Ada"),
  );
  await press(tree, "Submit");
  await press(tree, "Submit");
  expect(submit).toHaveBeenCalledTimes(2);
  expect(onError).toHaveBeenCalledTimes(2);
  expect(json(tree)).toContain("Unable to complete");
  expect(json(tree)).not.toContain("sensitive");
});

function PagingCaller({ queryKey = "a", load, capture }) {
  const paging = useUIPaging({
    queryKey,
    loadPage: load,
    itemKey: (item) => item.id,
  });
  capture(paging);
  return h(UIPagedList, {
    paging,
    label: "Feed",
    itemKey: (v) => v.id,
    renderItem: (v) => h(UIText, null, v.label),
  });
}
test("real paging caller refresh cancels in-flight append and ignores out-of-order page", async () => {
  const requests = [],
    load = jest.fn((cursor, signal) => {
      const d = deferred();
      requests.push({ cursor, signal, ...d });
      return d.promise;
    });
  let paging;
  const tree = await render(
    h(PagingCaller, {
      load,
      capture: (v) => {
        paging = v;
      },
    }),
  );
  await act(async () =>
    requests[0].resolve({
      items: [{ id: "1", label: "Old" }],
      nextCursor: "next",
    }),
  );
  let append;
  await act(async () => {
    append = paging.loadMore();
    void paging.loadMore();
  });
  expect(load).toHaveBeenCalledTimes(2);
  let refresh;
  await act(async () => {
    refresh = paging.refresh();
  });
  expect(requests[1].signal.aborted).toBe(true);
  await act(async () => {
    requests[2].resolve({
      items: [{ id: "2", label: "Fresh" }],
      nextCursor: null,
    });
    await refresh;
  });
  await act(async () => {
    requests[1].resolve({
      items: [{ id: "3", label: "STALE" }],
      nextCursor: "stale",
    });
    await append;
  });
  expect(paging.items.map((v) => v.id)).toEqual(["2"]);
  expect(json(tree)).toContain("Fresh");
  expect(json(tree)).not.toContain("STALE");
  expect(json(tree)).toContain("End of list");
});
test("query replacement aborts old initial load and old result never renders", async () => {
  const requests = [],
    load = (cursor, signal) => {
      const d = deferred();
      requests.push({ cursor, signal, ...d });
      return d.promise;
    };
  let paging;
  const capture = (p) => {
      paging = p;
    },
    tree = await render(h(PagingCaller, { load, capture }));
  await act(async () =>
    tree.update(wrap(h(PagingCaller, { queryKey: "b", load, capture }))),
  );
  expect(requests[0].signal.aborted).toBe(true);
  await act(async () => requests[1].resolve({ items: [], nextCursor: null }));
  await act(async () =>
    requests[0].resolve({
      items: [{ id: "old", label: "Wrong realm" }],
      nextCursor: "old",
    }),
  );
  expect(paging.items).toEqual([]);
  expect(json(tree)).toContain("Nothing here yet");
  expect(json(tree)).not.toContain("Wrong realm");
});
test("saved paging methods are retired across query replacement including a-to-b-to-a", async () => {
  const load = jest.fn(async () => ({
    items: [{ id: "1", label: "row" }],
    nextCursor: "next",
  }));
  let paging;
  const capture = (p) => {
      paging = p;
    },
    tree = await render(h(PagingCaller, { load, capture })),
    old = paging;
  await act(async () =>
    tree.update(wrap(h(PagingCaller, { queryKey: "b", load, capture }))),
  );
  await act(async () => {
    await old.refresh();
    await old.loadMore();
    await old.retry();
  });
  expect(load).toHaveBeenCalledTimes(2);
  await act(async () =>
    tree.update(wrap(h(PagingCaller, { queryKey: "a", load, capture }))),
  );
  await act(async () => {
    await old.refresh();
    await old.loadMore();
    await old.retry();
  });
  expect(load).toHaveBeenCalledTimes(3);
  await act(async () => paging.loadMore());
  expect(load).toHaveBeenCalledTimes(4);
});
test("same-query repeated refresh coalesces one in-flight promise without aborting it", async () => {
  const d = deferred(),
    load = jest.fn(() => d.promise);
  let paging;
  await render(
    h(PagingCaller, {
      load,
      capture: (p) => {
        paging = p;
      },
    }),
  );
  let first, second;
  await act(async () => {
    first = paging.refresh();
    second = paging.refresh();
  });
  expect(first).toBe(second);
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0][1].aborted).toBe(false);
  await act(async () => {
    d.resolve({ items: [], nextCursor: null });
    await first;
  });
});
test("pagination deduplicates item keys and rejects cursor cycles without a retry loop", async () => {
  const load = jest
    .fn()
    .mockResolvedValueOnce({
      items: [{ id: "1", label: "Before" }],
      nextCursor: "a",
    })
    .mockResolvedValueOnce({
      items: [
        { id: "1", label: "Updated" },
        { id: "2", label: "Two" },
      ],
      nextCursor: "b",
    })
    .mockResolvedValueOnce({ items: [], nextCursor: "a" });
  let paging;
  await render(
    h(PagingCaller, {
      load,
      capture: (p) => {
        paging = p;
      },
    }),
  );
  await act(async () => paging.loadMore());
  expect(paging.items.map((v) => v.label)).toEqual(["Updated", "Two"]);
  await act(async () => paging.loadMore());
  expect(paging.failed).toBe(true);
  expect(load).toHaveBeenCalledTimes(3);
  await act(async () => paging.loadMore());
  expect(load).toHaveBeenCalledTimes(3);
});
test("failed refresh retains displayed rows and retry repeats refresh rather than old cursor", async () => {
  const load = jest
    .fn()
    .mockResolvedValueOnce({
      items: [{ id: "1", label: "Retained" }],
      nextCursor: "next",
    })
    .mockRejectedValueOnce(Error("private"))
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  let paging;
  const tree = await render(
    h(PagingCaller, {
      load,
      capture: (p) => {
        paging = p;
      },
    }),
  );
  await act(async () => paging.refresh());
  expect(json(tree)).toContain("Retained");
  expect(json(tree)).not.toContain("private");
  await press(tree, "Retry");
  expect(load.mock.calls.map((v) => v[0])).toEqual([null, null, null]);
  expect(paging.items).toEqual([]);
});
test("theme changes update existing controls; explicit RTL does not mutate native direction", async () => {
  const tree = await render(
    h(UIButton, { label: "Action", onPress: () => {} }),
  );
  await act(async () =>
    tree.update(
      wrap(h(UIButton, { label: "Action", onPress: () => {} }), {
        tokens: darkTokens,
        direction: "rtl",
      }),
    ),
  );
  expect(button(tree, "Action").props.style.backgroundColor).toBe(
    darkTokens.color.primary,
  );
  expect(button(tree, "Action").props.style.minHeight).toBeGreaterThanOrEqual(
    48,
  );
  expect(tree.root.findByType("Text").props.allowFontScaling).toBe(true);
  expect(nativeDirectionStatus("rtl", false)).toBe("restart-required");
  expect(nativeDirectionStatus("rtl", true)).toBe("aligned");
  expect(
    tokensFromTCM({
      variant: "dark",
      colors: {
        gray800: "text",
        gray400: "muted",
        purple500: "brand",
        purple100: "surface",
      },
    }).color.primary,
  ).toBe("brand");
});
test("dialog action blocks request-close, advertises modal and hidden dialog unmount aborts action", async () => {
  const d = deferred(),
    action = jest.fn(() => d.promise),
    close = jest.fn(),
    props = {
      visible: true,
      title: "Confirm",
      onClose: close,
      action: { label: "Confirm", onPress: action },
    },
    tree = await render(h(UIDialog, props, h(UIText, null, "Body")));
  expect(
    tree.root
      .findAllByType("View")
      .some((v) => v.props.accessibilityViewIsModal),
  ).toBe(true);
  let pending;
  await act(async () => {
    const staleClose = tree.root.findByType("Modal").props.onRequestClose;
    pending = button(tree, "Confirm").props.onPress();
    staleClose();
  });
  await act(async () => tree.root.findByType("Modal").props.onRequestClose());
  expect(close).not.toHaveBeenCalled();
  await act(async () =>
    tree.update(wrap(h(UIDialog, { ...props, visible: false }))),
  );
  expect(action.mock.calls[0][0].aborted).toBe(true);
  expect(tree.toJSON()).toBe(null);
  await act(async () => {
    d.resolve();
    await pending;
  });
});
test("loading, empty and error expose accessible state and optional retry", async () => {
  const retry = jest.fn(),
    tree = await render(
      h(
        React.Fragment,
        null,
        h(UILoading),
        h(UIEmpty),
        h(UIError, { onRetry: retry }),
      ),
    );
  expect(
    tree.root
      .findAllByType("View")
      .some((v) => v.props.accessibilityState?.busy),
  ).toBe(true);
  expect(
    tree.root
      .findAllByType("Text")
      .some((v) => v.props.accessibilityRole === "alert"),
  ).toBe(true);
  await press(tree, "Retry");
  expect(retry).toHaveBeenCalledTimes(1);
});
test("old native modal close/escape callbacks cannot close a reopened visibility cycle", async () => {
  const close = jest.fn(),
    props = { visible: true, title: "Dialog", onClose: close },
    tree = await render(h(UIDialog, props)),
    oldClose = tree.root.findByType("Modal").props.onRequestClose,
    oldEscape = tree.root
      .findAllByType("View")
      .find((v) => v.props.accessibilityViewIsModal)
      .props.onAccessibilityEscape;
  await act(async () =>
    tree.update(wrap(h(UIDialog, { ...props, visible: false }))),
  );
  await act(async () => tree.update(wrap(h(UIDialog, props))));
  await act(async () => {
    oldClose();
    oldEscape();
  });
  expect(close).not.toHaveBeenCalled();
  await act(async () => tree.root.findByType("Modal").props.onRequestClose());
  expect(close).toHaveBeenCalledTimes(1);
});
test("Intl formats explicit locale/timezone and unsupported never masquerades as localized result", () => {
  expect(formatUINumber(1234.5, "de-DE").text).toBe("1.234,5");
  expect(
    formatUIDate(0, "en-US", "UTC", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).text,
  ).toContain("1970");
  expect(formatUIDate(0, "en-US", "not/a-zone")).toEqual({
    status: "unsupported",
    text: "1970-01-01T00:00:00.000Z",
  });
  expect(formatUINumber(NaN, "en-US").status).toBe("invalid");
  expect(formatUIDate(NaN, "en-US", "UTC").status).toBe("invalid");
  const original = global.Intl;
  global.Intl = undefined;
  try {
    expect(formatUINumber(10, "en-US")).toEqual({
      status: "unsupported",
      text: "10",
    });
    expect(formatUIDate(0, "en-US", "Asia/Shanghai").status).toBe(
      "unsupported",
    );
  } finally {
    global.Intl = original;
  }
});
test("package showcase consumes actual controls/paging ports, shows validation and resets state for a new query key", async () => {
  const submit = jest.fn(),
    loadPage = jest.fn(async () => ({
      items: [{ id: "1", label: "From actual supplied port" }],
      nextCursor: null,
    })),
    props = { queryKey: "a", loadPage, onSubmit: submit },
    tree = await render(h(UIShowcase, props));
  expect(json(tree)).toContain("From actual supplied port");
  expect(json(tree)).toContain("font registration pending");
  await press(tree, "Submit");
  expect(submit).not.toHaveBeenCalled();
  await act(async () =>
    tree.root.findByType("TextInput").props.onChangeText("Ada"),
  );
  await press(tree, "Submit");
  expect(submit.mock.calls[0][0]).toEqual({ name: "Ada" });
  expect(json(tree)).toContain("Submitted");
  await press(tree, "Show notice");
  expect(tree.root.findByType("Modal").props.visible).toBe(true);
  await act(async () =>
    tree.update(wrap(h(UIShowcase, { ...props, queryKey: "b" }))),
  );
  expect(tree.root.findByType("TextInput").props.value).toBe("");
  expect(json(tree)).not.toContain("Submitted");
  expect(tree.root.findAllByType("Modal")).toHaveLength(0);
});
test("showcase host controls, form and notices share the actual list header; dialog stays outside the list", async () => {
  const hostAction = jest.fn(),
    submit = jest.fn(),
    loadPage = jest.fn(async () => ({
      items: [{ id: "row", label: "List row" }],
      nextCursor: null,
    })),
    tree = await render(
      h(UIShowcase, {
        queryKey: "header-layout",
        loadPage,
        onSubmit: submit,
        header: h(UIButton, { label: "Host control", onPress: hostAction }),
      }),
    );
  const list = tree.root.findByType("FlatList");
  expect(React.isValidElement(list.props.ListHeaderComponent)).toBe(true);
  expect(list.findAllByType("TextInput")).toHaveLength(1);
  expect(list.findAllByType("Image")).toHaveLength(1);
  expect(list.findAllByType("ScrollView")).toHaveLength(0);
  expect(tree.root.findAllByType("ScrollView")).toHaveLength(0);
  await press(tree, "Host control");
  expect(hostAction).toHaveBeenCalledTimes(1);
  await act(async () =>
    list.findByType("TextInput").props.onChangeText("Heading"),
  );
  await press(tree, "Submit");
  expect(submit.mock.calls[0][0]).toEqual({ name: "Heading" });
  const texts = list.findAllByType("Text").map((n) => n.props.children);
  expect(texts.indexOf("Host control")).toBeLessThan(
    texts.indexOf("Shared UI"),
  );
  expect(texts.indexOf("Submitted")).toBeLessThan(texts.indexOf("List row"));
  await press(tree, "Show notice");
  expect(tree.root.findAllByType("Modal")).toHaveLength(1);
  expect(list.findAllByType("Modal")).toHaveLength(0);
});
test("paged list header retains controlled input during error-to-data update and keeps retry in scroll content", async () => {
  function Header() {
    const [value, setValue] = React.useState("");
    return h(UIField, { label: "Host heading", value, onChangeText: setValue });
  }
  const retry = jest.fn(),
    paging = {
      items: [],
      loading: false,
      refreshing: false,
      failed: true,
      hasMore: false,
      refresh: jest.fn(),
      loadMore: jest.fn(),
      retry,
    },
    props = {
      paging,
      itemKey: (item) => item.id,
      label: "Items",
      header: h(Header),
      renderItem: (item) => h(UIText, null, item.label),
    },
    tree = await render(h(UIPagedList, props));
  await act(async () =>
    tree.root.findByType("TextInput").props.onChangeText("Keep heading"),
  );
  const list = tree.root.findByType("FlatList");
  expect(
    list
      .findAllByType("Pressable")
      .some((n) => n.props.accessibilityLabel === "Retry"),
  ).toBe(true);
  await press(tree, "Retry");
  expect(retry).toHaveBeenCalledTimes(1);
  await act(async () =>
    tree.update(
      wrap(
        h(UIPagedList, {
          ...props,
          paging: {
            ...paging,
            failed: false,
            items: [{ id: "1", label: "Loaded row" }],
          },
        }),
      ),
    ),
  );
  expect(tree.root.findByType("TextInput").props.value).toBe("Keep heading");
  expect(tree.root.findAllByType("FlatList")).toHaveLength(1);
  expect(tree.root.findAllByType("ScrollView")).toHaveLength(0);
  expect(json(tree)).toContain("Loaded row");
});
