# @foundation/native-image

Native-only image provider. Install the exact npm dependency and link the
Android library, iOS Pod, or Harmony HAR. This package has no JavaScript root
entry; the existing `@foundation/image` source facade is a separate migration.

Android and iOS retain the controlled image token/view bridge and durable
identity cleanup protocol 2. Installation material is configured through trusted
native code, never through RN request payloads. Public images do not require a
Session identity. Missing private identity configuration fails closed.

Harmony retains its existing `resolve` / local URI bridge, scoped cancellation,
and public/private cache clearing. It does not advertise mobile token rendering
or durable identity cleanup protocol 2. Consumers must inspect capabilities and
reject unsupported private identity workflows.

Transport configuration defaults to HTTPS. A native internal host may explicitly
configure its previous development allowance. Production hosts retain HTTPS-only
policies. JavaScript cannot change native host transport configuration.

Cache roots, ownership, budgets and recovery formats remain platform-specific.
Platform API declarations are reviewed separately from JS public API snapshots.

## Platform integration

- [Android](ANDROID.md)
- [iOS](IOS.md)
- [Harmony legacy URI HAR](harmony/README.md)
