import { readFileSync, lstatSync } from "node:fs";
import path from "node:path";
import { createConfigService } from "./service.mjs";
function secretFile(file) {
  const stat = lstatSync(file);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    (process.platform !== "win32" && (stat.mode & 0o777) !== 0o600)
  )
    throw Error("Secret must be a 0600 regular file");
  return readFileSync(file, "utf8");
}
let service;
try {
  const file = path.resolve(process.env.CONFIG_API_CONFIG_FILE ?? "");
  if (!process.env.CONFIG_API_CONFIG_FILE)
    throw Error("Configuration file required");
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    Object.keys(parsed).some(
      (k) =>
        ![
          "dataDirectory",
          "signingPrivateKeyFile",
          "signingKeyId",
          "bootstrapTokenFile",
          "maxTtlMs",
          "maxCredentialTtlMs",
          "port",
          "host",
        ].includes(k),
    )
  )
    throw Error("Invalid service configuration");
  const relative = (p) => path.resolve(path.dirname(file), p),
    port = Number(process.env.PORT ?? parsed.port ?? 9800),
    host = process.env.BIND_HOST ?? parsed.host ?? "127.0.0.1";
  if (
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65535 ||
    typeof host !== "string"
  )
    throw Error("Invalid listening configuration");
  service = createConfigService({
    ...parsed,
    dataDirectory: relative(parsed.dataDirectory),
    signingPrivateKey: secretFile(relative(parsed.signingPrivateKeyFile)),
    bootstrapToken: secretFile(relative(parsed.bootstrapTokenFile)).trim(),
  });
  service.server.on("error", () => {
    process.stderr.write("Config API listener failed\n");
    void service.close().finally(() => {
      process.exitCode = 1;
    });
  });
  service.server.listen(port, host, () =>
    process.stdout.write(`Foundation config API listening on port ${port}\n`),
  );
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => {
      void service.close().then(
        () => process.exit(0),
        () => process.exit(1),
      );
    });
} catch {
  if (service) await service.close();
  process.stderr.write("Config API configuration rejected\n");
  process.exitCode = 1;
}
