/** Owned loopback TLS site for anonymous consumer qualification, not a business API. */
import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import { createPrivateKey, X509Certificate } from "node:crypto";

const [directory, rawPort = "19443", ...extra] = process.argv.slice(2);
const port = Number(rawPort);
if (
  extra.length ||
  !directory ||
  !path.isAbsolute(directory) ||
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535
)
  throw Error(
    "Use sdk-consumer-site absolute-private-directory [loopback-port]",
  );
const owner = fs.lstatSync(directory);
if (
  !owner.isDirectory() ||
  owner.isSymbolicLink() ||
  owner.uid !== process.getuid() ||
  (owner.mode & 0o777) !== 0o700
)
  throw Error("Owned private TLS directory required");
function read(name) {
  const file = path.join(directory, name),
    stat = fs.lstatSync(file);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1 ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o777) !== 0o600 ||
    stat.size > 65536
  )
    throw Error("Owned bounded TLS input required");
  return fs.readFileSync(file);
}
const key = read("key.pem"),
  cert = read("certificate.pem"),
  certificate = new X509Certificate(cert);
if (!certificate.checkPrivateKey(createPrivateKey(key)))
  throw Error("TLS key and certificate differ");
const body = JSON.stringify({
  status: "ok",
  purpose: "local-anonymous-sdk-consumer-qualification",
  businessAuthentication: false,
});
const server = https.createServer({ key, cert }, (request, response) => {
  if (request.method !== "GET" || request.url !== "/healthz") {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(body);
});
server.listen(port, "127.0.0.1", () => {
  console.log(
    JSON.stringify({
      status: "listening",
      origin: `https://127.0.0.1:${port}/`,
      certificateSHA256: certificate.fingerprint256
        .replaceAll(":", "")
        .toLowerCase(),
      pid: process.pid,
      scope: "Local TLS diagnostic only; native TLS trust not qualified",
    }),
  );
});
process.once("SIGTERM", () => server.close());
