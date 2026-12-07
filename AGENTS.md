# Repository Engineering Rules

## 1. Documentation Sync Is Mandatory After Code / Foundation Changes
- After modifying code—**especially any change affecting foundation packages (`packages/foundation-*`), native engines/bridges (Android / iOS / HarmonyOS), CI release quality gates, or measured performance/size baselines**—you MUST update and commit the corresponding documentation before finishing and pushing:
  - `README.md` (English default) and `README.zh-CN.md` (Chinese mirror): keep architecture diagrams, capability matrices, measured baselines, and caveats strictly in sync with the real code.
  - `CHANGELOG.md`: record notable foundation, engine, CI, and bug-fix milestones.
  - Relevant package or verification docs under `docs/` when contracts or commands change.
- Never report a foundation/architecture change as fully synced until both code and documentation are updated, committed, and pushed to `origin/main`.
