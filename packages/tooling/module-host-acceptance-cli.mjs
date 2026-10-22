import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  prepareAcceptance,
  controlAcceptance,
} from "./module-host-acceptance-lifecycle.mjs";
import { bytes, exact } from "./module-host-acceptance-files.mjs";
export function parseAcceptanceArguments(argv) {
  const command = argv[0];
  if (!["prepare", "inspect", "publish", "stop"].includes(command))
    throw Error("acceptance-command-rejected");
  const allowed =
    command === "prepare"
      ? ["--project", "--private-dir", "--public-config", "--input"]
      : command === "publish"
        ? ["--private-dir", "--internal-simulator-fixture"]
        : ["--private-dir"];
  const values = {};
  for (let i = 1; i < argv.length; i += 2) {
    const key = argv[i],
      value = argv[i + 1];
    if (
      !allowed.includes(key) ||
      Object.hasOwn(values, key) ||
      typeof value !== "string" ||
      !value ||
      value.startsWith("--")
    )
      throw Error("acceptance-arguments-rejected");
    values[key] = value;
  }
  const required = allowed.filter(
    (key) => key !== "--internal-simulator-fixture",
  );
  if (required.some((key) => !Object.hasOwn(values, key)))
    throw Error("acceptance-arguments-rejected");
  if (
    values["--internal-simulator-fixture"] !== undefined &&
    values["--internal-simulator-fixture"] !== "true"
  )
    throw Error("acceptance-arguments-rejected");
  return { command, values };
}
export async function runAcceptanceCli(
  argv,
  { output = (value) => console.log(JSON.stringify(value)), onPrepared } = {},
) {
  const { command, values } = parseAcceptanceArguments(argv);
  if (command === "prepare") {
    const spec = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        bytes(values["--input"]),
      ),
    );
    exact(spec, [
      "scope",
      "expectedIdentities",
      "platforms",
      "configuration",
      "ports",
    ]);
    const controller = await prepareAcceptance({
      ...spec,
      project: values["--project"],
      privateDirectory: values["--private-dir"],
      publicConfigPath: values["--public-config"],
    });
    output(controller.inspect());
    onPrepared?.(controller);
    const close = () =>
      void controller
        .close()
        .then(() => {
          process.off("SIGINT", close);
          process.off("SIGTERM", close);
        })
        .catch(() => {
          process.exitCode = 1;
        });
    process.once("SIGINT", close);
    process.once("SIGTERM", close);
    return controller;
  }
  const result = await controlAcceptance(
    values["--private-dir"],
    command,
    command === "publish"
      ? {
          internalSimulatorFixture:
            values["--internal-simulator-fixture"] === "true",
        }
      : {},
  );
  output(result);
  return result;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  runAcceptanceCli(process.argv.slice(2)).catch(() => {
    console.error(
      "acceptance-command-failed; private state retained for owner inspection",
    );
    process.exitCode = 1;
  });
