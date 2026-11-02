/** Bounded Breakpad text symbolication only. No native executable/DWARF loading. */
const reject = (code = "invalid-native-symbols") => {
  throw Object.assign(new Error(code), { status: 400 });
};
export const nativeArchitectures = ["arm", "arm64", "arm64e", "x86", "x86_64"];
const platforms = ["android", "ios", "harmony"];
const maxAddress = 1n << 64n;
export function nativeBuildIdentity(platform, value) {
  if (!platforms.includes(platform) || typeof value !== "string")
    reject("invalid-native-build-id");
  if (platform === "ios") {
    if (
      !/^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(value)
    )
      reject("invalid-native-build-id");
    return value.replaceAll("-", "").toLowerCase();
  }
  if (!/^[a-f\d]{8,128}$/i.test(value) || value.length % 2)
    reject("invalid-native-build-id");
  return value.toLowerCase();
}
export function breakpadDebugIdentifier(platform, nativeId) {
  const full = nativeBuildIdentity(platform, nativeId);
  if (platform === "ios") return full.toUpperCase() + "0";
  // Official Breakpad ELF FileID converts its first 16 bytes to GUID byte order.
  const bytes = Buffer.alloc(16);
  Buffer.from(full, "hex").copy(bytes, 0, 0, 16);
  return (
    Buffer.concat([
      Buffer.from(bytes.subarray(0, 4)).reverse(),
      Buffer.from(bytes.subarray(4, 6)).reverse(),
      Buffer.from(bytes.subarray(6, 8)).reverse(),
      bytes.subarray(8),
    ])
      .toString("hex")
      .toUpperCase() + "0"
  );
}
function address(raw, code = "invalid-native-address") {
  if (typeof raw !== "string" || !/^(?:0x)?[a-f\d]{1,16}$/i.test(raw))
    reject(code);
  return BigInt(
    raw.startsWith("0x") || raw.startsWith("0X") ? raw : "0x" + raw,
  );
}
function decimal(raw, max) {
  if (!/^\d{1,10}$/.test(raw)) reject();
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n > max) reject();
  return n;
}
function text(raw, max) {
  if (!raw || raw.length > max || /[\x00-\x1f\x7f]/.test(raw)) reject();
  return raw;
}
function range(start, size) {
  const a = address(start),
    length = address(size);
  if (length === 0n || a + length > maxAddress) reject("invalid-native-range");
  return { start: a, end: a + length };
}
function fields(value, required) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    reject("invalid-native-frame");
  const properties = Object.getOwnPropertyDescriptors(value);
  if (
    required.some((k) => !Object.hasOwn(properties, k)) ||
    Reflect.ownKeys(properties).some(
      (k) =>
        typeof k !== "string" ||
        !required.includes(k) ||
        !("value" in properties[k]),
    )
  )
    reject("invalid-native-frame");
}
export function nativeAssetId(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_][A-Za-z0-9_.+-]{0,199}$/.test(value)
  )
    reject("invalid-native-asset");
  return value;
}
export function nativeFrames(raw, platform) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 64)
    reject("invalid-native-frames");
  return raw.map((f) => {
    fields(f, ["assetId", "arch", "nativeBuildId", "relativeAddress"]);
    if (
      typeof f.assetId !== "string" ||
      !/^[A-Za-z0-9_][A-Za-z0-9_.+-]{0,199}$/.test(f.assetId) ||
      !nativeArchitectures.includes(f.arch)
    )
      reject("invalid-native-frame");
    return {
      assetId: f.assetId,
      arch: f.arch,
      nativeBuildId: nativeBuildIdentity(platform, f.nativeBuildId),
      relativeAddress: address(f.relativeAddress).toString(16),
    };
  });
}
export function parseBreakpad(content, metadata) {
  if (
    !Buffer.isBuffer(content) ||
    !content.length ||
    content.length > 8 * 1024 * 1024
  )
    reject("native-symbols-size");
  const nativeId = nativeBuildIdentity(
    metadata.platform,
    metadata.nativeBuildId,
  );
  if (
    !nativeArchitectures.includes(metadata.arch) ||
    !/^[a-f\d]{64}$/.test(metadata.binarySha256 ?? "") ||
    typeof metadata.assetId !== "string" ||
    !/^[A-Za-z0-9_][A-Za-z0-9_.+-]{0,199}$/.test(metadata.assetId)
  )
    reject("invalid-native-metadata");
  let source;
  try {
    source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      content,
    );
  } catch {
    reject();
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(source)) reject();
  const rows = source.split(/\r?\n/);
  if (rows.length > 200001 || rows.some((r) => r.length > 8192))
    reject("native-symbols-capacity");
  const module = /^MODULE (\S+) (\S+) ([a-f\d]{33}) (.+)$/i.exec(rows[0]);
  if (
    !module ||
    module[1].toLowerCase() !==
      (metadata.platform === "ios" ? "mac" : "linux") ||
    module[2] !== metadata.arch ||
    module[3].toUpperCase() !==
      breakpadDebugIdentifier(metadata.platform, nativeId) ||
    module[4] !== metadata.assetId
  )
    reject("native-module-mismatch");
  const files = new Map(),
    functions = [],
    publics = [];
  let current = null,
    codeIdSeen = false;
  for (const row of rows.slice(1)) {
    if (!row) continue;
    let m;
    if ((m = /^FILE (\d+) (.+)$/.exec(row))) {
      const id = decimal(m[1], 1000000);
      if (files.has(id) || files.size >= 10000) reject();
      files.set(id, text(m[2], 1024));
      current = null;
    } else if ((m = /^FUNC (m )?(\S+) (\S+) (\S+) (.+)$/.exec(row))) {
      if (functions.length >= 100000) reject("native-symbols-capacity");
      address(m[4]);
      current = {
        ...range(m[2], m[3]),
        name: text(m[5], 1024),
        multiple: !!m[1],
        lines: [],
      };
      functions.push(current);
    } else if ((m = /^PUBLIC (m )?(\S+) (\S+) (.+)$/.exec(row))) {
      if (publics.length >= 100000) reject("native-symbols-capacity");
      address(m[3]);
      publics.push({ start: address(m[2]), name: text(m[4], 1024) });
      current = null;
    } else if ((m = /^(\S+) (\S+) (\d+) (\d+)$/.exec(row))) {
      if (!current) reject();
      const span = range(m[1], m[2]),
        line = decimal(m[3], 100000000),
        file = decimal(m[4], 1000000);
      if (!line || span.start < current.start || span.end > current.end)
        reject("invalid-native-range");
      current.lines.push({ ...span, line, file });
    } else if ((m = /^INFO CODE_ID (\S+)(?: (.+))?$/.exec(row))) {
      if (
        codeIdSeen ||
        nativeBuildIdentity(metadata.platform, m[1]) !== nativeId ||
        (m[2] && m[2] !== metadata.assetId)
      )
        reject("native-code-id-mismatch");
      codeIdSeen = true;
      current = null;
    } else if (
      /^(?:INFO (?!CODE_ID\b)|STACK (?:CFI|WIN) |INLINE(?:_ORIGIN)? )/.test(row)
    ) {
      // Recognized auxiliary records are bounded by the same bytes/line limits.
      // This resolver does not unwind CFI or claim inline expansion.
      current = null;
    } else reject();
  }
  functions.sort((a, b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : 0,
  );
  for (let i = 0; i < functions.length; i++) {
    const f = functions[i],
      previous = functions[i - 1];
    if (
      previous &&
      previous.end > f.start &&
      !(
        previous.multiple &&
        f.multiple &&
        previous.start === f.start &&
        previous.end === f.end
      )
    )
      reject("overlapping-native-functions");
    f.lines.sort((a, b) =>
      a.start < b.start ? -1 : a.start > b.start ? 1 : 0,
    );
    for (let j = 0; j < f.lines.length; j++) {
      const l = f.lines[j];
      if (!files.has(l.file) || (j && f.lines[j - 1].end > l.start))
        reject("invalid-native-lines");
    }
  }
  publics.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return {
    nativeBuildId: nativeId,
    debugIdentifier: module[3].toUpperCase(),
    arch: metadata.arch,
    files,
    functions,
    publics,
  };
}
export function lookupNativeSymbol(parsed, relativeAddress) {
  const pc = address(relativeAddress);
  // At most 100k symbols; binary search is independent of untrusted PC magnitude.
  function preceding(rows) {
    let lo = 0,
      hi = rows.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (rows[m].start <= pc) lo = m + 1;
      else hi = m;
    }
    return rows[lo - 1];
  }
  const f = preceding(parsed.functions);
  if (f && pc < f.end) {
    const line = preceding(f.lines);
    return {
      function: f.name,
      file: line && pc < line.end ? parsed.files.get(line.file) : null,
      line: line && pc < line.end ? line.line : null,
      offset: (pc - f.start).toString(16),
      match: "function",
    };
  }
  // PUBLIC has no size/end; only exact-address lookup is asserted, not an
  // invented function range extending through unmapped memory.
  const p = preceding(parsed.publics);
  if (p && p.start === pc)
    return {
      function: p.name,
      file: null,
      line: null,
      offset: "0",
      match: "public",
    };
  return null;
}
