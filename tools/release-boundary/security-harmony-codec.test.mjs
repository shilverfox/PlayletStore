import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const source = path.join(
  root,
  "packages/foundation-native-security/harmony/src/main/ets/HuksCredentialStore.ets",
);

function fixture(t, payload, mutateDeprecatedInput = false) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "security-codec-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const codecCalls = [];
  // OS23 diagnostics observed NUL->space output with unchanged input bytes.
  // Upstream master additionally mutates input in TextDecoder::ReplaceNull.
  // Exercise both explicit variants; neither is Node's standard decoder.
  const util = {
    TextEncoder: class {
      encodeInto(value) {
        return new TextEncoder().encode(value);
      }
    },
    TextDecoder: class {
      constructor(encoding, options) {
        // API23 native diagnostics show OH defaults preserve FEFF, while
        // ignoreBOM:true removes it. Node's option has the opposite meaning.
        // Model that observed platform contract explicitly, not Node defaults.
        this.decoder = new TextDecoder(encoding, {
          ...options,
          ignoreBOM: !options?.ignoreBOM,
        });
      }
      decodeWithStream(bytes) {
        const before = [...bytes];
        const decoded = mutateDeprecatedInput ? bytes : bytes.slice();
        for (let i = 0; i < decoded.length; i++)
          if (decoded[i] === 0) decoded[i] = 32;
        codecCalls.push({ method: "deprecated", before, after: [...bytes] });
        return this.decoder.decode(decoded);
      }
      decodeToString(bytes) {
        codecCalls.push({ method: "modern", before: [...bytes] });
        return this.decoder.decode(bytes);
      }
    },
    Base64Helper: class {
      decodeSync(value) {
        return new Uint8Array(Buffer.from(value, "base64"));
      }
      encodeToStringSync(bytes) {
        return Buffer.from(bytes).toString("base64");
      }
    },
  };
  const nativeFs = {
    OpenMode: {
      READ_ONLY: fs.constants.O_RDONLY,
      NOFOLLOW: fs.constants.O_NOFOLLOW,
    },
    lstatSync: (file) => fs.lstatSync(file),
    openSync: (file, flags) => ({ fd: fs.openSync(file, flags) }),
    readSync: (fd, bytes) => fs.readSync(fd, new Uint8Array(bytes)),
    closeSync: (file) => fs.closeSync(file.fd),
  };
  const crypto = {
    createMd() {
      const hash = createHash("sha256");
      return {
        updateSync: ({ data }) => hash.update(data),
        digestSync: () => ({ data: new Uint8Array(hash.digest()) }),
      };
    },
  };
  const errorFactory = (code, message) =>
    Object.assign(new Error(message), { code });
  const code = stripTypeScriptTypes(
    fs.readFileSync(source, "utf8").replace(/^import[^;]+;\s*/gm, ""),
    { mode: "transform" },
  ).replace(/\bexport\s+/g, "");
  const { HuksCredentialStore } = Function(
    "fs",
    "crypto",
    "util",
    "huks",
    "defaultSecurityErrorFactory",
    code + ";return {HuksCredentialStore};",
  )(nativeFs, crypto, util, {}, errorFactory);

  const id = createHash("sha256")
    .update("foundation-huks-v1/fixture/credential")
    .digest("hex");
  const secure = path.join(directory, "foundation-secure");
  fs.mkdirSync(secure);
  fs.writeFileSync(
    path.join(secure, id + ".json"),
    JSON.stringify({
      version: 1,
      nonce: Buffer.alloc(12).toString("base64"),
      ciphertext: Buffer.alloc(payload.length + 17).toString("base64"),
    }),
  );
  const storage = new HuksCredentialStore(directory);
  // Crypto/HUKS is an explicit port returning authenticated plaintext. Actual
  // authored read still performs envelope I/O/validation, decoding and wiping.
  // A nonzero-offset view checks that decoding uses only the requested bytes.
  const backing = new Uint8Array(payload.length + 6).fill(0xa5);
  const plaintext = backing.subarray(3, 4 + payload.length);
  plaintext[0] = 1;
  plaintext.set(payload, 1);
  storage.crypt = async () => plaintext;
  return { storage, plaintext, backing, codecCalls };
}

for (const mutate of [false, true])
  test(`actual Harmony credential read preserves NUL/Unicode and wipes offset plaintext (${mutate ? "upstream mutating" : "observed nonmutating"} deprecated codec port)`, async (t) => {
    const value = "\ufefflegacy 🔐 中文\0record\0fin";
    const f = fixture(t, new TextEncoder().encode(value), mutate);
    const actual = await f.storage.read("fixture", "credential");
    assert(
      f.plaintext.every((byte) => byte === 0),
      "plaintext must be wiped",
    );
    assert.deepEqual([...f.backing.subarray(0, 3)], [0xa5, 0xa5, 0xa5]);
    assert.deepEqual([...f.backing.subarray(-2)], [0xa5, 0xa5]);
    assert.equal(actual, value);
    const modern = f.codecCalls.filter((call) => call.method === "modern");
    assert.equal(modern.length, 1);
    assert.equal(modern[0].before.filter((byte) => byte === 0).length, 2);
  });

test("actual Harmony credential read rejects invalid UTF-8 and still wipes plaintext", async (t) => {
  const f = fixture(t, Uint8Array.from([0xc3, 0x28]));
  await assert.rejects(
    f.storage.read("fixture", "credential"),
    (error) => error.code === "E_STORAGE",
  );
  assert(
    f.plaintext.every((byte) => byte === 0),
    "failure must wipe plaintext",
  );
  assert.deepEqual([...f.backing.subarray(0, 3)], [0xa5, 0xa5, 0xa5]);
});
