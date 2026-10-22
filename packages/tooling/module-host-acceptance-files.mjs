import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { canonicalJson } from "../module-contracts/artifact-manifest.mjs";
export const digest = (raw) => createHash("sha256").update(raw).digest("hex");
export function exact(value, keys) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Object.keys(value).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(value, k))
  )
    throw Error("acceptance-shape-rejected");
  return value;
}
export function plain(file, directory = false) {
  if (!path.isAbsolute(file) || path.resolve(file) !== file)
    throw Error("acceptance-path-rejected");
  let cursor = path.parse(file).root;
  for (const segment of file
    .slice(cursor.length)
    .split(path.sep)
    .filter(Boolean)) {
    cursor = path.join(cursor, segment);
    if (fs.lstatSync(cursor).isSymbolicLink())
      throw Error("acceptance-path-rejected");
  }
  const s = fs.lstatSync(file);
  if (directory ? !s.isDirectory() : !s.isFile())
    throw Error("acceptance-type-rejected");
  return s;
}
export function ownedDirectory(directory) {
  const s = plain(directory, true);
  if (s.uid !== process.getuid() || (s.mode & 0o777) !== 0o700)
    throw Error("acceptance-private-directory-rejected");
  return s;
}
export function sameDirectory(directory, identity) {
  const s = ownedDirectory(directory);
  if (s.ino !== identity.ino || s.dev !== identity.dev)
    throw Error("acceptance-private-directory-changed");
}
export function syncDirectory(directory) {
  const identity = plain(directory, true),
    fd = fs.openSync(
      directory,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW,
    );
  try {
    const s = fs.fstatSync(fd);
    if (s.dev !== identity.dev || s.ino !== identity.ino || !s.isDirectory())
      throw Error("acceptance-directory-changed");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
export function bytes(file, limit = 65536, secret = false) {
  if (!Number.isSafeInteger(limit) || limit < 0)
    throw Error("acceptance-limit-rejected");
  const before = plain(file);
  if (
    before.size > limit ||
    (secret &&
      (before.uid !== process.getuid() ||
        (before.mode & 0o777) !== 0o600 ||
        before.nlink !== 1))
  )
    throw Error("acceptance-file-rejected");
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const s = fs.fstatSync(fd);
    if (
      !s.isFile() ||
      s.dev !== before.dev ||
      s.ino !== before.ino ||
      (secret &&
        (s.uid !== process.getuid() ||
          (s.mode & 0o777) !== 0o600 ||
          s.nlink !== 1))
    )
      throw Error("acceptance-file-changed");
    const chunks = [];
    const buffer = Buffer.alloc(Math.min(65536, limit + 1));
    let length = 0;
    for (;;) {
      const count = fs.readSync(
        fd,
        buffer,
        0,
        Math.min(buffer.length, limit + 1 - length),
        null,
      );
      if (count === 0) break;
      length += count;
      if (length > limit) throw Error("acceptance-file-rejected");
      chunks.push(Buffer.from(buffer.subarray(0, count)));
    }
    const raw = Buffer.concat(chunks, length),
      after = fs.fstatSync(fd);
    if (
      raw.length !== s.size ||
      raw.length > limit ||
      after.size !== s.size ||
      after.mtimeMs !== s.mtimeMs ||
      after.ctimeMs !== s.ctimeMs ||
      after.mode !== s.mode ||
      after.nlink !== s.nlink
    )
      throw Error("acceptance-file-changed");
    return raw;
  } finally {
    fs.closeSync(fd);
  }
}
export function json(file, limit = 65536, secret = false) {
  const raw = bytes(file, limit, secret),
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw),
    v = JSON.parse(text);
  if (!raw.equals(Buffer.from(canonicalJson(v) + "\n")))
    throw Error("acceptance-noncanonical-state");
  return v;
}
/** Only an owner-verified parent; never follows an existing destination or deletes foreign temp. */
export function atomic(file, raw, { secret = false, expectedHash } = {}) {
  if (!Buffer.isBuffer(raw)) raw = Buffer.from(raw);
  const parent = path.dirname(file),
    directory = plain(parent, true);
  let prior;
  try {
    prior = bytes(file, Math.max(raw.length, 65536), secret);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (expectedHash !== undefined && (!prior || digest(prior) !== expectedHash))
    throw Error("acceptance-write-cas-rejected");
  const temporary = path.join(
    parent,
    ".foundation-acceptance-" + randomUUID() + ".tmp",
  );
  let fd,
    created = false,
    createdIdentity,
    durable = false;
  try {
    fd = fs.openSync(
      temporary,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        fs.constants.O_NOFOLLOW,
      secret ? 0o600 : 0o644,
    );
    created = true;
    createdIdentity = fs.fstatSync(fd);
    fs.writeFileSync(fd, raw);
    fs.fsyncSync(fd);
    durable = true;
    fs.closeSync(fd);
    fd = undefined;
    const current = plain(parent, true);
    if (current.ino !== directory.ino || current.dev !== directory.dev)
      throw Error("acceptance-directory-changed");
    if (prior) {
      const now = bytes(file, Math.max(raw.length, 65536), secret);
      if (digest(now) !== digest(prior))
        throw Error("acceptance-write-cas-rejected");
    } else {
      try {
        plain(file);
        throw Error("acceptance-write-cas-rejected");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
    fs.renameSync(temporary, file);
    syncDirectory(parent);
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    if (created && createdIdentity && !durable) {
      try {
        const current = plain(temporary);
        if (
          current.dev !== createdIdentity.dev ||
          current.ino !== createdIdentity.ino
        )
          throw Error("acceptance-temporary-owner-changed");
        fs.unlinkSync(temporary);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
    throw error;
  }
}
export function writeJSON(file, value, options) {
  atomic(file, Buffer.from(canonicalJson(value) + "\n"), options);
}
export function missing(file) {
  try {
    fs.lstatSync(file);
    return false;
  } catch (e) {
    if (e.code === "ENOENT") return true;
    throw e;
  }
}
export function port(value) {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 65535 ||
    value === 80
  )
    throw Error("acceptance-port-rejected");
  return value;
}
