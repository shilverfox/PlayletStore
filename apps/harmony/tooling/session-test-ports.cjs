// Actual authored ETS is executed. Node crypto and real host files are explicit
// HUKS/OHOS ports; this is not Harmony OS, secure-hardware or device acceptance.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto");
const { stripTypeScriptTypes } = require("node:module");
const root = path.resolve(__dirname, "../../..");
const directory = path.join(
  root,
  "packages/foundation-native-session/harmony/src/main/ets",
);
function load(file, names, ports = {}) {
  const source = stripTypeScriptTypes(
    fs
      .readFileSync(path.join(directory, file), "utf8")
      .replace(/^import[^;]+;\s*/gm, ""),
    { mode: "transform" },
  ).replace(/^export /gm, "");
  return new Function(
    ...Object.keys(ports),
    source + "\nreturn {" + names.join(",") + "};",
  )(...Object.values(ports));
}
function harness(t) {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "harmony-session-ports-"),
  );
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const keys = new Map(),
    sessions = new Map(),
    locks = new Set(),
    fds = new Map(),
    trace = [];
  const state = {
    uptime: 1000,
    hook: undefined,
    boot: { bootId: "boot-initial", recoveryRequired: false },
    queue: Promise.resolve(),
    gateDepth: 0,
    sessionLocks: 0,
    generations: 0,
  };
  const event = (name, value) => {
    trace.push({ name, value });
    state.hook?.(name, value);
  };
  const tag = new Proxy({}, { get: (_, key) => String(key) });
  const prop = (opts, name) =>
    opts.properties.find((p) => p.tag === name)?.value;
  const huks = {
    HuksTag: tag,
    HuksKeyAlg: { HUKS_ALG_AES: "AES", HUKS_ALG_HMAC: "HMAC" },
    HuksKeyPurpose: {
      HUKS_KEY_PURPOSE_ENCRYPT: 1,
      HUKS_KEY_PURPOSE_DECRYPT: 2,
      HUKS_KEY_PURPOSE_MAC: 4,
    },
    HuksCipherMode: { HUKS_MODE_GCM: "GCM" },
    HuksKeyPadding: { HUKS_PADDING_NONE: 0 },
    HuksKeyStorageType: { HUKS_STORAGE_PERSISTENT: 1 },
    HuksKeyDigest: { HUKS_DIGEST_SHA256: "SHA256" },
    async listAliases() {
      event("listAliases");
      return { keyAliases: [...keys.keys()] };
    },
    async hasKeyItem(alias) {
      event("hasKey", alias);
      return keys.has(alias);
    },
    async generateKeyItem(alias, options) {
      event("beforeGenerate", alias);
      if (Buffer.byteLength(alias) > 128) throw Error("HUKS port alias limit");
      if (keys.has(alias)) throw Error("HUKS port duplicate");
      keys.set(alias, {
        key: crypto.randomBytes(32),
        algorithm: prop(options, "HUKS_TAG_ALGORITHM"),
      });
      state.generations++;
      event("afterGenerate", alias);
    },
    async deleteKeyItem(alias) {
      event("deleteKey", alias);
      keys.delete(alias);
    },
    async initSession(alias, options) {
      if (!keys.has(alias)) throw Error("Missing HUKS port key");
      const handle = crypto.randomUUID();
      sessions.set(handle, { alias, options, chunks: [] });
      return { handle };
    },
    async updateSession(handle, input) {
      const current = sessions.get(handle);
      if (!current) throw Error("Invalid handle");
      current.chunks.push(Buffer.from(input.inData));
      return {};
    },
    async finishSession(handle, input) {
      const current = sessions.get(handle);
      if (!current) throw Error("Invalid handle");
      sessions.delete(handle);
      const body = Buffer.concat([
          ...current.chunks,
          Buffer.from(input.inData),
        ]),
        key = keys.get(current.alias).key,
        nonce = Buffer.from(prop(current.options, "HUKS_TAG_NONCE")),
        aad = Buffer.from(prop(current.options, "HUKS_TAG_ASSOCIATED_DATA"));
      event("cipher", current.alias);
      if (prop(current.options, "HUKS_TAG_PURPOSE") === 2) {
        const d = crypto.createDecipheriv("aes-256-gcm", key, nonce);
        d.setAAD(aad);
        d.setAuthTag(Buffer.from(prop(current.options, "HUKS_TAG_AE_TAG")));
        return {
          outData: new Uint8Array(Buffer.concat([d.update(body), d.final()])),
        };
      }
      const e = crypto.createCipheriv("aes-256-gcm", key, nonce);
      e.setAAD(aad);
      const cipher = Buffer.concat([e.update(body), e.final(), e.getAuthTag()]);
      return { outData: new Uint8Array(cipher) };
    },
    async abortSession(handle) {
      sessions.delete(handle);
    },
  };
  const convert = (work) => {
    try {
      return work();
    } catch (e) {
      if (e.code === "ENOENT") e.code = 13900002;
      throw e;
    }
  };
  const portfs = {
    OpenMode: {
      CREATE: fs.constants.O_CREAT,
      READ_WRITE: fs.constants.O_RDWR,
      READ_ONLY: fs.constants.O_RDONLY,
      WRITE_ONLY: fs.constants.O_WRONLY,
      NOFOLLOW: fs.constants.O_NOFOLLOW,
      DIR: fs.constants.O_DIRECTORY,
      NONBLOCK: fs.constants.O_NONBLOCK,
    },
    lstatSync: (p) => convert(() => fs.lstatSync(p)),
    listFileSync: (p) => fs.readdirSync(p),
    mkdirSync: (p) => {
      event("mkdir", p);
      fs.mkdirSync(p, { mode: 0o700 });
    },
    openSync(p, mode) {
      const fd = fs.openSync(p, mode, 0o600);
      fds.set(fd, p);
      return {
        fd,
        tryLock() {
          event("beforeLock", p);
          if (locks.has(p))
            throw Object.assign(Error("busy"), { code: 13900034 });
          locks.add(p);
          state.sessionLocks++;
          event("lock", p);
        },
        unlock() {
          event("beforeUnlock", p);
          locks.delete(p);
          state.sessionLocks--;
          event("unlock", p);
        },
      };
    },
    closeSync(f) {
      const p = fds.get(f.fd);
      if (locks.delete(p)) state.sessionLocks--;
      fds.delete(f.fd);
      fs.closeSync(f.fd);
      event("close", p);
    },
    readSync: (fd, b) => fs.readSync(fd, new Uint8Array(b)),
    writeSync(fd, b) {
      event("write", fds.get(fd));
      return fs.writeSync(fd, new Uint8Array(b));
    },
    fsyncSync(fd) {
      fs.fsyncSync(fd);
    },
    renameSync(from, to) {
      event("beforeRename", to);
      fs.renameSync(from, to);
      event("afterRename", to);
    },
    unlinkSync(p) {
      event("beforeUnlink", p);
      fs.unlinkSync(p);
      event("afterUnlink", p);
    },
  };
  const util = {
    generateRandomUUID: () => crypto.randomUUID(),
    TextEncoder: class {
      encodeInto(text) {
        return new TextEncoder().encode(text);
      }
    },
    TextDecoder: class {
      constructor(_, options) {
        this.value = new TextDecoder("utf-8", { ...options, ignoreBOM: true });
      }
      decodeToString(bytes) {
        return this.value.decode(bytes);
      }
    },
    Base64Helper: class {
      encodeToStringSync(bytes) {
        return Buffer.from(bytes).toString("base64");
      }
      decodeSync(text) {
        return new Uint8Array(Buffer.from(text, "base64"));
      }
    },
  };
  const nativeCrypto = {
    createMd() {
      let hash = crypto.createHash("sha256");
      return {
        updateSync({ data }) {
          hash.update(data);
        },
        digestSync() {
          return { data: new Uint8Array(hash.digest()) };
        },
      };
    },
    createRandom() {
      return {
        async generateRandom(n) {
          return { data: new Uint8Array(crypto.randomBytes(n)) };
        },
      };
    },
  };
  const BootCoordinator = {
    async state() {
      return { ...state.boot };
    },
    withSessionGate(id, work) {
      const result = state.queue.then(async () => {
        if (id !== state.boot.bootId || state.boot.recoveryRequired)
          throw Error("Boot gate unavailable");
        state.gateDepth++;
        event("gateEnter", id);
        try {
          return await work();
        } finally {
          state.gateDepth--;
          event("gateExit", id);
        }
      });
      state.queue = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  };
  const protocol = load("SessionProtocol.ets", [
    "SessionError",
    "requireSession",
    "sessionId",
    "integer",
    "exact",
    "clone",
    "validateFence",
    "validateState",
    "validateCredentials",
    "bump",
    "tombstone",
    "canonical",
  ]);
  const ports = {
    ...protocol,
    util,
    crypto: nativeCrypto,
    huks,
    fs: portfs,
    deviceInfo: { sdkApiVersion: 24 },
    systemDateTime: {
      TimeType: { STARTUP: 0 },
      getUptime: () => {
        event("clock");
        return state.uptime;
      },
    },
    BootCoordinator,
  };
  const store = load("SessionStore.ets", ["SessionStore", "digest"], ports);
  Object.assign(ports, store);
  const context = {
    filesDir: temporary,
    abilityInfo: { bundleName: "org.foundation.sessionports" },
  };
  function realm() {
    const api = load(
      "SessionService.ets",
      ["SessionService", "NativeSessionOwner"],
      ports,
    );
    api.SessionService.initialize(context, "production");
    return {
      ...api,
      service: api.SessionService.current(),
      owner: new api.NativeSessionOwner(),
    };
  }
  return {
    temporary,
    root: path.join(temporary, "foundation-session-v2"),
    keys,
    trace,
    state,
    ports,
    store,
    context,
    realm,
    load,
    assertIdle() {
      if (
        state.gateDepth ||
        state.sessionLocks ||
        locks.size ||
        sessions.size ||
        fds.size
      )
        throw Error("Port resource leaked");
    },
  };
}
module.exports = { harness, load, directory };
