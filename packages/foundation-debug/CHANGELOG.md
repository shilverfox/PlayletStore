# Changelog

## 0.1.0-next.4

Pair the exact ModuleRuntime .next.3 dependency. Core controller implementation, budgets and declarations are unchanged; this metadata pairing does not establish runtime health.

## 0.1.0-next.3

Add optional finite phase and causeCode diagnostics to controller errors and snapshots. Preserve existing error codes, constructor compatibility and cancellation/settlement behavior; never expose underlying exception messages or credentials.

## 0.1.0-next.2

- Add optional preparation and confirmation phases around the actual execution/ready budget. Cancellation waits for the raw execution job to settle, including late results; timeout cannot leave a detached loader running. Existing callers can omit the added ports.

## 0.1.0-next.0

- Initial explicit public ESM and declaration delivery of the existing product implementation.
- Pin internal dependencies and publish only the reviewed product source graph.
