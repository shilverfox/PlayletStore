# Changelog

## 0.1.0-next.0

- Initial explicit public ESM and declaration delivery of the existing product implementation.
- Pin internal dependencies and publish only the reviewed product source graph.

- Add optional, explicitly linked Android/iOS Scanner and V3 DevTools Bridge in the existing package; default installation remains non-autolinking.
- Add React-free `./devtools` signed-bundle controller using public installation, Federation and native Session/file/transport authorities. Pin full identity/realm and drain outstanding JS work; reject stale scans before opening camera.
- Extract Main host scanners into the shared Scanner implementation; Main keeps thin compatibility facades. Production does not select these libraries.
