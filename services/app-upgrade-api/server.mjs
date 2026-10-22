import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { createAppUpgradeService } from "./service.mjs";
const secretFile = (file) => {
  const stat = lstatSync(file);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.size > 16384 ||
    (process.platform !== "win32" && (stat.mode & 0o777) !== 0o600)
  )
    throw Error();
  return readFileSync(file, "utf8");
};
let service;
try {
  if (!process.env.APP_UPGRADE_API_CONFIG_FILE) throw Error();
  const configFile = path.resolve(process.env.APP_UPGRADE_API_CONFIG_FILE),
    raw = readFileSync(configFile, "utf8");
  if (raw.length > 65536) throw Error();
  const config = JSON.parse(raw);
  if (
    !config ||
    typeof config !== "object" ||
    Array.isArray(config) ||
    Object.keys(config).some(
      (k) =>
        ![
          "catalog",
          "dataDirectory",
          "signingPrivateKeyFile",
          "signingKeyId",
          "bootstrapTokenFile",
          "port",
          "host",
          "maxTtlMs",
          "maxCredentialTtlMs",
        ].includes(k),
    )
  )
    throw Error();
  const relative = (file) => path.resolve(path.dirname(configFile), file),
    port = Number(process.env.PORT ?? config.port ?? 9900),
    host = process.env.BIND_HOST ?? config.host ?? "127.0.0.1";
  if (
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65535 ||
    typeof host !== "string"
  )
    throw Error();
  service = await createAppUpgradeService({
    ...config,
    dataDirectory: relative(config.dataDirectory),
    signingPrivateKey: secretFile(relative(config.signingPrivateKeyFile)),
    bootstrapToken: secretFile(relative(config.bootstrapTokenFile)).trim(),
  });
  service.server.on("error", () => {
    process.stderr.write("Upgrade API listener failed\n");
    void service.close().finally(() => {
      process.exitCode = 1;
    });
  });
  service.server.listen(port, host, () =>
    process.stdout.write(`Foundation upgrade API listening on port ${port}\n`),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      void service.close().then(
        () => process.exit(0),
        () => process.exit(1),
      );
    });
} catch {
  if (service) await service.close();
  process.stderr.write("Upgrade API configuration rejected\n");
  process.exitCode = 1;
}
