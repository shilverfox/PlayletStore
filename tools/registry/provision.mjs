// Credentials enter via stdin, never argv, source files or logs.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { service } from "./config.mjs";
const require = createRequire(path.join(service, "package.json"));
const bcrypt = require("bcryptjs");
const state = process.env.FOUNDATION_REGISTRY_STATE;
if (!state || !path.isAbsolute(state))
  throw Error("Absolute FOUNDATION_REGISTRY_STATE is required");
let password = "";
for await (const chunk of process.stdin) password += chunk;
password = password.trimEnd();
if (password.length < 20)
  throw Error("Use a random publisher password of at least 20 characters");
fs.mkdirSync(state, { recursive: true, mode: 0o700 });
// Never accidentally overwrite a live credential file.
fs.writeFileSync(
  path.join(state, "htpasswd"),
  `foundation-publisher:${await bcrypt.hash(password, 10)}\n`,
  { flag: "wx", mode: 0o600 },
);
console.log(
  "Publisher provisioned; password not retained. Keep it in your secret manager.",
);
