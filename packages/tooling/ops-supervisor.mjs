#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { rotateCandidate } from "./ops-rotation.mjs";
import {
  createManagedDeployment,
  restoreSnapshot,
  loadDeployment,
} from "./ops-deployment.mjs";
const need = (x, code) => {
  if (!x) throw Error(code);
};
export async function control(root, request) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(path.join(root, ".ops-control.sock"));
    socket.setTimeout(120000);
    let data = "";
    socket.on("connect", () => socket.end(JSON.stringify(request) + "\n"));
    socket.on("data", (chunk) => {
      data += chunk;
      if (data.length > 65536)
        socket.destroy(Error("control-response-too-large"));
    });
    socket.on("timeout", () => socket.destroy(Error("control-timeout")));
    socket.on("error", reject);
    socket.on("end", () => {
      try {
        const result = JSON.parse(data);
        need(result.ok, result.error ?? "control-failed");
        resolve(result.value);
      } catch (e) {
        reject(e);
      }
    });
  });
}
export async function serve(root) {
  loadDeployment(root);
  const managed = await createManagedDeployment(root),
    socketPath = path.join(root, ".ops-control.sock");
  // Lease proves exclusive supervisor ownership before removing a stale socket.
  if (fs.existsSync(socketPath)) {
    need(fs.lstatSync(socketPath).isSocket(), "unsafe-control-path");
    if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath);
  }
  let stopping = false;
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    let data = "";
    socket.setTimeout(125000, () => socket.destroy());
    socket.on("data", (chunk) => {
      data += chunk;
      if (data.length > 16384) socket.destroy();
    });
    socket.on("end", () => {
      void (async () => {
        try {
          const request = JSON.parse(data);
          let value;
          if (request.command === "status") value = managed.status();
          else if (request.command === "quiesce")
            value = await managed.quiesce();
          else if (request.command === "start") value = await managed.start();
          else if (request.command === "backup")
            value = await managed.backup(request.destination);
          else throw Error("unsupported-control-command");
          socket.end(JSON.stringify({ ok: true, value }) + "\n");
        } catch (error) {
          socket.end(
            JSON.stringify({
              ok: false,
              error: /^[a-zA-Z0-9._-]+$/.test(error.message)
                ? error.message
                : "operation-failed",
            }) + "\n",
          );
        }
      })();
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
  fs.chmodSync(socketPath, 0o600);
  try {
    await managed.start();
  } catch (error) {
    server.close();
    if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath);
    await managed.close();
    throw error;
  }
  const close = async () => {
    if (stopping) return;
    stopping = true;
    await new Promise((r) => server.close(r));
    await managed.close();
    if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath);
  };
  return { status: managed.status, close };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    need(
      Number(process.versions.node.split(".")[0]) === 24,
      "node-24-required",
    );
    const [command, root, ...rest] = process.argv.slice(2);
    need(root && path.isAbsolute(root), "absolute-deployment-root-required");
    if (command === "overlap" || command === "revoke") {
      need(rest.length === 1, "rotation-request-file-required");
      console.log(
        JSON.stringify(
          rotateCandidate(
            root,
            command,
            JSON.parse(fs.readFileSync(rest[0], "utf8")),
          ),
        ),
      );
    } else if (command === "serve") {
      const s = await serve(root);
      console.log(JSON.stringify({ ok: true, ...s.status() }));
      for (const signal of ["SIGINT", "SIGTERM"])
        process.once(
          signal,
          () =>
            void s.close().then(
              () => process.exit(0),
              () => process.exit(1),
            ),
        );
    } else if (command === "validate")
      console.log(
        JSON.stringify({
          valid: true,
          services: Object.keys(loadDeployment(root).config.services),
        }),
      );
    else if (command === "restore") {
      need(rest.length === 2, "restore-requires-destination-and-digest");
      console.log(
        JSON.stringify(
          restoreSnapshot(root, path.resolve(rest[0]), {
            expectedDigest: rest[1],
          }),
        ),
      );
    } else {
      need(
        ["status", "start", "quiesce", "backup"].includes(command),
        "invalid-command",
      );
      console.log(
        JSON.stringify(
          await control(root, {
            command,
            ...(command === "backup"
              ? { destination: path.resolve(rest[0] ?? "") }
              : {}),
          }),
        ),
      );
    }
  } catch (error) {
    console.error(
      /^[A-Za-z0-9._-]+$/.test(error.message)
        ? error.message
        : "ops-operation-failed",
    );
    process.exitCode = 1;
  }
}
