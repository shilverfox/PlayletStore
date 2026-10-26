# Changelog

## 0.1.0-next.1

Add Harmony native-only Session access injection, fenced dispatch/publication and durable retirement integration.


## 0.1.0-next.0

- Extract complete native HTTP and v1 transfer implementations from hosts.
- Inject trusted native Session services on mobile; retain original gate and
  retirement logic, owner object capture and terminal settlement semantics.
- Reject v2 reserved markers in v1 entry points; no silent authorization downgrade.
- Harmony retains legacy v1 and rejects unavailable Session v2 explicitly.
