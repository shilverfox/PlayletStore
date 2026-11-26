#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const EOCD_SIGNATURE = 0x06054b50;
const CDFH_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;

const ZIP_STORED = 0;
const ZIP_DEFLATED = 8;

const RNOH_BUNDLE_ENTRIES = Object.freeze([
  "resources/rawfile/bundle.harmony.js",
  "resources/rawfile/bundle.harmony.hbc",
]);

function compressionMethodLabel(method) {
  if (method === ZIP_STORED) return "ZIP_STORED";
  if (method === ZIP_DEFLATED) return "ZIP_DEFLATED";
  return `METHOD_${method}`;
}

function findEocdOffset(buffer) {
  const minEocdSize = 22;
  if (buffer.length < minEocdSize) {
    return -1;
  }
  const maxCommentLength = 65535;
  const searchStart = Math.max(0, buffer.length - minEocdSize - maxCommentLength);
  for (let offset = buffer.length - minEocdSize; offset >= searchStart; offset--) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      const commentLength = buffer.readUInt16LE(offset + 20);
      if (offset + minEocdSize + commentLength === buffer.length) {
        return offset;
      }
    }
  }
  return -1;
}

function parseZipEntries(buffer, hapPath) {
  const eocdOffset = findEocdOffset(buffer);
  if (eocdOffset < 0) {
    throw new Error(
      `Invalid HAP/ZIP archive (End of Central Directory not found): ${hapPath}`,
    );
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (centralDirOffset + centralDirSize > buffer.length) {
    throw new Error(
      `Corrupted HAP/ZIP archive (central directory exceeds file bounds): ${hapPath}`,
    );
  }

  const entries = [];
  let cursor = centralDirOffset;
  const centralDirEnd = centralDirOffset + centralDirSize;

  for (let index = 0; index < totalEntries && cursor < centralDirEnd; index++) {
    if (cursor + 46 > buffer.length) {
      throw new Error(
        `Corrupted HAP/ZIP archive (truncated central directory header at entry ${index}): ${hapPath}`,
      );
    }
    const sig = buffer.readUInt32LE(cursor);
    if (sig !== CDFH_SIGNATURE) {
      throw new Error(
        `Corrupted HAP/ZIP archive (unexpected central directory signature 0x${sig.toString(16)}): ${hapPath}`,
      );
    }

    const cdCompressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraFieldLength = buffer.readUInt16LE(cursor + 30);
    const fileCommentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLength;
    if (nameEnd > buffer.length) {
      throw new Error(
        `Corrupted HAP/ZIP archive (truncated file name at entry ${index}): ${hapPath}`,
      );
    }
    const name = buffer.subarray(nameStart, nameEnd).toString("utf8");

    let localCompressionMethod = cdCompressionMethod;
    if (
      localHeaderOffset + 30 <= buffer.length &&
      buffer.readUInt32LE(localHeaderOffset) === LFH_SIGNATURE
    ) {
      localCompressionMethod = buffer.readUInt16LE(localHeaderOffset + 8);
    }

    entries.push({
      name,
      compressionMethod: cdCompressionMethod,
      localCompressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor = nameEnd + extraFieldLength + fileCommentLength;
  }

  return entries;
}

/**
 * Inspects a HarmonyOS .hap archive and verifies that the RNOH rawfile bundle
 * (`resources/rawfile/bundle.harmony.js` or `.hbc`) is present and stored
 * uncompressed (`ZIP_STORED`, method 0).
 */
function inspectHapBundleCompression(hapPath) {
  if (typeof hapPath !== "string" || hapPath.trim() === "") {
    throw new Error("inspectHapBundleCompression requires a non-empty hapPath");
  }
  const resolvedPath = path.resolve(hapPath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`HAP file not found: ${resolvedPath}`);
  }

  const buffer = fs.readFileSync(resolvedPath);
  const entries = parseZipEntries(buffer, resolvedPath);

  const matched = entries.filter((entry) =>
    RNOH_BUNDLE_ENTRIES.includes(entry.name),
  );

  if (matched.length === 0) {
    throw new Error(
      `Missing RNOH JS/Hermes bundle in HAP (${resolvedPath}). ` +
        `Expected one of [${RNOH_BUNDLE_ENTRIES.join(", ")}]. ` +
        `Run \`npm run bundle\` (react-native bundle-harmony) before assembling the HAP.`,
    );
  }

  const verified = [];
  for (const entry of matched) {
    const method =
      entry.compressionMethod !== ZIP_STORED
        ? entry.compressionMethod
        : entry.localCompressionMethod;
    if (method !== ZIP_STORED) {
      const label = compressionMethodLabel(method);
      throw new Error(
        `RNOH bundle "${entry.name}" in HAP (${resolvedPath}) uses ${label} (compression method ${method}) instead of ZIP_STORED (0). ` +
          `RNOH requires uncompressed rawfile bundles for direct file-descriptor loading/mmap. ` +
          `Disable rawfile compression for .js/.hbc in HarmonyOS packaging or repack the HAP with ZIP_STORED.`,
      );
    }
    verified.push({
      name: entry.name,
      compressionMethod: ZIP_STORED,
      compressionName: "ZIP_STORED",
      compressedSize: entry.compressedSize,
      uncompressedSize: entry.uncompressedSize,
    });
  }

  return {
    hapPath: resolvedPath,
    ok: true,
    entries: verified,
  };
}

module.exports = {
  inspectHapBundleCompression,
  ZIP_STORED,
  ZIP_DEFLATED,
  RNOH_BUNDLE_ENTRIES,
};

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === "-h" || arg === "--help") {
    console.log("Usage: node tooling/verify-rnoh-hap.cjs [path-to.hap]");
    process.exit(0);
  }
  const defaultHap = path.join(
    __dirname,
    "../harmony/entry/build/default/outputs/default/entry-default-unsigned.hap",
  );
  const target = arg || defaultHap;
  try {
    const report = inspectHapBundleCompression(target);
    console.log(JSON.stringify(report, null, 2));
  } catch (err) {
    console.error(`[verify-rnoh-hap] ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  }
}
