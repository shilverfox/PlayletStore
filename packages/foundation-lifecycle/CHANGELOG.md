# Changelog

## 0.1.0-next.0

- Publish compiled ESM/full declarations with exact public Core dependency.
- Preserve existing snapshot, realm/sequence, resource policies and disposal API.
- Fix confirmed reentrant event ordering, old background cleanup releasing later
  foreground resources, and startup buffering being overtaken by newer events.
- Establish terminal before external teardown/cleanup to fence new subscriptions.
- Bound the new synchronous reentrant queue/drain using buffer-overflow terminal.
