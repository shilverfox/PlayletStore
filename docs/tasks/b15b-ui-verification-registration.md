# B15b shared UI verification and self-hosted CI registration

This revision registers the accepted foundation-ui source, localization bridge and Root's actual UI host caller. It changes only tooling scheduling and this document. It does not modify UI/native source, Root's host screen/navigation, accepted historical manifests, devices or release services.

## Single scheduling owner

`packages/tooling/foundation-verification-plan.mjs` defines the shared code-owned plan. `verify-foundation.mjs` executes it in this order:

1. Existing Node contract discovery, now including `packages/foundation-ui/resources.test.mjs`. Discovery accepts only `.test.mjs/.test.cjs/.test.ts`, so `.renderer.cjs` stays out of the Node runner. Existing services, native opt-in suites and Harmony test roots are retained.
2. Explicit Jest runs for the existing foundation-module-policy, foundation-app-upgrade and foundation-image suites.
3. One foundation-ui Jest run. Its existing config discovers core and localization renderer suites together; localization is not scheduled again separately.
4. One Root UI host Jest run using `packages/tooling/jest.ui-host.config.cjs` and its actual `ui-host.renderer.cjs` caller.
5. Strict foundation-ui TypeScript and typed ESLint/hooks.

There are eight sequential plan steps: one Node, five React and two UI static steps. `ci-foundation.mjs validate` executes this unified entry once, then retains full app TypeScript as its second outer step. The three React commands formerly scheduled directly by CI are moved into the unified owner, preventing duplicate runs. `validate-contracts.log` contains all unified child output; `validate-types.log` contains app TypeScript. Successful outer checks remain `contracts, types` with `releaseReady:false`; they do not assert production signing or device acceptance.

Each command uses argv with an explicit Node executable and cwd. The shared executor runs real subprocesses, stops immediately on a nonzero status, signal or spawn error, and never runs later checks after failure. CI logs are owner-only, created exclusively and never overwritten. A failed validate does not write a success receipt. Plans are source-controlled; there is no CLI/site configuration skip or test bypass.

## Executed verification and limits

Only the allowed focused regression command was executed:

```sh
node --test packages/tooling/ci-foundation.test.mjs packages/tooling/foundation-verification-plan.test.mjs
```

Result: **36/36 pass, 0 fail, 0 skip** = existing CI protocol 26 plus new plan/execution 10. New tests verify plan/discovery behavior, unique React ownership and actual process execution. Real child scripts exercise success order, immutable 0600 logs, exit 7, self-SIGTERM and ENOENT. CI `run('validate')` integration tests use an isolated temporary checkout with explicitly labeled subprocess stand-ins; they verify failure propagation, no later app-type execution after a unified failure, no success receipt after either failure, and successful nonrelease receipts. These stand-ins are not foundation test runs or native/UI acceptance evidence.

An initial test run had three newline-escaping expectation mistakes in the temporary sentinel assertions; the fixture assertions were fixed, without relaxing production checks. Its log remains alongside the final log.

The full real unified verification and real CI validate were **not executed** in this revision because native inputs were still changing. Root will run them after the source settles. A read-only plan snapshot records the registered commands; it is not a passed validation receipt. Actual React suite counts and the Node counts must be reported separately from their real outputs, not inferred from plan membership.

- [x] UI resource Node discovery and explicit core/localization/host React scheduling.
- [x] UI strict TS/lint in the shared plan, app TS retained in CI.
- [x] One owner per React suite; real subprocess failure/receipt regression coverage.
- [ ] Root stable-source full unified and CI validation execution.
- [ ] Actual self-hosted runner, signing/profile, device and release acceptance remain open.

This registration does not close C14/C15/C33 or transform mocked native primitives into device evidence.
