# Changelog

## 0.1.0-next.2

Add Harmony durable identity cleanup and trusted native Session provider; native-security supplies protected metadata. Existing Android/iOS formats are retained.


## 0.1.0-next.1

- Update exact shared Storage dependency to 0.1.0-next.1 for the independent native file primitive; Image native implementation remains unchanged.
- Harmony Image HAR retains its independently recorded 0.1.0-next.0 version.

## 0.1.0-next.0

- Extract existing image implementations into independent Android/iOS/Harmony
  libraries; keep each platform's existing bridge protocol and persistence format.
- Separate shared mobile storage primitives into an exact versioned dependency.
- Add trusted native host configuration with a default HTTPS transport policy.
- Harmony does not gain mobile token/identity cleanup parity through extraction.
