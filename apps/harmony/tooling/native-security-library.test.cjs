// API23 OH util ignoreBOM:true removes the marker; Node uses the opposite option.
// Actual authored ArkTS with explicit OS/HUKS/RNOH ports. Host crypto/filesystem
// execution is not Harmony device or secure-hardware evidence.
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto");
const { transpileEts } = require("./ets-test-loader.cjs");
const root = path.resolve(__dirname, "../../.."),
  library = path.join(root, "packages/foundation-native-security/harmony"),
  native = path.join(root, "apps/harmony/harmony/entry/src/main");
function load(file, names, ports = {}) {
  const code = transpileEts(fs.readFileSync(file, "utf8"), { fileName: file });
  return Function(
    ...Object.keys(ports),
    code + ";return {" + names.join(",") + "};",
  )(...Object.values(ports));
}
const errors = () =>
  load(path.join(library, "src/main/ets/FoundationSecurityError.ets"), [
    "FoundationSecurityError",
    "defaultSecurityErrorFactory",
  ]);
function harness(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "security-library-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const keys = new Map(),
    sessions = new Map(),
    calls = [],
    faults = {};
  let counter = 0;
  class Base {
    constructor(ctx) {
      this.ctx = ctx;
    }
  }
  const E = errors(),
    util = {
      generateRandomUUID: () => crypto.randomUUID(),
      TextEncoder: class {
        encodeInto(s) {
          return new TextEncoder().encode(s);
        }
      },
      TextDecoder: class {
        constructor(_, o) {
          this.d = new TextDecoder("utf-8", { ...o, ignoreBOM: !o?.ignoreBOM });
        }
        decodeWithStream(b) {
          return this.d.decode(b);
        }
        decodeToString(b) {
          return this.d.decode(b);
        }
      },
      Base64Helper: class {
        encodeToStringSync(b) {
          return Buffer.from(b).toString("base64");
        }
        decodeSync(s) {
          return new Uint8Array(Buffer.from(s, "base64"));
        }
      },
    };
  const tags = {
    HUKS_TAG_ALGORITHM: 1,
    HUKS_TAG_KEY_SIZE: 2,
    HUKS_TAG_PURPOSE: 3,
    HUKS_TAG_BLOCK_MODE: 4,
    HUKS_TAG_PADDING: 5,
    HUKS_TAG_NONCE: 6,
    HUKS_TAG_ASSOCIATED_DATA: 7,
    HUKS_TAG_AE_TAG: 8,
    HUKS_TAG_KEY_STORAGE_FLAG: 9,
    HUKS_TAG_DIGEST: 10,
  };
  const event = (name, ...args) => {
    calls.push({ name, args });
    if (faults[name]) throw faults[name];
  };
  const huks = {
    HuksTag: tags,
    HuksKeyAlg: { HUKS_ALG_AES: 1, HUKS_ALG_HMAC: 2 },
    HuksKeySize: { HUKS_AES_KEY_SIZE_256: 256 },
    HuksKeyPurpose: {
      HUKS_KEY_PURPOSE_ENCRYPT: 1,
      HUKS_KEY_PURPOSE_DECRYPT: 2,
      HUKS_KEY_PURPOSE_MAC: 4,
    },
    HuksCipherMode: { HUKS_MODE_GCM: 1 },
    HuksKeyPadding: { HUKS_PADDING_NONE: 0 },
    HuksKeyStorageType: { HUKS_STORAGE_PERSISTENT: 1 },
    HuksKeyDigest: { HUKS_DIGEST_SHA256: 1 },
    async hasKeyItem(alias) {
      event("hasKeyItem", alias);
      return keys.has(alias);
    },
    async generateKeyItem(alias) {
      event("generateKeyItem", alias);
      keys.set(alias, crypto.randomBytes(32));
    },
    async deleteKeyItem(alias) {
      event("deleteKeyItem", alias);
      keys.delete(alias);
    },
    async initSession(alias, options) {
      event("initSession", alias, options);
      if (!keys.has(alias)) throw Error("missing key");
      const handle = ++counter;
      sessions.set(handle, { alias, options, parts: [] });
      return { handle };
    },
    async updateSession(handle, o) {
      event("updateSession", handle, o);
      sessions.get(handle).parts.push(Buffer.from(o.inData));
    },
    async finishSession(handle, o) {
      event("finishSession", handle, o);
      const s = sessions.get(handle),
        get = (k) => s.options.properties.find((p) => p.tag === tags[k])?.value;
      let bytes;
      if (get("HUKS_TAG_ALGORITHM") === 2) {
        bytes = crypto
          .createHmac("sha256", keys.get(s.alias))
          .update(Buffer.concat([...s.parts, Buffer.from(o.inData)]))
          .digest();
      } else {
        const decrypt = get("HUKS_TAG_PURPOSE") === 2,
          cipher = decrypt
            ? crypto.createDecipheriv(
                "aes-256-gcm",
                keys.get(s.alias),
                get("HUKS_TAG_NONCE"),
              )
            : crypto.createCipheriv(
                "aes-256-gcm",
                keys.get(s.alias),
                get("HUKS_TAG_NONCE"),
              );
        cipher.setAAD(Buffer.from(get("HUKS_TAG_ASSOCIATED_DATA")));
        if (decrypt) cipher.setAuthTag(Buffer.from(get("HUKS_TAG_AE_TAG")));
        bytes = Buffer.concat([
          cipher.update(o.inData),
          cipher.final(),
          ...(decrypt ? [] : [cipher.getAuthTag()]),
        ]);
      }
      sessions.delete(handle);
      return { outData: new Uint8Array(bytes) };
    },
    async abortSession(handle) {
      event("abortSession", handle);
      sessions.delete(handle);
    },
  };
  const nativeFs = {
    OpenMode: {
      CREATE: fs.constants.O_CREAT,
      READ_WRITE: fs.constants.O_RDWR,
      READ_ONLY: fs.constants.O_RDONLY,
      WRITE_ONLY: fs.constants.O_WRONLY,
      NOFOLLOW: fs.constants.O_NOFOLLOW,
      DIR: fs.constants.O_DIRECTORY,
    },
    lstatSync(p) {
      try {
        return fs.lstatSync(p);
      } catch (e) {
        if (e.code === "ENOENT") throw { code: 13900002 };
        throw e;
      }
    },
    mkdirSync: (p) => fs.mkdirSync(p),
    openSync: (p, mode) => ({ fd: fs.openSync(p, mode, 0o600) }),
    closeSync: (file) => fs.closeSync(file.fd),
    fsyncSync: (fd) => fs.fsyncSync(fd),
    writeSync: (fd, b) => fs.writeSync(fd, Buffer.from(b)),
    readSync: (fd, b) => fs.readSync(fd, new Uint8Array(b)),
    renameSync: (a, b) => fs.renameSync(a, b),
    unlinkSync: (p) => fs.unlinkSync(p),
  };
  const nativeCrypto = {
    createMd() {
      const hash = crypto.createHash("sha256");
      return {
        updateSync: ({ data }) => hash.update(data),
        async update({ data }) {
          hash.update(data);
        },
        digestSync: () => ({ data: new Uint8Array(hash.digest()) }),
        async digest() {
          return { data: new Uint8Array(hash.digest()) };
        },
      };
    },
    createRandom: () => ({
      generateRandom: async (size) => ({
        data: new Uint8Array(crypto.randomBytes(size)),
      }),
    }),
    createAsyKeyGenerator: () => ({
      convertKey: async ({ data }) => ({
        pubKey: crypto.createPublicKey({
          key: Buffer.from(data),
          format: "der",
          type: "spki",
        }),
      }),
    }),
    createVerify: () => {
      let key;
      return {
        init: async (value) => {
          key = value;
        },
        verify: async (data, sig) =>
          crypto.verify("sha256", data.data, key, sig.data),
      };
    },
  };
  const ports = {
    ...E,
    UITurboModule: Base,
    RNOHPackage: Base,
    fs: nativeFs,
    crypto: nativeCrypto,
    util,
    huks,
  };
  const Ferror = load(
    path.join(
      root,
      "packages/foundation-native-files/harmony/src/main/ets/FoundationFileError.ets",
    ),
    ["FoundationFileError"],
  );
  const policy = load(
    path.join(
      root,
      "packages/foundation-native-files/harmony/src/main/ets/FilesBuildPolicy.ets",
    ),
    ["allowDebugCleanup"],
  );
  const { FoundationFiles } = load(
    path.join(
      root,
      "packages/foundation-native-files/harmony/src/main/ets/FoundationFiles.ets",
    ),
    ["FoundationFiles"],
    { ...ports, ...policy, FoundationError: Ferror.FoundationFileError },
  );
  ports.FoundationFiles = FoundationFiles;
  for (const name of [
    "HuksCredentialStore",
    "HuksStateSeal",
    "FoundationSecurity",
  ])
    Object.assign(
      ports,
      load(path.join(library, "src/main/ets/" + name + ".ets"), [name], ports),
    );
  const ctx = {
    uiAbilityContext: {
      filesDir: directory,
      abilityInfo: { bundleName: "org.foundation.securityconsumer" },
    },
  };
  return {
    ...ports,
    ...E,
    ...Ferror,
    ctx,
    directory,
    keys,
    sessions,
    calls,
    faults,
    api: new ports.FoundationSecurity(ctx),
    scope: "a".repeat(64),
  };
}
test("actual independent default Error class preserves code/message and native host factory preserves old constructor identity", async (t) => {
  const h = harness(t);
  const { FoundationHttpError } = load(
    path.join(
      root,
      "packages/foundation-native-http/harmony/src/main/ets/FoundationHttpError.ets",
    ),
    ["FoundationHttpError"],
  );
  const { hostSecurityErrorFactory } = load(
    path.join(native, "ets/foundation/HostSecurityErrorFactory.ets"),
    ["hostSecurityErrorFactory"],
    { FoundationError: FoundationHttpError },
  );
  const legacy = new h.FoundationSecurity(h.ctx, hostSecurityErrorFactory);
  await assert.rejects(
    h.api.sha256("x".repeat(1048577)),
    (e) =>
      e instanceof h.FoundationSecurityError &&
      !(e instanceof FoundationHttpError) &&
      e.code === "E_SECURITY" &&
      e.message === "Hash payload limit",
  );
  await assert.rejects(
    legacy.sha256("x".repeat(1048577)),
    (e) =>
      e instanceof FoundationHttpError &&
      !(e instanceof h.FoundationSecurityError) &&
      e.code === "E_SECURITY" &&
      e.message === "Hash payload limit",
  );
  h.faults.hasKeyItem = Error("native lookup failed");
  await assert.rejects(
    h.api.write("fixture", "key", "secret"),
    (e) => e instanceof h.FoundationSecurityError && e.code === "E_STORAGE",
  );
  await assert.rejects(
    legacy.write("fixture", "key", "secret"),
    (e) => e instanceof FoundationHttpError && e.code === "E_STORAGE",
  );
  await assert.rejects(
    new h.HuksStateSeal("org.test", true, hostSecurityErrorFactory).seal(
      h.scope,
      "boot",
    ),
    (e) => e instanceof FoundationHttpError && e.code === "E_SECURITY",
  );
  assert.equal(h.keys.size, 0);
  assert.deepEqual(fs.readdirSync(h.directory), []);
});
test("actual default bridge hash, SPKI P256 verify and malformed signatures retain prior behavior", async (t) => {
  const h = harness(t);
  assert.equal(
    await h.api.sha256(""),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
  assert.equal(
    await h.api.sha256("abc"),
    crypto.createHash("sha256").update("abc").digest("hex"),
  );
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
    payload = "payload\0中文",
    input = {
      algorithm: "ecdsa-p256-sha256",
      payload,
      publicKey: pair.publicKey
        .export({ format: "der", type: "spki" })
        .toString("base64"),
      signature: crypto
        .sign("sha256", Buffer.from(payload), pair.privateKey)
        .toString("base64"),
    };
  assert.equal(await h.api.verify(input), true);
  assert.equal(await h.api.verify({ ...input, payload: "changed" }), false);
  await assert.rejects(
    h.api.verify({ ...input, algorithm: "unsupported" }),
    (e) => e instanceof h.FoundationSecurityError && e.code === "E_SECURITY",
  );
  await assert.rejects(
    h.api.verify({ ...input, publicKey: "bad" }),
    (e) => e.code === "E_SECURITY",
  );
});
test("actual canonical helper retains credential root/identity/alias/AAD/envelope and roundtrips between native instances", async (t) => {
  const h = harness(t),
    one = new h.HuksCredentialStore(h.directory);
  await one.write("fixture", "credential", "before\0迁移");
  const id = crypto
      .createHash("sha256")
      .update("foundation-huks-v1/fixture/credential")
      .digest("hex"),
    file = path.join(h.directory, "foundation-secure", id + ".json"),
    envelope = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(envelope.version, 1);
  assert.equal(Buffer.from(envelope.nonce, "base64").length, 12);
  assert.equal(
    Buffer.from(envelope.ciphertext, "base64").length,
    Buffer.byteLength("before\0迁移") + 17,
  );
  assert.deepEqual([...h.keys.keys()], ["foundation." + id]);
  const init = h.calls.find((c) => c.name === "initSession");
  const aad = init.args[1].properties.find(
    (p) => p.tag === h.huks.HuksTag.HUKS_TAG_ASSOCIATED_DATA,
  );
  assert.equal(Buffer.from(aad.value).toString(), "foundation." + id + "/v1");
  assert.equal(
    await new h.HuksCredentialStore(h.directory).read("fixture", "credential"),
    "before\0迁移",
  );
  assert.equal(await h.api.read("fixture", "credential"), "before\0迁移");
  await h.api.delete("fixture", "credential");
  assert.equal(await one.read("fixture", "credential"), null);
});
test("actual generic and Boot native domains cannot verify each other or mint release authority aliases", async (t) => {
  const h = harness(t),
    generic = new h.HuksStateSeal(
      h.ctx.uiAbilityContext.abilityInfo.bundleName,
    ),
    boot = new h.HuksStateSeal(
      h.ctx.uiAbilityContext.abilityInfo.bundleName,
      true,
    ),
    body = "ledger";
  const genericTag = await generic.seal(h.scope, body),
    bootTag = await boot.seal(h.scope, body);
  assert.notEqual(genericTag, bootTag);
  assert.equal(await generic.verifySeal(h.scope, body, bootTag), false);
  assert.equal(await boot.verifySeal(h.scope, body, genericTag), false);
  assert.equal(await h.api.verifySeal(h.scope, body, genericTag), true);
  assert.equal(await h.api.verifySeal(h.scope, body, bootTag), false);
  const bundle = h.ctx.uiAbilityContext.abilityInfo.bundleName;
  assert.equal(
    genericTag,
    crypto
      .createHmac("sha256", h.keys.get("foundation.state.v1." + h.scope))
      .update(
        "foundation-release-state-v1\0" + bundle + "\0" + h.scope + "\0" + body,
      )
      .digest("base64"),
  );
  assert.equal(
    bootTag,
    crypto
      .createHmac("sha256", h.keys.get("foundation.boot.v1." + h.scope))
      .update("foundation-native-boot-v1\0" + bundle + "\0" + body)
      .digest("base64"),
  );
  assert(
    ![...h.keys.keys()].some((k) =>
      k.startsWith("foundation.h19.authority.v1."),
    ),
  );
});
test("actual Files inspector uses public implementation and propagates its unchanged error identity", async (t) => {
  const h = harness(t);
  const directory = path.join(h.directory, "foundation");
  fs.mkdirSync(directory);
  fs.mkdirSync(path.join(directory, "staging"));
  const bytes = Buffer.from("inspect\0中文");
  fs.writeFileSync(path.join(directory, "staging/fixture.bin"), bytes);
  const result = await h.api.inspectFile("staging/fixture.bin");
  assert.deepEqual(result, {
    size: bytes.length,
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
  });
  await assert.rejects(
    h.api.inspectFile("../outside"),
    (e) =>
      e instanceof h.FoundationFileError &&
      !(e instanceof h.FoundationSecurityError),
  );
});
test("actual package owns only eight async bridge methods, canonical helpers and native factory cannot be selected by JS", () => {
  const h = errors();
  class Base {
    constructor(ctx) {
      this.ctx = ctx;
    }
  }
  class Capture {
    constructor(ctx, errors) {
      this.ctx = ctx;
      this.errors = errors;
    }
  }
  const { FoundationSecurityPackage } = load(
    path.join(library, "src/main/ets/FoundationSecurityPackage.ets"),
    ["FoundationSecurityPackage"],
    { ...h, RNOHPackage: Base, FoundationSecurity: Capture },
  );
  const marker = (code, message) => new Error(code + message),
    ctx = { trusted: true },
    map = new FoundationSecurityPackage(
      {},
      marker,
    ).getUITurboModuleFactoryByNameMap();
  assert.deepEqual([...map.keys()], ["FoundationSecurity"]);
  assert.equal(map.get("FoundationSecurity")(ctx).errors, marker);
  const header = fs.readFileSync(
    path.join(library, "src/main/cpp/FoundationSecurityPackage.h"),
    "utf8",
  );
  assert.deepEqual(
    [
      ...header.matchAll(
        /ARK_ASYNC_METHOD_METADATA\s*\(\s*(\w+)\s*,\s*(\d+)\s*\)/g,
      ),
    ].map((m) => [m[1], +m[2]]),
    [
      ["seal", 2],
      ["verifySeal", 3],
      ["read", 2],
      ["write", 3],
      ["delete", 2],
      ["verify", 1],
      ["inspectFile", 1],
      ["sha256", 1],
    ],
  );
  assert.doesNotMatch(header, /claimReleaseRealm|errorFactory/);
  for (const name of [
    "FoundationSecurity",
    "HuksCredentialStore",
    "HuksStateSeal",
  ])
    assert.match(
      fs.readFileSync(
        path.join(native, "ets/foundation/" + name + ".ets"),
        "utf8",
      ),
      new RegExp(
        "export \\{ " + name + " \\} from '@foundation/native-security'",
      ),
    );
  const boot = fs.readFileSync(
    path.join(
      root,
      "packages/foundation-native-boot/harmony/src/main/ets/FoundationBoot.ets",
    ),
    "utf8",
  );
  assert.match(
    boot,
    /new\s+HuksStateSeal\s*\(\s*BootCoordinator\.context\.abilityInfo\.bundleName\s*,\s*true\s*,\s*BootCoordinator\.securityErrorFactory\s*\)/,
  );
  assert.match(
    fs.readFileSync(
      path.join(native, "ets/entryability/FoundationBaseAbility.ets"),
      "utf8",
    ),
    /BootCoordinator\.begin\s*\(\s*this\.context\s*,\s*hostSecurityErrorFactory\s*\)/,
  );
  assert.doesNotMatch(
    fs.readFileSync(path.join(native, "cpp/FoundationPackage.h"), "utf8"),
    /FoundationSecurity/,
  );
  assert.doesNotMatch(
    fs.readFileSync(
      path.join(native, "ets/foundation/FoundationPackage.ets"),
      "utf8",
    ),
    /FoundationSecurity/,
  );
});
test("actual public Index and old forwarders share canonical helpers, bridge and static credential queue", async (t) => {
  const h = harness(t),
    url = (source) =>
      "data:text/javascript;base64," + Buffer.from(source).toString("base64"),
    symbol =
      "__foundationSecurityPorts_" + crypto.randomUUID().replaceAll("-", "");
  globalThis[symbol] = h;
  t.after(() => delete globalThis[symbol]);
  const ports = url(
    `const p=globalThis[${JSON.stringify(symbol)}]; export const UITurboModule=p.UITurboModule,RNOHPackage=p.RNOHPackage,crypto=p.crypto,fs=p.fs,util=p.util,huks=p.huks,FoundationFiles=p.FoundationFiles;`,
  );
  const source = (file) =>
    transpileEts(fs.readFileSync(path.join(library, file), "utf8"), {
      fileName: file,
      keepExports: true,
    });
  const errorsUrl = url(source("src/main/ets/FoundationSecurityError.ets"));
  const helper = (name) =>
    url(
      `import {huks,crypto,fs,util} from '${ports}';import {defaultSecurityErrorFactory} from '${errorsUrl}';\n` +
        source("src/main/ets/" + name + ".ets"),
    );
  const credentials = helper("HuksCredentialStore"),
    seal = helper("HuksStateSeal");
  const security = url(
    `import {UITurboModule,crypto,fs,util,FoundationFiles} from '${ports}';import {HuksCredentialStore} from '${credentials}';import {HuksStateSeal} from '${seal}';import {defaultSecurityErrorFactory} from '${errorsUrl}';\n` +
      source("src/main/ets/FoundationSecurity.ets"),
  );
  const pkg = url(
    `import {RNOHPackage} from '${ports}';import {FoundationSecurity} from '${security}';import {defaultSecurityErrorFactory} from '${errorsUrl}';\n` +
      source("src/main/ets/FoundationSecurityPackage.ets"),
  );
  const indexCode = fs
    .readFileSync(path.join(library, "Index.ets"), "utf8")
    .replace(
      ", VerifyInput as SecurityVerifyInput, FileInfo as SecurityFileInfo",
      "",
    )
    .replace("SecurityErrorFactory, ", "")
    .replace("./src/main/ets/FoundationSecurityPackage", pkg)
    .replace("./src/main/ets/FoundationSecurityError", errorsUrl)
    .replace("./src/main/ets/FoundationSecurity", security)
    .replace("./src/main/ets/HuksCredentialStore", credentials)
    .replace("./src/main/ets/HuksStateSeal", seal);
  const index = url(indexCode),
    publicApi = await import(index),
    old = {};
  for (const name of [
    "FoundationSecurity",
    "HuksCredentialStore",
    "HuksStateSeal",
  ]) {
    const forward = fs
      .readFileSync(
        path.join(native, "ets/foundation/" + name + ".ets"),
        "utf8",
      )
      .replace("@foundation/native-security", index);
    old[name] = (await import(url(forward)))[name];
    assert.strictEqual(old[name], publicApi[name]);
  }
  let release, entered;
  const held = new Promise((resolve) => {
      release = resolve;
    }),
    start = new Promise((resolve) => {
      entered = resolve;
    });
  const original = h.huks.hasKeyItem;
  let queries = 0;
  h.huks.hasKeyItem = async function (alias) {
    queries++;
    if (queries === 1) {
      entered();
      await held;
    }
    return original(alias);
  };
  const one = new old.HuksCredentialStore(h.directory),
    two = new publicApi.HuksCredentialStore(h.directory);
  const first = one.write("queue", "one", "1");
  await start;
  const second = two.write("queue", "two", "2");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queries, 1);
  release();
  await Promise.all([first, second]);
  assert.equal(queries, 2);
  assert.equal(await two.read("queue", "one"), "1");
});
