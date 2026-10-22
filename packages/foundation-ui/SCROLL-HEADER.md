# C14/C15 single-list scrolling revision

`UIPagedList` accepts `header?: ReactElement`. It includes this element, the explicit refresh button and any error/retry controls inside its actual `FlatList.ListHeaderComponent`. Only the bounded FlatList occupies the main content area; there is no fixed refresh/error panel above it.

`UIShowcase` accepts the same optional `header` prop for the host's real top controls. The injected header, title, static image/font status, controlled form, success notice and dialog-entry button all join that one list header. `UIScreen` keeps `scroll={false}`. The dialog's Modal remains a sibling and may use its own scrollable body; no vertical ScrollView wraps or nests within the main FlatList.

```tsx
<UIShowcase
  queryKey={actualQueryOwnerKey}
  header={<ActualHostControls />}
  loadPage={actualPagePort}
  onSubmit={updateLocalPresentationHeading}
  labels={localizedLabels}
/>
```

The change gives long/large text and host controls the same scrolling region as the rows, instead of consuming a fixed-height area that can squeeze the list. It preserves controlled header state across ordinary pagination/error updates and retains the previous request/form/dialog ownership guards. This is a source layout improvement; it does not claim actual small-screen scrolling, keyboard reachability or font-scale/native accessibility acceptance.

The explicit RN FlatList mock now renders `ListHeaderComponent` as a child. Two new real caller tests check that host actions, field/form, image, notice and retry belong to that header and remain interactive; controlled header input survives error→data updates; the main region has one list and no explicit nested ScrollView; the opened Modal stays outside the list. These tests do not simulate native virtualization or prove on-device scroll reachability.

Verification: **22 core + 3 existing localization = 25/25 React pass**, independently **3/3 resource tests**, strict package TS and typed ESLint/hooks pass. Root owns the real FoundationUIScreen/top-controls integration, navigation, ModuleLab, unified verifier and CI; this revision changes only the foundation-ui package. Previous manifests and archives are retained without edits.

- [x] Optional host header reaches actual FlatList header.
- [x] Showcase controls and list refresh/retry share one scroll region.
- [x] Caller interaction/state-retention regression coverage, TS/lint/resources.
- [ ] Root real-screen integration and A/I/H small-screen/large-type/keyboard/reading-order evidence.

C14/C15 runtime acceptance remains open.
