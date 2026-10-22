import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const probeImage = readFileSync(
  new URL("../../apps/mobile/src/theme/assets/images/tom.png", import.meta.url),
);
const sessionRuns = new Map();
const server = createServer((request, response) => {
  const address = new URL(request.url ?? '/', 'http://localhost');
  if (['/session-auth', '/session-network-stats'].includes(address.pathname)) {
    const run = address.searchParams.get('run');
    if (!/^session-network-[0-9]+$/.test(run ?? '')) {response.writeHead(400).end();return;}
    if (!sessionRuns.has(run)) {
      if (sessionRuns.size >= 128) sessionRuns.delete(sessionRuns.keys().next().value);
      sessionRuns.set(run, {heldStarted:0});
    }
    const stats = sessionRuns.get(run);
    const json = (body, status = 200) => {response.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'});response.end(JSON.stringify(body));};
    if (address.pathname === '/session-network-stats') {json(stats);return;}
    const token = request.headers.authorization;
    const account = token === undefined ? 'anonymous' : token === 'Bearer synthetic-session-network-a' ? 'a' : token === 'Bearer synthetic-session-network-a2' ? 'a2' : token === 'Bearer synthetic-session-network-b' ? 'b' : undefined;
    if (!account) {json({account:'rejected',fixtureMatch:false},401);return;}
    if (address.searchParams.get('hold') === '1') {
      stats.heldStarted++;
      const timer = setTimeout(()=>{if(!response.destroyed)json({account,fixtureMatch:true});},5000);
      response.once('close',()=>clearTimeout(timer));return;
    }
    json({account,fixtureMatch:true});return;
  }
  if (/^\/artifact\/(android|ios)$/.test(request.url ?? '') && request.method === 'GET') {
    try {
      const platform = request.url.slice('/artifact/'.length);
      const envelope = readFileSync(new URL(`../../artifacts/debug/${platform}.json`, import.meta.url));
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(envelope);
    } catch { response.writeHead(503); response.end(); }
  } else if (request.url === "/redirect") {
    response.writeHead(302, { Location: "http://localhost:9200/health" });
    response.end();
  } else if (request.url === "/large") {
    response.writeHead(200, { "Content-Type": "text/plain" });
    response.end("x".repeat(256));
  } else if (request.url === "/image.png" && request.method === "GET") {
    response.writeHead(200, {
      "Content-Type": "image/png",
      "Content-Length": probeImage.length,
    });
    response.end(probeImage);
  } else if (request.url === "/hold" && request.method === "GET") {
    const timer = setTimeout(() => { if (!response.destroyed) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ ok: true, diagnostic: 'held-native-resource' })); } }, 30000);
    response.once('close', () => clearTimeout(timer));
  } else if (request.url === "/slow" && request.method === "GET") {
    setTimeout(() => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end("{}");
    }, 1000);
  } else if (request.url === "/health" && request.method === "GET") {
    response.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    response.end(
      JSON.stringify({ service: "foundation-diagnostic", status: "ok" }),
    );
  } else {
    response.writeHead(404, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: "not-found" }));
  }
});
server.listen(9200, "127.0.0.1", () =>
  console.log("Foundation diagnostic service: http://127.0.0.1:9200"),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => server.close());
