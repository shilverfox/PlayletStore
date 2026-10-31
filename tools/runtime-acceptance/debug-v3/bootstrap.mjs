import { isOwnedScopeDirectory } from "./scope.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { candidateSigningPolicyHash } from "@foundation/federation-build/runtime-identity";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const directory = path.resolve(process.argv[2] ?? "");
if (!isOwnedScopeDirectory(root, directory) || fs.existsSync(directory))
  throw Error("Fresh owned qualification output required");
const pinned = JSON.parse(
  fs.readFileSync(
    path.join(root, "tests/fixtures/debug-v3-qualification-policy.json"),
    "utf8",
  ),
);
const platform = process.argv[3] ?? "android";
if (!["android", "ios"].includes(platform))
  throw Error("Explicit mobile platform required");
const policy = path.join(directory, "policy");
fs.mkdirSync(policy, { recursive: true, mode: 0o700 });
for (const name of [
  "native-host-manifest.json",
  "host-modules.json",
  "module-host-acceptance.json",
])
  fs.copyFileSync(
    path.join(root, "apps/mobile", name),
    path.join(policy, name),
  );
for (const name of [
  "installationFixture.json",
  "configFixture.json",
  "upgradeFixture.json",
])
  fs.copyFileSync(
    path.join(root, "apps/mobile/src/foundation", name),
    path.join(policy, name),
  );
fs.writeFileSync(
  path.join(directory, "pinned-policy.json"),
  JSON.stringify(pinned, null, 2) + "\n",
);
fs.writeFileSync(
  path.join(directory, "build-inputs.json"),
  JSON.stringify(
    {
      appId: pinned[platform].appId,
      platform,
      candidatePolicyHash: candidateSigningPolicyHash(pinned[platform]),
      pinnedPolicyFileSHA256: createHash("sha256")
        .update(
          fs.readFileSync(
            path.join(
              root,
              "tests/fixtures/debug-v3-qualification-policy.json",
            ),
          ),
        )
        .digest("hex"),
    },
    null,
    2,
  ) + "\n",
);
console.log(path.join(directory, "build-inputs.json"));
