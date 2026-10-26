import fs from "node:fs";
import path from "node:path";
import { packPackages } from "./pack-packages.mjs";
import { verifyInstalled } from "../../tests/consumers/native-consumer/verify-installed.mjs";
import { directInvocation, root } from "./catalog.mjs";

/** Generator + installed JS profile check; it does not build or run native apps. */
export function checkNativeConsumerProfile() {
  const archive = packPackages().find(
    (item) => item.name === "@foundation/connectivity",
  );
  if (!archive) throw Error("Connectivity delivery package is missing");
  const receipt = verifyInstalled(archive.path);
  const output = path.join(root, "artifacts/foundation-v2");
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(
    path.join(output, "consumer-profile-verification.json"),
    JSON.stringify(receipt, null, 2) + "\n",
  );
  return receipt;
}

if (directInvocation(import.meta.url))
  console.log(JSON.stringify(checkNativeConsumerProfile(), null, 2));
