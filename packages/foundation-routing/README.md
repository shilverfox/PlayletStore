# @foundation/routing

Version `0.1.0-next.0`. ESM and declarations for mixed native/module routing and the native durable deep-link inbox protocol.

```ts
import { RouteRegistry, MixedRouter, RoutingError, parseDeepLink } from '@foundation/routing';
import { DeepLinkInboxClient, DeepLinkInboxCoordinator, DeepLinkInboxError } from '@foundation/routing/deep-link-inbox';
```

The root exports route definitions, registry, routing snapshots, outcomes and host navigation interfaces. The `./deep-link-inbox` entry exports the native inbox client/coordinator and protocol types. The host injects navigation, current app/environment/session/module ownership, schemas and native inbox methods. Route admission is rechecked against current ownership; a parsed URL is not authority to run a module. The native inbox and its protected persistent storage are provided by the application, not implemented by this JS package.

There are no third-party runtime dependencies. Only six registered product modules and their declarations are emitted. Test runners, native harnesses and fixtures are excluded. Packaging does not establish native persistence, de-duplication or OS ingress acceptance.
