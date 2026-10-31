# @foundation/native-http

Native-only HTTP and file-transfer implementation. RN bridge name remains
`FoundationNetwork`. No JavaScript root entry is provided.

Android/iOS retain v1 request/download/upload and v2 requestFenced plus durable
identity retirement. V2 requests obtain authorization through a trusted,
synchronous native Session provider at dispatch and result publication. Legacy
v1 headers remain compatible; v2 markers are rejected on v1 entry points.
Missing Session services fail closed with E_SESSION_UNAVAILABLE.

Android/iOS also provide V3 managed requests, upload selection, downloads,
identity admission/cleanup and controlled Release transfers. V3 authorization
uses the current native Session authority and the owning resource lease;
cancellation must drain the physical transfer before releasing borrowed files.
External control-plane authorization is separately restricted by compiled host
policy. It does not expose native Session credentials to JavaScript.

Harmony retains v1 transfers and does not advertise mobile fenced Session v2.
It cannot replace missing native Session authorization with JS credentials.
Harmony does not provide the Android/iOS candidate3 managed-transfer contract.

Default transport is HTTPS. Host lifecycle, authoritative Session persistence,
Boot/Session locks and application policy remain trusted native integrations.
Provider callbacks must execute synchronously under the existing native locks;
they must not retain callbacks or turn authorization into an async snapshot.

Platform build, installed consumer, runtime and signed release evidence are
recorded separately. Platform guides accompany the final published files.
