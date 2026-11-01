import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFederationConfig } from "@foundation/federation-build";

const context = path.dirname(fileURLToPath(import.meta.url));
const declaration = JSON.parse(
  fs.readFileSync(
    new URL("./federation/modules.json", import.meta.url),
    "utf8",
  ),
);
export default ({ mode, platform }) => {
  const requested = process.env.FOUNDATION_FEDERATION_REMOTE;
  if (requested !== undefined && requested !== declaration.remote.name)
    throw Error("Unknown declared Federation remote");
  const remote = requested !== undefined;
  return createFederationConfig({
    context,
    mode,
    platform,
    role: remote ? "remote" : "host",
    name: remote ? declaration.remote.name : declaration.hostName,
    entry: remote ? declaration.remote.entry : "./index.js",
    output: {
      path: path.join(
        context,
        "dist/federation",
        platform,
        remote ? declaration.remote.name : "host",
      ),
      // Host chunks use the actual Repack dev-server public path supplied by
      // the start command. This origin only belongs to the example remote.
      ...(remote
        ? {
            publicPath: `${declaration.developmentOrigin}/${platform}/${declaration.remote.name}/`,
          }
        : {}),
    },
    ...(remote
      ? {
          filename: `${declaration.remote.name}.container.bundle`,
          exposes: { [declaration.remote.expose]: declaration.remote.entry },
        }
      : {
          remotes: {
            [declaration.remote.name]:
              `${declaration.remote.name}@${declaration.developmentOrigin}/${platform}/${declaration.remote.name}/mf-manifest.json`,
          },
        }),
  });
};
