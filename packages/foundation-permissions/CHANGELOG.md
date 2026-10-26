# Changelog

## 0.1.0-next.0

- Prepare the existing private camera / QR scan facade as a versioned ESM package with complete declarations and an exact optional native peer.
- Preserve status validation, single flight, bounded timeout, disposal and late-result behavior. The active-operation type explicitly includes `undefined` for strict declaration builds; that type edit does not change emitted JS.
- Fix deferred native cancellation to use the operation's saved owner. Mutating a caller-owned cancellation argument after logical completion cannot redirect the native cancellation to another owner. The original failure and independent regression are retained separately from extraction preservation.
- Document native policy, UI ownership, platform settings differences and the limited camera scope. This candidate does not establish completed native integration or real OS permission acceptance.
