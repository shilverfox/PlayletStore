# Changelog

## 0.1.0-next.1

Pin the NativeImage .2 optional peer for the three-platform identity cleanup implementation.


## 0.1.0-next.0

- First versioned ESM/declaration delivery of the existing Image controller,
  scoped loader, native bindings, identity cleanup and React component.
- Publish explicit root, `/native`, `/identity` and `/FoundationImage` entries;
  native implementation remains a separately versioned dependency.
- Reject missing identity capability metadata with the documented unsupported
  error rather than an incidental JavaScript TypeError.
- Omit an absent optional cache policy when constructing a controlled request;
  retain strict own-source type checking and the existing default behavior.
- Preserve Harmony's URI-only capability boundary; no mobile token/identity-v2
  parity is claimed.
