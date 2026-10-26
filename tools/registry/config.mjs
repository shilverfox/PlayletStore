import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
export const service = fileURLToPath(
  new URL("../../services/package-registry/", import.meta.url),
);
export function prepare(state, port = 4873) {
  if (!path.isAbsolute(state))
    throw Error("Registry state must be an absolute path");
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("Invalid port");
  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  const auth = path.join(state, "htpasswd");
  if (!fs.existsSync(auth))
    throw Error(
      "Provision publisher first; refusing an empty authentication store",
    );
  fs.mkdirSync(path.join(state, "storage"), { recursive: true, mode: 0o700 });
  const config = fs
    .readFileSync(path.join(service, "config.yaml"), "utf8")
    .replace(
      "storage: ./state/storage",
      `storage: ${JSON.stringify(path.join(state, "storage"))}`,
    )
    .replace("file: ./state/htpasswd", `file: ${JSON.stringify(auth)}`)
    .replace("listen: 127.0.0.1:4873", `listen: 127.0.0.1:${port}`);
  const file = path.join(state, "config.yaml");
  fs.writeFileSync(file, config, { mode: 0o600 });
  return file;
}
