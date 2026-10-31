/** Inspect the actual ELF dynamic table before packaging. Importing the private
 * health NAPI library must never load/relocate the renderer ahead of rnoh_app. */
const fs = require("node:fs");
function neededLibraries(bytes) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length < 64 ||
    bytes.readUInt32BE(0) !== 0x7f454c46 ||
    bytes[4] !== 2 ||
    bytes[5] !== 1 ||
    bytes.readUInt16LE(18) !== 183
  )
    throw Error("health-linkage-invalid-arm64-elf");
  const number = (value) => {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0 || n > bytes.length)
      throw Error("health-linkage-invalid-offset");
    return n;
  };
  const phoff = number(bytes.readBigUInt64LE(32)),
    size = bytes.readUInt16LE(54),
    count = bytes.readUInt16LE(56);
  if (size < 56 || count > 256 || phoff + size * count > bytes.length)
    throw Error("health-linkage-invalid-headers");
  const segments = [];
  for (let i = 0; i < count; i++) {
    const p = phoff + i * size;
    segments.push({
      type: bytes.readUInt32LE(p),
      offset: number(bytes.readBigUInt64LE(p + 8)),
      address: bytes.readBigUInt64LE(p + 16),
      length: number(bytes.readBigUInt64LE(p + 32)),
    });
  }
  const dynamic = segments.filter((s) => s.type === 2);
  if (dynamic.length !== 1) throw Error("health-linkage-invalid-dynamic");
  const d = dynamic[0];
  if (d.offset + d.length > bytes.length || d.length % 16)
    throw Error("health-linkage-invalid-dynamic");
  let table, tableSize;
  const offsets = [];
  for (let p = d.offset; p < d.offset + d.length; p += 16) {
    const tag = bytes.readBigUInt64LE(p),
      value = bytes.readBigUInt64LE(p + 8);
    if (tag === 0n) break;
    if (tag === 1n) offsets.push(value);
    if (tag === 5n) table = value;
    if (tag === 10n) tableSize = value;
  }
  if (table === undefined || tableSize === undefined)
    throw Error("health-linkage-missing-strings");
  const segment = segments.find(
    (s) =>
      s.type === 1 &&
      table >= s.address &&
      table + tableSize <= s.address + BigInt(s.length),
  );
  if (!segment) throw Error("health-linkage-invalid-strings");
  const start = segment.offset + number(table - segment.address),
    length = number(tableSize);
  if (start + length > bytes.length)
    throw Error("health-linkage-invalid-strings");
  return offsets.map((offset) => {
    const n = number(offset);
    if (n >= length) throw Error("health-linkage-invalid-name");
    const end = bytes.indexOf(0, start + n);
    if (end < start + n || end >= start + length)
      throw Error("health-linkage-invalid-name");
    return bytes.toString("utf8", start + n, end);
  });
}
function verify(bytes) {
  const needed = neededLibraries(bytes),
    allowed = [
      "libace_napi.z.so",
      "libohcrypto.so",
      "libc++_shared.so",
      "libc.so",
    ];
  if (
    needed.length !== allowed.length ||
    new Set(needed).size !== needed.length ||
    needed.some((name) => !allowed.includes(name))
  )
    throw Error("health-linkage-unexpected-dependency:" + needed.join(","));
  return { status: "PRIVATE_HEALTH_NO_RENDERER_DEPENDENCY", needed };
}
module.exports = { neededLibraries, verify };
if (require.main === module) {
  if (process.argv.length !== 3)
    throw Error("Expected private health ELF path");
  console.log(
    JSON.stringify(verify(fs.readFileSync(process.argv[2])), null, 2),
  );
}
