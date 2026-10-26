# Changelog

## 0.1.0-next.0

- Extract complete Android lifecycle module/package (namespace only) and iOS
  bridge (byte-identical), with independent native build and registration metadata.
- Extract complete Harmony lifecycle bridge and host owner/lease registry into one
  HAR module; host compatibility imports re-export the same singleton and types.
- Supply dedicated ArkTS/C++ registration and explicit publication/API closure.
- Keep native protocol, platform differences, close and admission behavior.
