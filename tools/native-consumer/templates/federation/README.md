# Optional Federation profile

This Android/iOS profile retains the independent Connectivity native sample.
The generated Repack configuration calls the installed public
`@foundation/federation-build` factory. Core sharing, peer/version checks and
fallback implementation belong to that versioned package and are not copied.

Install with `npm install` and retain the lock file. The build tool and peers are
needed during native builds, so include development dependencies in build CI.
The exact Core and Federation tool versions are independent of Connectivity.

```sh
npm run typecheck
npm run test:contract
npm run bundle:android
npm run bundle:remote:android
# For iOS use bundle:ios and bundle:remote:ios.
npm run serve:modules
```

Run `npm start` in another terminal for the Repack development host. On Android,
forward both development services with `adb reverse tcp:8081 tcp:8081` and
`adb reverse tcp:9100 tcp:9100`. Build the native application normally; the
Gradle CLI/config and standard iOS bundle phase select Repack. Repack's native
ScriptManager and Connectivity use normal autolinking; do not manually register
duplicate native packages.

`federation/modules.json` declares the sample host and exposed remote. Its
loopback HTTP origin is a local development example. The host's load button
checks the remote identity and public Core constructors, then disposes its
example scope. An unavailable fallback does not satisfy these checks.

Use HTTPS and an explicitly reviewed transport policy for deployed remotes.
This sample is not an OTA authorization, signed-manifest admission, runtime or
native compatibility attestation, rollout, health or rollback system. A raw
incompatible Federation load may enter the RN global error path; a try/catch UI
does not guarantee graceful recovery. Native/OS acceptance and release signing
must be verified separately. Harmony remains on its separate Metro/RNOH profile.
