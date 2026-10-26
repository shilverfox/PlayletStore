// Acceptance-only passive HTTP response observation. It does not replace a loader.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const destination = process.env.FEDERATION_HTTP_EVIDENCE;
if (!destination || !path.isAbsolute(destination))
  throw Error("Absolute evidence directory required");
fs.mkdirSync(destination, { recursive: true });
const originalEmit = http.Server.prototype.emit;
let ordinal = 0;
http.Server.prototype.emit = function (event, ...args) {
  if (event === "request") {
    const [request, response] = args;
    const chunks = [];
    const write = response.write;
    const end = response.end;
    const bytes = (chunk, encoding) =>
      Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(
            chunk,
            typeof encoding === "string" ? encoding : undefined,
          );
    response.write = function (chunk, encoding, callback) {
      if (chunk != null) chunks.push(bytes(chunk, encoding));
      return write.call(this, chunk, encoding, callback);
    };
    response.end = function (chunk, encoding, callback) {
      if (chunk != null && typeof chunk !== "function")
        chunks.push(bytes(chunk, encoding));
      return end.call(this, chunk, encoding, callback);
    };
    response.once("finish", () => {
      const body = Buffer.concat(chunks),
        sha256 = crypto.createHash("sha256").update(body).digest("hex");
      const row = {
        ordinal: ++ordinal,
        at: new Date().toISOString(),
        pid: process.pid,
        method: request.method,
        url: request.url,
        status: response.statusCode,
        headers: response.getHeaders(),
        bytes: body.length,
        sha256,
      };
      if (
        /\.(?:bundle|js|map)(?:\?|$)/.test(request.url) &&
        response.statusCode === 200
      ) {
        row.bodyFile = sha256 + ".bundle";
        fs.writeFileSync(path.join(destination, row.bodyFile), body);
      }
      fs.appendFileSync(
        path.join(destination, "responses.jsonl"),
        JSON.stringify(row) + "\n",
      );
    });
  }
  return originalEmit.call(this, event, ...args);
};
