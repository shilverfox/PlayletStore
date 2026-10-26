# Changelog

## 0.1.0-next.0

- Extract the complete camera/QR permission bridge and shared physical broker
  into native Android/iOS libraries, preserving protocol 1, four bridge methods,
  cancellation ownership, preference data and platform lifecycle behavior.
- Add immutable Android native availability configuration with first-use
  freezing; default registration adopts trusted Application policy or freezes
  unavailable. JS cannot change the policy.
- Deliver default iOS Production, explicit Camera, and a HostVariants helper for
  configuration-specific source and framework selection in one static-Pods host.
- Keep native scanner calls on the same packaged physical gate. Test snapshots
  and platform ports remain development-only, outside the delivered package.
- Extract Harmony's complete bridge, C++ metadata and physical broker into one
  HAR with an exact NativeLifecycle dependency. Native-only first-use policy
  defaults to unavailable; no camera/access API runs under that policy.
- Strengthen Harmony UI admission from an Ability-name set to a real current
  context/stage/page lease. Cancel or destroy before scheduled dispatch prevents
  starting UI; once started, the OS callback still owns physical gate release.
  These are explicit fixes to old behavior, not unchanged-source claims.
