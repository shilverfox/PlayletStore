# @foundation/image

Versioned Image SDK: scoped loading/cancellation, request validation, identity
cleanup coordination, native bindings and a React component. The root entry has
no React Native runtime import. Compiled ESM and declarations are published;
consumers never import this repository's TypeScript sources.

```js
import { ImageService, ScopedImageLoader } from "@foundation/image";
import { createImageIdentityCleanup } from "@foundation/image/identity";
import { createScopedNativeImageLoader } from "@foundation/image/native";
import {
  FoundationImage,
  FoundationImageTokenView,
} from "@foundation/image/FoundationImage";
```

See the exported declarations for exact arguments and lifecycle contracts. A
`ScopedImageLoader` accepts the scope contract structurally: the SDK does not
create a second `ModuleScope` implementation. Dispose the owning scope on module
unload; stale requests must not publish into a new owner. Pass the configured loader through the component's `loader` prop for controlled sources; reuse `FoundationImageTokenView` rather
than registering the same native view a second time.

For Android/iOS controlled rendering install `react@19.2.3`, a supported
`react-native@0.84.0` or `0.84.1`, `@foundation/native-image@0.1.0-next.1` and
`@foundation/native-storage@0.1.0-next.1` as direct app dependencies. Follow the
native package's ANDROID.md/IOS.md for linking and trusted installation-provider
configuration. Optional peers allow pure JavaScript adapter consumers; installing
this SDK alone does not install or initialize native services. Private rendering
fails closed when required native installation material is absent.

The `/native` and `/FoundationImage` entries require React Native; React is also
required for the component. Importing the pure root entry does not. Transport
policy is enforced by the native host; request validation does not grant JS the
right to enable cleartext traffic in production.

Harmony currently exposes a URI-based image bridge, without mobile controlled
image tokens or durable identity cleanup v2. Do not select the controlled mobile
adapter based only on the presence of `FoundationImage`: negotiate actual
capabilities. Missing/unsupported identity capabilities produce
`E_IMAGE_IDENTITY_UNSUPPORTED`, including a bridge that omits `capabilities`.

Native library build, installed-package JavaScript tests, component tests and
on-device image decoding are separate verification levels. Consult the main
foundation documentation for current acceptance evidence and outstanding work.
