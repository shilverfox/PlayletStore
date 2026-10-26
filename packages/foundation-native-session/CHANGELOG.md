# Changelog

## 0.1.0-next.1

Fix Harmony file-lock contention retry for both documented contention codes and guarantee descriptor closure when unlock fails. Preserve storage, key, AAD and protected floor formats. Added failure-path regression coverage. Exclude compiler-generated Harmony BuildProfile from the source publication boundary.


## 0.1.0-next.0

- Extract the complete Android/iOS Session owners into an independently consumable Gradle library and Pod, preserving persistent formats and restricted native HTTP/Debug services.
- Add Harmony native Session protocol 2 with authenticated Boot gate, HUKS-sealed persistence, WAL recovery, protected sequence/hash floor, durable receipts and fenced native service access.
- Publish explicit native source/API boundaries and host initialization contracts. Keep unsupported candidate/schema3 business behavior closed.
- Build integration is included; tests, devices and same-install upgrade acceptance were deferred by user instruction.
