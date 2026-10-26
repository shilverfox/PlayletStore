# @foundation/ui

Version `0.1.0-next.0`. Reusable React Native components, theme, paging and locale formatting. ESM with declarations. Qualified peers are `react@19.2.3` and `react-native@0.84.0` or `0.84.1`; the package does not install a second React or native runtime.

Public entries:

- `@foundation/ui`: theme provider/tokens, text/buttons/fields/forms/dialogs/state components, paging and format helpers.
- `@foundation/ui/theme`, `./components`, `./paging`, `./format`: the corresponding focused modules.

```tsx
import { FoundationUIProvider, lightTokens, UIText } from '@foundation/ui';

export function Page() {
  return (
    <FoundationUIProvider tokens={lightTokens} direction="ltr" locale="en-US" timeZone="UTC">
      <UIText>Application content</UIText>
    </FoundationUIProvider>
  );
}
```

The application supplies its existing theme/localization settings and translated messages. `tokensFromTCM` adapts the host theme without creating a second settings owner. `nativeDirectionStatus` reports whether the configured direction matches native layout; it does not mutate global native RTL settings. Number/date formatting returns an explicit unsupported status where the runtime lacks the requested locale/time zone.

Forms, dialogs and paging receive actual asynchronous ports and AbortSignals. Their cancellation isolates UI lifetime; it does not revoke Session authority, undo server writes or establish network idempotency. Change `queryKey`/`formKey` or remount when account, Session realm, environment or other request ownership changes. A changed callback with the same key is not an ownership transition. Hosts retain safe-area/bar ownership, keyboard offsets and screen-reader/device acceptance.

Only the five general product modules and their declarations ship. The repository-only `UIShowcase`, diagnostic font/resource metadata, sample images, test fixtures and renderers are deliberately absent from exports and the package allowlist. Applications compose their own product screens from the public components. The private showcase can continue serving this repository's diagnostics without becoming a published SDK contract.

This release packages the existing implementation. No test or device acceptance was executed as part of this implementation-only phase.
