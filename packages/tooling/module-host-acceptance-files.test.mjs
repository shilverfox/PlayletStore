import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  atomic,
  bytes,
  json,
  writeJSON,
  digest,
} from "./module-host-acceptance-files.mjs";
function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "fhf-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
test("private canonical bytes reject duplicate/escaped keys/BOM/rounded numeric and weak/hardlinked secret items", (t) => {
  const root = fixture(t),
    file = path.join(root, "state");
  for (const raw of [
    '{"a":1,"a":1}\n',
    '{"a":1,"\\u0061":1}\n',
    '\uFEFF{"a":1}\n',
    '{"a":1.0000000000000000001}\n',
  ]) {
    fs.writeFileSync(file, raw, { mode: 0o600 });
    assert.throws(() => json(file, 65536, true));
  }
  writeJSON(file, { a: 1 }, { secret: true });
  assert.deepEqual(json(file, 65536, true), { a: 1 });
  fs.chmodSync(file, 0o644);
  assert.throws(() => bytes(file, 65536, true));
  fs.chmodSync(file, 0o600);
  fs.linkSync(file, path.join(root, "linked"));
  assert.throws(() => bytes(file, 65536, true));
});
test("atomic public write rejects target/parent aliases and wrong CAS, preserving external bytes", (t) => {
  const root = fixture(t),
    external = path.join(root, "external"),
    file = path.join(root, "public");
  fs.writeFileSync(external, "outside");
  fs.symlinkSync(external, file);
  assert.throws(() => atomic(file, "bad"));
  assert.equal(bytes(external).toString(), "outside");
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.throws(() => atomic(file, "bad"));
  fs.rmdirSync(file);
  fs.writeFileSync(file, "old");
  assert.throws(
    () => atomic(file, "new", { expectedHash: digest(Buffer.from("other")) }),
    /cas/,
  );
  assert.equal(bytes(file).toString(), "old");
});
test("unknown rename failure preserves durable exact temp and old file; completed rename unknown preserves new formal bytes", (t) => {
  const root = fixture(t),
    file = path.join(root, "state");
  fs.writeFileSync(file, "old", { mode: 0o600 });
  const original = fs.renameSync;
  try {
    fs.renameSync = () => {
      throw Error("synthetic before rename");
    };
    assert.throws(() => atomic(file, "new", { secret: true }), /before rename/);
    assert.equal(bytes(file).toString(), "old");
    const temps = fs.readdirSync(root).filter((n) => n.endsWith(".tmp"));
    assert.equal(temps.length, 1);
    assert.equal(bytes(path.join(root, temps[0]), 64, true).toString(), "new");
    fs.renameSync = (from, to) => {
      original(from, to);
      throw Error("synthetic unknown rename result");
    };
    assert.throws(
      () => atomic(file, "next", { secret: true }),
      /unknown rename/,
    );
    assert.equal(bytes(file).toString(), "next");
  } finally {
    fs.renameSync = original;
  }
});

test("O_EXCL collision never unlinks a preexisting temporary; failed-write cleanup also refuses a replacement inode", (t) => {
  const root = fixture(t),
    target = path.join(root, "target");
  const open = fs.openSync,
    write = fs.writeFileSync;
  let temporary,
    collision = false;
  fs.openSync = (file, flags, mode) => {
    if (!collision && String(file).includes(".foundation-acceptance-")) {
      collision = true;
      temporary = file;
      write(file, "foreign", { mode: 0o600 });
    }
    return open(file, flags, mode);
  };
  try {
    assert.throws(() => atomic(target, Buffer.from("new")), { code: "EEXIST" });
  } finally {
    fs.openSync = open;
  }
  assert.equal(fs.readFileSync(temporary, "utf8"), "foreign");
  assert.equal(fs.existsSync(target), false);
  let ownedFd,
    replaced = false,
    moved;
  fs.openSync = (file, flags, mode) => {
    const fd = open(file, flags, mode);
    if (String(file).includes(".foundation-acceptance-")) {
      temporary = file;
      ownedFd = fd;
    }
    return fd;
  };
  fs.writeFileSync = (file, ...args) => {
    if (!replaced && file === ownedFd) {
      replaced = true;
      moved = temporary + ".original";
      fs.renameSync(temporary, moved);
      write(temporary, "replacement", { mode: 0o600 });
      throw Error("injected write failure");
    }
    return write(file, ...args);
  };
  try {
    assert.throws(
      () => atomic(target, Buffer.from("new")),
      /temporary-owner-changed/,
    );
  } finally {
    fs.openSync = open;
    fs.writeFileSync = write;
  }
  assert.equal(fs.readFileSync(temporary, "utf8"), "replacement");
  assert.equal(fs.existsSync(moved), true);
  assert.equal(fs.existsSync(target), false);
});

test("concurrent growth is read with a hard limit+1 bound and rejected without unbounded readFileSync allocation", (t) => {
  const root = fixture(t),
    file = path.join(root, "growing");
  fs.writeFileSync(file, "seed");
  const read = fs.readSync;
  let grown = false,
    requested = 0,
    total = 0;
  fs.readSync = (fd, buffer, offset, length, position) => {
    requested = Math.max(requested, length);
    if (!grown) {
      grown = true;
      fs.appendFileSync(file, Buffer.alloc(1048576, 97));
    }
    const n = read(fd, buffer, offset, length, position);
    total += n;
    return n;
  };
  try {
    assert.throws(() => bytes(file, 16), /file-rejected/);
  } finally {
    fs.readSync = read;
  }
  assert.equal(grown, true);
  assert.ok(requested <= 17);
  assert.equal(total, 17);
  assert.equal(fs.statSync(file).size, 1048580);
});
