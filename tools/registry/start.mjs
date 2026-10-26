import path from "node:path";
import { spawn } from "node:child_process";
import { service, prepare } from "./config.mjs";
const state = process.env.FOUNDATION_REGISTRY_STATE;
if (!state)
  throw Error(
    "FOUNDATION_REGISTRY_STATE must point to a persistent directory outside the checkout",
  );
const config = prepare(
  state,
  Number(process.env.FOUNDATION_REGISTRY_PORT ?? 4873),
);
const child = spawn(
  process.execPath,
  [
    path.join(service, "node_modules/verdaccio/bin/verdaccio"),
    "--config",
    config,
  ],
  { stdio: "inherit" },
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 1));
