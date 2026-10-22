const React = require("react");
const { create, act } = require("react-test-renderer");
const { createInstance } = require("i18next");
const { I18nextProvider, initReactI18next } = require("react-i18next");
const {
  useFoundationUIStrings,
} = require("../../apps/mobile/src/foundation/ui-localization.ts");
const english = require("../../apps/mobile/src/translations/en-EN.json");
const french = require("../../apps/mobile/src/translations/fr-FR.json");
global.IS_REACT_ACT_ENVIRONMENT = true;
const trees = [];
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
afterEach(async () => {
  await act(async () => trees.splice(0).forEach((t) => t.unmount()));
  jest.restoreAllMocks();
});
const expected = {
  messages: [
    "actionFailed",
    "loading",
    "empty",
    "retry",
    "loadMore",
    "refresh",
    "close",
    "endOfList",
  ],
  labels: [
    "title",
    "name",
    "submit",
    "openDialog",
    "required",
    "dialogTitle",
    "dialogBody",
    "submitted",
    "items",
    "fontPending",
  ],
  screen: [
    "open",
    "back",
    "theme",
    "direction",
    "rtlRestart",
    "titleCaption",
    "appSnapshot",
    "numberLabel",
    "dateLabel",
    "formatUnsupported",
    "blocked",
  ],
};
test("en/fr namespaces contain the same complete typed UI strings and retain old boilerplate resources", () => {
  for (const resource of [english, french]) {
    expect(resource.boilerplate.common_appName.full).toBeTruthy();
    expect(Object.keys(resource.foundation_ui).sort()).toEqual(
      Object.keys(expected).sort(),
    );
    for (const [group, keys] of Object.entries(expected)) {
      expect(Object.keys(resource.foundation_ui[group]).sort()).toEqual(
        [...keys].sort(),
      );
      for (const key of keys)
        expect(resource.foundation_ui[group][key].trim()).not.toBe("");
    }
  }
  expect(english.foundation_ui.labels.name).toBe("Display heading");
  expect(english.foundation_ui.labels.submit).toBe("Update heading");
  expect(english.foundation_ui.labels.submitted).toBe("Heading updated");
});
test("mounted actual React/i18next caller changes every UI group en-to-fr-to-en without a second production owner", async () => {
  const instance = createInstance();
  await instance
    .use(initReactI18next)
    .init({
      lng: "en-EN",
      fallbackLng: "fr-FR",
      defaultNS: "boilerplate",
      resources: { "en-EN": english, "fr-FR": french },
      interpolation: { escapeValue: false },
    });
  let observed,
    mounts = 0;
  function Caller() {
    observed = useFoundationUIStrings();
    React.useEffect(() => {
      mounts++;
    }, []);
    return React.createElement(
      "Text",
      null,
      observed.screen.open,
      observed.labels.submit,
    );
  }
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(
        I18nextProvider,
        { i18n: instance },
        React.createElement(Caller),
      ),
    );
  });
  trees.push(tree);
  for (const [language, resource] of [
    ["en-EN", english],
    ["fr-FR", french],
    ["en-EN", english],
  ]) {
    await act(async () => instance.changeLanguage(language));
    expect(observed.locale).toBe(language);
    expect(observed.direction).toBe(instance.dir(language));
    for (const group of Object.keys(expected))
      expect(observed[group]).toEqual(resource.foundation_ui[group]);
    expect(observed).not.toHaveProperty("timeZone");
  }
  expect(mounts).toBe(1);
});
test("unsupported requested locale uses actual resolved dictionary language and direction without native RTL calls", async () => {
  const instance = createInstance();
  await instance
    .use(initReactI18next)
    .init({
      lng: "ar",
      fallbackLng: "fr-FR",
      defaultNS: "boilerplate",
      resources: { "en-EN": english, "fr-FR": french },
    });
  let observed;
  function Caller() {
    observed = useFoundationUIStrings();
    return null;
  }
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(
        I18nextProvider,
        { i18n: instance },
        React.createElement(Caller),
      ),
    );
  });
  trees.push(tree);
  expect(observed.locale).toBe("fr-FR");
  expect(observed.direction).toBe("ltr");
  expect(observed.labels).toEqual(french.foundation_ui.labels);
});
