# @foundation/native-network

Versioned JavaScript adapters for the native `FoundationNetwork` bridge. Compiled
ESM/declarations; no React Native runtime import. The host injects bindings.

```js
import {
  createNativeNetworkTransport,
  createNativeDownloader,
  createNativeUploader,
} from "@foundation/native-network";
import { createFencedNativeSessionNetworkProvider } from "@foundation/native-network/fenced";
```

The root entry keeps v1 request/download/upload, scoped cancellation, bounded
responses and filtered progress. `/fenced` contains the original complete v2
Session provider extracted from the host, with strict Zod capability/response/
retirement validation. It uses the same versioned `@foundation/network` client
and error identity, never a copied Network implementation. Zod 4.3.6 is an exact
runtime dependency; the delivery toolchain also verifies this installed version.

For native integration install `@foundation/native-http@0.1.0-next.4` and its exact
Storage dependency, then follow those platform guides. The native peer is optional
for custom bindings/portable tests; installation alone does not supply a Session
producer. The fenced factory refuses missing capabilities without a v1 fallback.
Harmony currently has no native Session fenced v2 and must reject this factory.

Only `requestFenced` has v2 admission at native dispatch and result publication.
Download/upload remain v1 with caller-managed headers. Never present their v1
cancelScope as durable identity retirement. The v2 adapter rejects JS Authorization,
checks the captured public fence at delivery, validates exact retirement receipts
and awaits issued native cancellation during disposal. Native credentials stay
behind the trusted producer. Public Session DTOs/identity serialization are SDK
contracts; Session storage/coordinator implementations remain separate.

Internal HTTP options do not relax a production native host's HTTPS policy.
Observer timeout/abort does not reverse durable retirement or prove that the
physical network task drained. Native provider locking, TLS, runtime registration
and device lifecycle require platform acceptance beyond JS contract tests.

Session V3 宿主请使用公开 [`./v3` 接入指南](./V3.md)，包含实际 NetworkClient、受控下载、系统文件选择与上传；旧 fenced 入口保留给 V2。

V3 runtime disposal retains the original `requestV3` reply promise through observer timeout and cancellation acknowledgement. It waits that raw reply and cancellation ACK before settling. Native callback/FD settlement is a separate physical boundary; neither the JS promise nor cancellation ACK proves it. Public API and provider/capability timeout defaults are unchanged.
