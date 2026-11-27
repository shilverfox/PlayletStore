const FNV_OFFSET_BASIS_32 = 0x811c9dc5;
const FNV_PRIME_32 = 0x01000193;
export const BUCKET_SPACE = 10000;

/**
 * Encodes a JS string into UTF-8 bytes without relying on Node Buffer or TextEncoder,
 * ensuring identical output across Node, Hermes (Android/iOS), and HarmonyOS JS engines.
 */
function encodeUtf8Bytes(input: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let codePoint = input.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = ((codePoint - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }

    if (codePoint <= 0x7f) {
      bytes.push(codePoint);
    } else if (codePoint <= 0x7ff) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint <= 0xffff) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return bytes;
}

/**
 * 32-bit FNV-1a hash followed by Murmur3 fmix32 avalanche finalization.
 * Pure JS with Math.imul for exact 32-bit cross-platform determinism.
 */
function fnv1aMurmur32(input: string): number {
  const bytes = encodeUtf8Bytes(input);
  let hash = FNV_OFFSET_BASIS_32;

  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i];
    if (byte === undefined) {
      continue;
    }
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME_32);
  }

  // Murmur3 32-bit finalizer (fmix32) for strong avalanche and layer orthogonality
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;

  return hash >>> 0;
}

/**
 * Computes a deterministic, uniform bucket in [0, 9999] for (salt, layerKey, unitId).
 * Orthogonal layerKeys produce statistically independent bucket assignments.
 */
export function computeBucket(salt: string, layerKey: string, unitId: string): number {
  const key = `${salt}\u0000${layerKey}\u0000${unitId}`;
  return fnv1aMurmur32(key) % BUCKET_SPACE;
}

interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseVersion(version: string): ParsedVersion {
  const trimmed = version.trim().replace(/^[vV]/, "");
  const withoutBuild = trimmed.split("+", 1)[0] ?? "";
  const hyphenIndex = withoutBuild.indexOf("-");
  const corePart = hyphenIndex === -1 ? withoutBuild : withoutBuild.slice(0, hyphenIndex);
  const prereleasePart = hyphenIndex === -1 ? "" : withoutBuild.slice(hyphenIndex + 1);

  const coreSegments = corePart.split(".");
  const major = Number.parseInt(coreSegments[0] ?? "0", 10);
  const minor = Number.parseInt(coreSegments[1] ?? "0", 10);
  const patch = Number.parseInt(coreSegments[2] ?? "0", 10);

  return {
    major: Number.isNaN(major) ? 0 : major,
    minor: Number.isNaN(minor) ? 0 : minor,
    patch: Number.isNaN(patch) ? 0 : patch,
    prerelease: prereleasePart.length > 0 ? prereleasePart.split(".") : [],
  };
}

function isNumericIdentifier(value: string): boolean {
  return /^\d+$/.test(value);
}

/**
 * Semver comparator for minAppVersion targeting.
 * Returns -1 if a < b, 0 if a == b, 1 if a > b.
 */
export function compareVersions(a: string, b: string): number {
  const va = parseVersion(a);
  const vb = parseVersion(b);

  if (va.major !== vb.major) {
    return va.major < vb.major ? -1 : 1;
  }
  if (va.minor !== vb.minor) {
    return va.minor < vb.minor ? -1 : 1;
  }
  if (va.patch !== vb.patch) {
    return va.patch < vb.patch ? -1 : 1;
  }

  const aPre = va.prerelease;
  const bPre = vb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) {
    return 0;
  }
  // A normal version has higher precedence than a pre-release version
  if (aPre.length === 0) {
    return 1;
  }
  if (bPre.length === 0) {
    return -1;
  }

  const maxLen = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < maxLen; i += 1) {
    const idA = aPre[i];
    const idB = bPre[i];
    if (idA === undefined && idB === undefined) {
      return 0;
    }
    if (idA === undefined) {
      return -1;
    }
    if (idB === undefined) {
      return 1;
    }
    if (idA === idB) {
      continue;
    }

    const numA = isNumericIdentifier(idA);
    const numB = isNumericIdentifier(idB);
    if (numA && numB) {
      const nA = Number.parseInt(idA, 10);
      const nB = Number.parseInt(idB, 10);
      return nA < nB ? -1 : 1;
    }
    if (numA !== numB) {
      return numA ? -1 : 1;
    }
    return idA < idB ? -1 : 1;
  }

  return 0;
}
