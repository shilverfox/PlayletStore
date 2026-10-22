import fs from "node:fs";
import path from "node:path";
import { createTelemetryService } from "./service.mjs";
const configPath = process.env.TELEMETRY_CONFIG;
if (!configPath)
  throw Error("TELEMETRY_CONFIG must point to mounted credential policy");
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const databasePath = process.env.TELEMETRY_DATABASE ?? "/data/telemetry.sqlite";
fs.mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });
const service = createTelemetryService({ ...config, databasePath });
service.server.listen(
  Number(process.env.PORT ?? 9400),
  process.env.HOST ?? "127.0.0.1",
  () => console.log("Foundation telemetry service listening"),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void service.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
