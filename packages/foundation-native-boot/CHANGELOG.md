# Changelog

## 0.1.0-next.1

Add Harmony native-only atomic Session transaction gate on the authenticated Boot ledger and existing OS lock. RN bridge and Android/iOS storage identities are preserved.


## 0.1.0-next.0

- Extract the complete Android/iOS/Harmony Boot ledger and eleven-method bridge
  into an independent native source package.
- Preserve existing storage/crypto domains, recovery and release journal rules.
- Keep trusted enrollment preflight and host identity policy in native adapters;
  do not introduce a JS configuration setter or a replacement Session authority.
- Record source tests, native builds, external consumption and OS recovery as
  distinct verification scopes.
