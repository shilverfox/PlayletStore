import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
const chunk = Buffer.alloc(65536);
for (let i = 0; i < chunk.length; i++) chunk[i] = i % 251;
const sizes = [8 * 1048576, 16 * 1048576];
const hashes = Object.fromEntries(
  sizes.map((size) => {
    const h = createHash("sha256");
    for (let n = 0; n < size; n += chunk.length) h.update(chunk);
    return [size, h.digest("hex")];
  }),
);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export function createTransferDiagnosticServer({ tlsEnabled = false } = {}) {
  const runs = new Map();
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const run = url.searchParams.get("run") ?? "manual";
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(run)) {
        res.writeHead(400).end();
        return;
      }
      if (!runs.has(run)) {
        if (runs.size >= 100) runs.delete(runs.keys().next().value);
        runs.set(run, { requests: {}, aborted: 0, bytes: 0 });
      }
      const stats = runs.get(run);
      const json = (value, status = 200) => {
        res.writeHead(status, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify(value));
      };
      if (url.pathname === "/meta") {
        json({ sizes, hashes, tlsEnabled });
        return;
      }
      if (url.pathname === "/counts") {
        json(stats);
        return;
      }
      stats.requests[url.pathname] = (stats.requests[url.pathname] ?? 0) + 1;
      req.on("aborted", () => stats.aborted++);
      if (url.pathname === "/redirect-target") {
        json({ unexpectedFollow: true });
        return;
      }
      if (url.pathname.endsWith("/redirect")) {
        res.writeHead(302, { location: `/redirect-target?run=${run}` }).end();
        return;
      }
      if (url.pathname.startsWith("/download")) {
        const size = Number(url.searchParams.get("size") ?? sizes[0]);
        if (!sizes.includes(size)) {
          json({ error: "size" }, 400);
          return;
        }
        res.writeHead(200, {
          "content-length": size,
          "content-type": "application/octet-stream",
          "cache-control": "no-store",
        });
        for (
          let sent = 0;
          sent < size && !res.destroyed;
          sent += chunk.length
        ) {
          if (url.pathname.endsWith("/broken") && sent >= size / 2) {
            res.destroy();
            return;
          }
          if (!res.write(chunk))
            await new Promise((resolve) => {
              const done = () => {
                res.off("drain", done);
                res.off("close", done);
                resolve();
              };
              res.once("drain", done);
              res.once("close", done);
            });
          if (url.pathname.endsWith("/slow")) await wait(10);
        }
        res.end();
        return;
      }
      if (!url.pathname.startsWith("/upload/")) {
        json({ error: "route" }, 404);
        return;
      }
      const type = String(req.headers["content-type"] ?? "");
      const boundary =
        /^multipart\/form-data; boundary=([A-Za-z0-9-]{1,100})$/.exec(
          type,
        )?.[1];
      const hash = createHash("sha256");
      let fileBytes = 0,
        total = 0,
        buffer = Buffer.alloc(0),
        state = "boundary",
        field = null,
        fieldValue = "",
        fileName = null;
      const fields = {};
      const marker = boundary ? Buffer.from(`\r\n--${boundary}`) : null;
      const consume = (part) => {
        if (field === "file") {
          hash.update(part);
          fileBytes += part.length;
        } else {
          fieldValue += part.toString("utf8");
          if (Buffer.byteLength(fieldValue) > 65536) throw Error("field limit");
        }
      };
      for await (const data of req) {
        total += data.length;
        stats.bytes += data.length;
        if (total > 17 * 1048576) throw Error("body limit");
        if (url.pathname.endsWith("/slow")) await wait(20);
        if (!boundary) {
          hash.update(data);
          fileBytes += data.length;
          continue;
        }
        buffer = Buffer.concat([buffer, data]);
        while (true) {
          if (state === "boundary") {
            const end = buffer.indexOf("\r\n");
            if (end < 0) break;
            const line = buffer.subarray(0, end).toString();
            if (line === `--${boundary}--`) {
              state = "done";
              buffer = buffer.subarray(end + 2);
              break;
            }
            if (line !== `--${boundary}`) throw Error("boundary");
            buffer = buffer.subarray(end + 2);
            state = "headers";
          }
          if (state === "headers") {
            const end = buffer.indexOf("\r\n\r\n");
            if (end < 0) {
              if (buffer.length > 8192) throw Error("headers");
              break;
            }
            const text = buffer.subarray(0, end).toString();
            const name = /name="([A-Za-z0-9_.-]+)"/.exec(text)?.[1];
            fileName =
              /filename="([A-Za-z0-9_.-]+)"/.exec(text)?.[1] ?? fileName;
            field = text.includes("filename=") ? "file" : name;
            if (!field) throw Error("field");
            fieldValue = "";
            buffer = buffer.subarray(end + 4);
            state = "data";
          }
          if (state === "data") {
            const end = buffer.indexOf(marker);
            if (end < 0) {
              const count = buffer.length - marker.length;
              if (count > 0) {
                consume(buffer.subarray(0, count));
                buffer = buffer.subarray(count);
              }
              break;
            }
            consume(buffer.subarray(0, end));
            if (field !== "file") fields[field] = fieldValue;
            buffer = buffer.subarray(end + 2);
            state = "boundary";
            continue;
          }
          if (state === "done") break;
        }
      }
      if (boundary && state !== "done") throw Error("incomplete multipart");
      if (url.pathname.endsWith("/large")) {
        res.end("x".repeat(16384));
        return;
      }
      json({
        size: fileBytes,
        sha256: hash.digest("hex"),
        fields,
        fileName,
        wireBytes: total,
        multipart: !!boundary,
      });
    } catch {
      if (!res.destroyed) res.writeHead(400).end("invalid transfer");
    }
  });
  server.requestTimeout = 120000;
  server.headersTimeout = 10000;
  return server;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const tlsEnabled = process.argv.includes("--tls");
  const server = createTransferDiagnosticServer({ tlsEnabled });
  if (tlsEnabled) {
    const dir = mkdtempSync(join(tmpdir(), "foundation-transfer-tls-"));
    const key = join(dir, "key.pem"),
      cert = join(dir, "cert.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
      ],
      { stdio: "ignore" },
    );
    const tls = createTlsServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      server.listeners("request")[0],
    );
    tls.listen(9701, "127.0.0.1");
    process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(0));
  }
  server.listen(9700, "127.0.0.1", () =>
    console.log("Transfer diagnostics listening on loopback port 9700"),
  );
}
