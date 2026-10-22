import http from "node:http";
import { createHash } from "node:crypto";
import { createDeflate } from "node:zlib";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
const crc32 = (bytes) => {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
};
const chunk = (name, data) => {
  const type = Buffer.from(name),
    body = Buffer.concat([type, data]),
    head = Buffer.alloc(4),
    tail = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
};
/** Valid streaming-generated PNG, including a real 8000² fixture; server memory stays bounded to rows + compressed output. */
export async function fixturePng(width, height, color) {
  const row = Buffer.alloc(1 + width * 4);
  for (let x = 0; x < width; x++) {
    for (let c = 0; c < 4; c++) row[1 + x * 4 + c] = color[c];
  }
  const deflate = createDeflate(),
    chunks = [];
  deflate.on("data", (b) => chunks.push(b));
  for (let y = 0; y < height; y++)
    if (!deflate.write(row)) await once(deflate, "drain");
  deflate.end();
  await once(deflate, "end");
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", Buffer.concat(chunks)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
export async function createImageDiagnosticServer() {
  const colors = {
      public: [36, 106, 190, 255],
      a: [24, 156, 105, 255],
      b: [225, 103, 45, 255],
      two: [146, 62, 180, 255],
    },
    images = {};
  for (const [name, color] of Object.entries(colors))
    images[name] = await fixturePng(32, 32, color);
  const large = await fixturePng(8000, 8000, [35, 35, 35, 255]);
  const decodedLarge = await fixturePng(2048, 2048, [24, 96, 156, 255]);
  let requests = 0,
    privateReads = 0,
    publicReads = 0;
  return http.createServer((req, res) => {
    res.setHeader("Cache-Control", "private, max-age=300");
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/fixtures") {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          public: {
            size: images.public.length,
            sha256: createHash("sha256").update(images.public).digest("hex"),
            width: 32,
            height: 32,
          },
        }),
      );
      return;
    }
    if (url.pathname === "/stats") {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          requests,
          privateReads,
          publicReads,
          syntheticFixture: true,
        }),
      );
      return;
    }
    if (req.method !== "GET") {
      res.writeHead(405);
      res.end();
      return;
    }
    if (
      ![
        "/public.png",
        "/private.png",
        "/private-no-store.png",
        "/oversized.png",
        "/decoded-large.png",
        "/corrupt",
        "/missing",
      ].includes(url.pathname)
    ) {
      res.writeHead(404);
      res.end();
      return;
    }
    requests++;
    if (url.pathname === "/private-no-store.png")
      res.setHeader("Cache-Control", "no-store");
    if (url.pathname === "/missing") {
      res.writeHead(404);
      res.end();
      return;
    }
    let body =
      url.pathname === "/decoded-large.png"
        ? decodedLarge
        : url.pathname === "/oversized.png"
          ? large
          : url.pathname === "/corrupt"
            ? Buffer.from("not-an-image")
            : images.public;
    if (["/private.png", "/private-no-store.png"].includes(url.pathname)) {
      const account = url.searchParams.get("account");
      if (
        !["a", "b"].includes(account) ||
        req.headers.authorization !== `Bearer fixture-image-${account}`
      ) {
        res.writeHead(403);
        res.end();
        return;
      }
      privateReads++;
      body =
        url.searchParams.get("variant") === "two"
          ? images.two
          : images[account];
    } else publicReads++;
    const delay = Number(url.searchParams.get("delayMs") ?? 0);
    if (!Number.isInteger(delay) || delay < 0 || delay > 30000) {
      res.writeHead(400);
      res.end();
      return;
    }
    const timer = setTimeout(() => {
      if (res.destroyed) return;
      res.writeHead(200, {
        "Content-Type":
          url.pathname === "/corrupt"
            ? "application/octet-stream"
            : "image/png",
        "Content-Length": body.length,
      });
      res.end(body);
    }, delay);
    res.once("close", () => clearTimeout(timer));
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.IMAGE_DIAGNOSTIC_PORT ?? 9428);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid fixture port");
  const server = await createImageDiagnosticServer();
  server.listen(port, "127.0.0.1", () =>
    process.stdout.write(`Image diagnostic fixture listening on ${port}\n`),
  );
}
