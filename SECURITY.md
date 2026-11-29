# Security Policy

## Security & Privacy Architecture Highlights

This foundation is engineered around strict commercial mobile security invariants:

- **Zero Cross-Account Leakage (`sessionEpoch` Isolation)**: Account switches (`alice → bob`) and logouts atomically revoke scoped KV storage, private image/video tokens, offline media decryption keys, WebView cookies/storage, push device token bindings (GeTui/APNs/Push Kit), analytics attribution buffers, and background user-scoped tasks.
- **MIIT / Store Privacy Consent Gate (`@foundation/privacy`)**: Tracking, push SDK initialization, and device telemetry are strictly blocked (`E_CONSENT_REQUIRED`) until explicit user consent for the current policy version is granted, and immediately torn down upon revocation.
- **Zero Plaintext Credential Telemetry**: All OTLP `/v1/logs`, `/v1/metrics`, Crash/ANR breadcrumbs, and encrypted ring logs pass through `redactSensitiveFields()` before persistence or upload.
- **Signed Dynamic Modules & Fail-Closed LKG Rollback**: Remote bundles require SHA-256 + signature verification; tampered hashes or invalid signatures are rejected and automatically rolled back to Last-Known-Good (LKG).

## Reporting a Vulnerability

If you discover a security issue in any `@foundation/*` package, native bridge, or console service, please open a private security advisory on GitHub (`https://github.com/shilverfox/PlayletStore/security/advisories/new`) rather than filing a public issue.
