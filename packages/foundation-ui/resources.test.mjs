import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
const assets = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "assets",
);
test("redistributed sample resources match recorded upstream bytes and include the font's OFL notice", () => {
  const source = JSON.parse(
    fs.readFileSync(path.join(assets, "sources.json"), "utf8"),
  );
  for (const [name, record] of Object.entries(source.files)) {
    const bytes = fs.readFileSync(path.join(assets, name));
    assert.equal(bytes.length, record.size);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      record.sha256,
    );
  }
  assert.match(
    fs.readFileSync(path.join(assets, "OFL.txt"), "utf8"),
    /SIL OPEN FONT LICENSE Version 1.1/,
  );
  assert.match(
    fs.readFileSync(path.join(assets, "OFL.txt"), "utf8"),
    /Brian J. Bonislawsky/,
  );
  assert.match(
    fs.readFileSync(path.join(assets, "METADATA.pb"), "utf8"),
    /post_script_name: "StintUltraCondensed-Regular"/,
  );
});
test("real TTF has complete sfnt/name tables and the documented native PostScript name", () => {
  const b = fs.readFileSync(
    path.join(assets, "StintUltraCondensed-Regular.ttf"),
  );
  assert.equal(b.readUInt32BE(0), 0x00010000);
  const count = b.readUInt16BE(4),
    tables = new Map();
  for (let i = 0; i < count; i++) {
    const at = 12 + 16 * i,
      tag = b.toString("ascii", at, at + 4),
      start = b.readUInt32BE(at + 8),
      size = b.readUInt32BE(at + 12);
    assert.ok(start + size <= b.length);
    tables.set(tag, b.subarray(start, start + size));
  }
  for (const tag of ["cmap", "glyf", "head", "name"])
    assert.ok(tables.has(tag));
  const n = tables.get("name"),
    names = [],
    storage = n.readUInt16BE(4);
  for (let i = 0; i < n.readUInt16BE(2); i++) {
    const at = 6 + 12 * i;
    if (n.readUInt16BE(at) !== 3 || n.readUInt16BE(at + 6) !== 6) continue;
    const length = n.readUInt16BE(at + 8),
      offset = storage + n.readUInt16BE(at + 10);
    names.push(
      Buffer.from(n.subarray(offset, offset + length))
        .swap16()
        .toString("utf16le"),
    );
  }
  assert.ok(names.includes("StintUltraCondensed-Regular"));
});
test("real static PNG sample has the documented image dimensions", () => {
  const b = fs.readFileSync(path.join(assets, "foundation-sample.png"));
  assert.equal(b.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(b.toString("ascii", 12, 16), "IHDR");
  assert.equal(b.readUInt32BE(16), 16);
  assert.equal(b.readUInt32BE(20), 16);
});
