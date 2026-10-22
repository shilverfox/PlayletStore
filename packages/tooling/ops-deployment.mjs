import fs from "node:fs";
import path from "node:path";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  verify,
} from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createReleaseService } from "../../services/release-api/service.mjs";
import { createConfigService } from "../../services/config-api/service.mjs";
import { createAppUpgradeService } from "../../services/app-upgrade-api/service.mjs";
import { createDebugService } from "../../services/debug-api/service.mjs";
import { createTelemetryService } from "../../services/telemetry-api/service.mjs";
import { signedArtifact } from "../../services/release-api/primitives.mjs";
import { canonicalJson } from "../module-contracts/artifact-manifest.mjs";
import { catalog } from "../foundation-app-upgrade/src/schema.ts";
export const services = ["release", "config", "upgrade", "debug", "telemetry"];
const volatile = (relative, stat, config) => {
  const locks = ["release", "config", "upgrade"].map((name) =>
    path.join(
      config.services[name].dataDirectory,
      name === "release" ? "service-lock.sqlite" : "config.lock.sqlite",
    ),
  );
  if (
    locks.some(
      (file) =>
        relative === file ||
        ["-wal", "-shm", "-journal"].some(
          (suffix) => relative === file + suffix,
        ),
    )
  )
    return true;
  for (const file of Object.values(databasePaths(config))) {
    if (relative === file + "-shm") return true;
    if (relative === file + "-wal" || relative === file + "-journal") {
      if (stat.size !== 0) throw Error("uncheckpointed-sqlite-sidecar");
      return true;
    }
  }
  return false;
};
const need = (ok, code) => {
  if (!ok) throw Error(code);
};
export const digest = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
export function safe(
  root,
  relative,
  { directory = false, missing = false } = {},
) {
  need(
    typeof relative === "string" && relative && !path.isAbsolute(relative),
    "relative-path-required",
  );
  const target = path.resolve(root, relative),
    rel = path.relative(root, target);
  need(rel && !rel.startsWith(".." + path.sep) && rel !== "..", "path-escape");
  let cursor = root;
  for (const part of rel.split(path.sep)) {
    cursor = path.join(cursor, part);
    let stat;
    try {
      stat = fs.lstatSync(cursor);
    } catch (error) {
      need(error.code === "ENOENT" && missing, "path-missing");
      continue;
    }
    need(!stat.isSymbolicLink(), "symlink-rejected");
  }
  if (!missing) {
    const st = fs.statSync(target);
    need(directory ? st.isDirectory() : st.isFile(), "path-type");
  }
  return target;
}
export const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
export function secret(root, relative) {
  const file = safe(root, relative),
    st = fs.statSync(file);
  need(
    (st.mode & 0o777) === 0o600 && st.size > 0 && st.size < 65536,
    "secret-permissions",
  );
  return fs.readFileSync(file, "utf8").trim();
}
export function inventory(root) {
  const config = json(safe(root, "deployment.json"));
  const files = [];
  function walk(rel) {
    const file = safe(root, rel, {
      directory: fs.lstatSync(path.join(root, rel)).isDirectory(),
    });
    const st = fs.lstatSync(file);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(file).sort())
        walk(path.join(rel, name));
    } else {
      need(st.isFile(), "non-regular-file");
      if (volatile(rel, st, config)) return;
      need((st.mode & 0o077) === 0, "private-file-permissions");
      files.push({
        path: rel.split(path.sep).join("/"),
        size: st.size,
        sha256: digest(fs.readFileSync(file)),
        mode: st.mode & 0o777,
      });
    }
  }
  for (const name of ["deployment.json", "config", "secrets", "data"])
    walk(name);
  return files;
}
export function loadDeployment(root) {
  const st = fs.lstatSync(root);
  need(
    st.isDirectory() && !st.isSymbolicLink() && (st.mode & 0o077) === 0,
    "private-root-required",
  );
  const config = json(safe(root, "deployment.json"));
  need(
    config.schemaVersion === 1 &&
      config.services &&
      services.every((n) => config.services[n]),
    "five-services-required",
  );
  const trust = json(safe(root, config.trustFile));
  need(
    trust.schemaVersion === 1 &&
      Array.isArray(trust.enrollments) &&
      trust.enrollments.length > 0,
    "enrollment-inventory-required",
  );
  need(
    trust.enrollments.every(
      (e) =>
        typeof e.id === "string" &&
        e.id &&
        Array.isArray(e.channels) &&
        e.channels.length > 0 &&
        ["release", "config", "upgrade"].every(
          (name) =>
            Array.isArray(e.keys?.[name]) &&
            e.keys[name].length > 0 &&
            e.keys[name].every(
              (id) => typeof id === "string" && /^[A-Za-z0-9._-]+$/.test(id),
            ),
        ),
    ),
    "invalid-enrollment-inventory",
  );
  const storageDirectories = services.map((name) =>
    name === "debug" || name === "telemetry"
      ? path.dirname(config.services[name].databasePath ?? "")
      : config.services[name].dataDirectory,
  );
  need(
    storageDirectories.every(
      (d) => typeof d === "string" && d.startsWith("data/"),
    ) &&
      storageDirectories.every((d, i) =>
        storageDirectories.every(
          (other, j) => i === j || (d !== other && !d.startsWith(other + "/")),
        ),
      ),
    "isolated-service-data-directories-required",
  );
  const profiles = {};
  for (const name of ["release", "config", "upgrade"]) {
    const s = config.services[name],
      profile = trust.profiles?.[name];
    need(
      profile &&
        profile.activeKeyId === s.signingKeyId &&
        profile.keys?.[s.signingKeyId],
      "trust-profile-mismatch",
    );
    const key = createPrivateKey(secret(root, s.signingPrivateKeyFile));
    need(
      key.asymmetricKeyType === "ec" &&
        key.asymmetricKeyDetails?.namedCurve === "prime256v1",
      "P256-required",
    );
    const publicKey = createPublicKey(key).export({
        type: "spki",
        format: "der",
      }),
      registered = createPublicKey(
        fs.readFileSync(safe(root, profile.keys[s.signingKeyId])),
      ).export({ type: "spki", format: "der" });
    need(publicKey.equals(registered), "signing-enrollment-mismatch");
    profiles[name] = {
      privateKey: key,
      publicKeys: Object.fromEntries(
        Object.entries(profile.keys).map(([id, file]) => [
          id,
          fs.readFileSync(safe(root, file), "utf8"),
        ]),
      ),
    };
    secret(root, s.bootstrapTokenFile);
    safe(root, s.dataDirectory, { missing: true });
  }
  need(
    new Set(
      Object.values(profiles).map((p) =>
        digest(
          createPublicKey(p.privateKey).export({ type: "spki", format: "der" }),
        ),
      ),
    ).size === 3,
    "independent-signing-domains-required",
  );
  need(
    config.services.release.blobStore === "local" &&
      !config.services.release.s3,
    "remote-S3-snapshot-adapter-required",
  );
  secret(root, config.services.debug.adminTokenFile);
  const policy = json(safe(root, config.services.telemetry.credentialsFile));
  need(policy.credentials?.length > 0, "telemetry-policy-empty");
  for (const host of config.services.debug.hosts ?? [])
    need(
      trust.enrollments.some(
        (e) =>
          e.appId === host.appId &&
          e.platform === host.platform &&
          e.runtimeId === host.runtimeId,
      ),
      "debug-host-not-enrolled",
    );
  for (const credential of policy.credentials)
    for (const grant of credential.grants ?? [])
      need(
        trust.enrollments.some(
          (e) =>
            e.appId === grant.appId &&
            e.environment === grant.environment &&
            e.runtimeId === grant.runtimeId,
        ),
        "telemetry-scope-not-enrolled",
      );
  for (const name of services) {
    const s = config.services[name];
    need(
      Number.isSafeInteger(s.port) && s.port >= 0 && s.port <= 65535,
      "invalid-port",
    );
    need(s.host === "127.0.0.1" || s.host === "0.0.0.0", "invalid-bind");
  }
  return { config, trust, profiles };
}
export function databasePaths(config) {
  return Object.fromEntries(
    services.map((name) => [
      name,
      name === "debug" || name === "telemetry"
        ? config.services[name].databasePath
        : path.join(
            config.services[name].dataDirectory,
            name === "release" ? "release.sqlite" : "config.sqlite",
          ),
    ]),
  );
}
export function checkDatabases(root) {
  const { config, trust, profiles } = loadDeployment(root),
    paths = databasePaths(config),
    summary = {};
  for (const [name, relative] of Object.entries(paths)) {
    const db = new DatabaseSync(safe(root, relative), { readOnly: true });
    try {
      need(
        db
          .prepare("PRAGMA integrity_check")
          .all()
          .every((r) => Object.values(r)[0] === "ok"),
        "sqlite-integrity-" + name,
      );
      need(
        db.prepare("PRAGMA foreign_key_check").all().length === 0,
        "sqlite-foreign-key-" + name,
      );
      summary[name] = {
        tables: db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
          )
          .all()
          .map((r) => r.name),
      };
      if (name === "release") {
        need(
          db
            .prepare(
              "SELECT value FROM service_settings WHERE key='blob_store'",
            )
            .get()?.value === "local",
          "blob-store-not-local",
        );
        const pub = Object.fromEntries(
          Object.entries(config.services.release.artifactKeyFiles ?? {}).map(
            ([app, keys]) => [
              app,
              Object.fromEntries(
                Object.entries(keys).map(([id, file]) => [
                  id,
                  fs.readFileSync(safe(root, file), "utf8"),
                ]),
              ),
            ],
          ),
        );
        for (const [sql, code] of [
          [
            "SELECT 1 FROM artifacts a LEFT JOIN apps p ON a.app=p.id LEFT JOIN modules m ON a.app=m.app AND a.module=m.id WHERE p.id IS NULL OR m.id IS NULL",
            "artifact-registry-reference-missing",
          ],
          [
            "SELECT 1 FROM artifact_environments e LEFT JOIN artifacts a ON e.app=a.app AND e.artifact=a.id WHERE a.id IS NULL",
            "environment-artifact-reference-missing",
          ],
          [
            "SELECT 1 FROM source_maps m LEFT JOIN artifacts a ON m.app=a.app AND m.artifact=a.id WHERE a.id IS NULL",
            "map-artifact-reference-missing",
          ],
          [
            "SELECT 1 FROM gates g LEFT JOIN artifacts a ON g.app=a.app AND g.artifact=a.id WHERE a.id IS NULL",
            "gate-artifact-reference-missing",
          ],
          [
            "SELECT 1 FROM upload_files f LEFT JOIN uploads u ON f.upload=u.id WHERE u.id IS NULL",
            "upload-file-reference-missing",
          ],
        ])
          need(db.prepare(sql).get() === undefined, code);
        for (const upload of db
          .prepare("SELECT id,app,envelope,status FROM uploads")
          .all()) {
          const envelope = signedArtifact(
            JSON.parse(upload.envelope),
            pub[upload.app],
          );
          if (upload.status === "complete")
            need(
              db
                .prepare("SELECT 1 FROM artifacts WHERE app=? AND id=?")
                .get(upload.app, envelope.manifest.artifactId),
              "completed-upload-artifact-missing",
            );
          else
            for (const row of db
              .prepare(
                "SELECT path FROM upload_files WHERE upload=? AND status='complete'",
              )
              .all(upload.id)) {
              const file = envelope.manifest.files.find(
                (f) => f.path === row.path,
              );
              need(file, "pending-upload-inventory-mismatch");
              const bytes = fs.readFileSync(
                safe(
                  root,
                  path.join(
                    config.services.release.dataDirectory,
                    "staging",
                    upload.id,
                    row.path,
                  ),
                ),
              );
              need(
                bytes.length === file.size && digest(bytes) === file.sha256,
                "pending-upload-bytes-mismatch",
              );
            }
        }
        for (const row of db
          .prepare("SELECT app,id,envelope FROM artifacts")
          .all()) {
          const envelope = signedArtifact(
            JSON.parse(row.envelope),
            pub[row.app],
          );
          need(
            envelope.manifest.artifactId === row.id,
            "artifact-row-mismatch",
          );
          for (const f of envelope.manifest.files) {
            const file = safe(
              root,
              path.join(
                config.services.release.dataDirectory,
                "blobs",
                row.app,
                row.id.replace("sha256:", ""),
                f.path,
              ),
            );
            const bytes = fs.readFileSync(file);
            need(
              bytes.length === f.size && digest(bytes) === f.sha256,
              "blob-reference-mismatch",
            );
          }
        }
        for (const row of db
          .prepare(
            "SELECT id,metadata FROM source_maps WHERE status='complete'",
          )
          .all()) {
          const metadata = JSON.parse(row.metadata),
            bytes = fs.readFileSync(
              safe(
                root,
                path.join(
                  config.services.release.dataDirectory,
                  "source-maps",
                  row.id,
                ),
              ),
            );
          need(
            bytes.length === metadata.size && digest(bytes) === metadata.sha256,
            "source-map-reference-mismatch",
          );
        }
        need(
          db.prepare("SELECT 1 FROM uploads WHERE status='verifying'").get() ===
            undefined &&
            db
              .prepare("SELECT 1 FROM upload_files WHERE status='writing'")
              .get() === undefined,
          "inflight-upload-not-quiescent",
        );
        for (const row of db
          .prepare("SELECT app,env,id,spec,signature FROM releases")
          .all()) {
          const signature = JSON.parse(row.signature),
            payload = {
              schemaVersion: 1,
              appId: row.app,
              environment: row.env,
              releaseId: row.id,
              spec: JSON.parse(row.spec),
            };
          need(
            profiles.release.publicKeys[signature.keyId] &&
              verify(
                "sha256",
                Buffer.from(canonicalJson(payload)),
                profiles.release.publicKeys[signature.keyId],
                Buffer.from(signature.value, "base64"),
              ),
            "release-signing-reference-mismatch",
          );
          for (const [platform, variant] of Object.entries(
            payload.spec.variants,
          ))
            need(
              trust.enrollments.some(
                (e) =>
                  e.appId === row.app &&
                  e.environment === row.env &&
                  e.platform === platform &&
                  e.runtimeId === variant.runtimeId &&
                  e.keys?.release?.includes(signature.keyId),
              ),
              "release-enrollment-reference-missing",
            );
          for (const variant of Object.values(payload.spec.variants))
            for (const artifactId of Object.values(variant.artifacts))
              need(
                db
                  .prepare("SELECT 1 FROM artifacts WHERE app=? AND id=?")
                  .get(row.app, artifactId),
                "release-artifact-reference-missing",
              );
        }
        need(
          db
            .prepare(
              "SELECT 1 FROM channels c LEFT JOIN history h ON c.app=h.app AND c.env=h.env AND c.name=h.channel AND c.generation=h.generation WHERE h.generation IS NULL OR c.state!=h.state",
            )
            .get() === undefined,
          "channel-history-reference-missing",
        );
        for (const row of db.prepare("SELECT app,env,state FROM history").all())
          for (const value of Object.values(JSON.parse(row.state)).filter(
            (v) => typeof v === "string" && v.startsWith("r-"),
          ))
            need(
              db
                .prepare(
                  "SELECT 1 FROM releases WHERE app=? AND env=? AND id=?",
                )
                .get(row.app, row.env, value),
              "channel-release-reference-missing",
            );
      } else if (name === "config" || name === "upgrade") {
        need(
          db
            .prepare(
              "SELECT 1 FROM pointers x LEFT JOIN policies p USING(app,env,channel,platform,runtime,revision) WHERE p.revision IS NULL",
            )
            .get() === undefined,
          "policy-pointer-reference-missing",
        );
        for (const target of db
          .prepare("SELECT app,platform,runtime FROM targets")
          .all())
          need(
            trust.enrollments.some(
              (e) =>
                e.appId === target.app &&
                e.platform === target.platform &&
                e.runtimeId === target.runtime &&
                e.keys?.[name]?.includes(config.services[name].signingKeyId),
            ),
            "target-enrollment-reference-missing",
          );
        for (const policy of db
          .prepare("SELECT app,env,channel,platform,runtime FROM policies")
          .all())
          need(
            trust.enrollments.some(
              (e) =>
                e.appId === policy.app &&
                e.environment === policy.env &&
                e.platform === policy.platform &&
                e.runtimeId === policy.runtime &&
                e.channels?.includes(policy.channel) &&
                e.keys?.[name]?.includes(config.services[name].signingKeyId),
            ),
            "policy-enrollment-reference-missing",
          );
        if (name === "upgrade") {
          const expected =
            digest(canonicalJson(catalog(config.services.upgrade.catalog))) +
            "\n";
          need(
            fs.readFileSync(
              safe(
                root,
                path.join(
                  config.services.upgrade.dataDirectory,
                  "upgrade-catalog.sha256",
                ),
              ),
              "utf8",
            ) === expected,
            "upgrade-catalog-pin-mismatch",
          );
        }
      } else if (name === "telemetry")
        for (const row of db
          .prepare("SELECT sha,content,bytes FROM artifacts")
          .all())
          need(
            row.content.byteLength === row.bytes &&
              digest(row.content) === row.sha,
            "telemetry-blob-mismatch",
          );
    } finally {
      db.close();
    }
  }
  return summary;
}
export async function createManagedDeployment(root) {
  loadDeployment(root);
  const leasePath = path.join(root, ".ops-lease.sqlite");
  need(
    !fs.existsSync(leasePath) || !fs.lstatSync(leasePath).isSymbolicLink(),
    "lease-symlink",
  );
  const lease = new DatabaseSync(leasePath);
  try {
    lease.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
  } catch (e) {
    lease.close();
    throw Error("deployment-already-managed");
  }
  fs.chmodSync(leasePath, 0o600);
  let live = new Map(),
    state = "stopped",
    closed = false,
    ownedQuiesce = false;
  let operation = Promise.resolve();
  const serialized = (work) => {
    const next = operation.then(work, work);
    operation = next.catch(() => {});
    return next;
  };
  const start = () =>
    serialized(async () => {
      need(!closed && state === "stopped", "deployment-not-stopped");
      ownedQuiesce = false;
      const { config, profiles } = loadDeployment(root);
      try {
        for (const name of services) {
          const raw = config.services[name],
            options = { ...raw };
          if (["release", "config", "upgrade"].includes(name)) {
            options.dataDirectory = safe(root, raw.dataDirectory, {
              missing: true,
            });
            options.signingPrivateKey = profiles[name].privateKey.export({
              format: "pem",
              type: "pkcs8",
            });
            options.bootstrapToken = secret(root, raw.bootstrapTokenFile);
          }
          if (name === "release")
            options.artifactKeys = Object.fromEntries(
              Object.entries(raw.artifactKeyFiles ?? {}).map(([app, keys]) => [
                app,
                Object.fromEntries(
                  Object.entries(keys).map(([id, file]) => [
                    id,
                    fs.readFileSync(safe(root, file), "utf8"),
                  ]),
                ),
              ]),
            );
          if (name === "debug" || name === "telemetry") {
            options.databasePath = safe(root, raw.databasePath, {
              missing: true,
            });
            fs.mkdirSync(path.dirname(options.databasePath), {
              recursive: true,
              mode: 0o700,
            });
          }
          if (name === "debug")
            options.adminToken = secret(root, raw.adminTokenFile);
          if (name === "telemetry")
            Object.assign(options, json(safe(root, raw.credentialsFile)));
          const service = await {
            release: createReleaseService,
            config: createConfigService,
            upgrade: createAppUpgradeService,
            debug: createDebugService,
            telemetry: createTelemetryService,
          }[name](options);
          live.set(name, service);
          await new Promise((resolve, reject) => {
            service.server.once("error", reject);
            service.server.listen(raw.port, raw.host, resolve);
          });
        }
        state = "active";
        return status();
      } catch (e) {
        for (const service of [...live.values()].reverse())
          await service.close().catch(() => {});
        live.clear();
        state = "stopped";
        throw e;
      }
    });
  const status = () => ({
    state,
    pid: process.pid,
    services: Object.fromEntries(
      [...live].map(([name, s]) => [name, { port: s.server.address()?.port }]),
    ),
  });
  const quiesce = () =>
    serialized(async () => {
      need(state === "active", "deployment-not-active");
      state = "quiescing";
      for (const service of [...live.values()].reverse()) {
        service.server.closeIdleConnections();
        await service.close();
      }
      live.clear();
      state = "stopped";
      ownedQuiesce = true;
      return status();
    });
  const backup = (destination) =>
    serialized(async () => {
      need(
        state === "stopped" && !closed && ownedQuiesce,
        "active-database-copy-rejected",
      );
      const { config } = loadDeployment(root);
      const handles = [];
      const hold = (relative, checkpoint = false) => {
        const db = new DatabaseSync(safe(root, relative));
        try {
          if (checkpoint)
            need(
              db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy === 0,
              "sqlite-checkpoint-busy",
            );
          db.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
          handles.push(db);
        } catch (error) {
          db.close();
          throw error;
        }
      };
      try {
        for (const name of ["release", "config", "upgrade"])
          hold(
            path.join(
              config.services[name].dataDirectory,
              name === "release" ? "service-lock.sqlite" : "config.lock.sqlite",
            ),
          );
        for (const relative of Object.values(databasePaths(config)))
          hold(relative, true);
        return createSnapshot(root, destination);
      } finally {
        for (const db of handles.reverse()) {
          try {
            db.exec("ROLLBACK");
          } finally {
            db.close();
          }
        }
      }
    });
  return {
    start,
    status,
    quiesce,
    backup,
    close: async () => {
      if (closed) return;
      if (state === "active") await quiesce();
      await operation;
      need(state === "stopped", "deployment-not-quiescent");
      closed = true;
      lease.exec("ROLLBACK");
      lease.close();
    },
  };
}
function copyTree(source, destination) {
  const config = json(safe(source, "deployment.json"));
  need(path.isAbsolute(destination), "absolute-destination-required");
  const parent = fs.realpathSync(path.dirname(destination)),
    physical = path.join(parent, path.basename(destination)),
    relative = path.relative(fs.realpathSync(source), physical);
  need(
    relative === ".." || relative.startsWith(".." + path.sep),
    "destination-must-be-isolated",
  );
  need(!fs.existsSync(destination), "destination-must-be-new");
  fs.mkdirSync(destination, { mode: 0o700 });
  for (const name of ["deployment.json", "config", "secrets", "data"]) {
    function copy(rel) {
      const src = safe(source, rel, {
          directory: fs.lstatSync(path.join(source, rel)).isDirectory(),
        }),
        st = fs.lstatSync(src),
        target = path.join(destination, rel);
      if (st.isDirectory()) {
        fs.mkdirSync(target, { mode: 0o700 });
        for (const name of fs.readdirSync(src)) {
          const child = path.join(rel, name),
            stat = fs.lstatSync(path.join(source, child));
          need(!stat.isSymbolicLink(), "symlink-rejected");
          if (!stat.isDirectory() && volatile(child, stat, config)) continue;
          copy(child);
        }
        const dirfd = fs.openSync(target, "r");
        try {
          fs.fsyncSync(dirfd);
        } finally {
          fs.closeSync(dirfd);
        }
      } else {
        need(st.isFile(), "unsafe-copy-entry");
        fs.copyFileSync(src, target, fs.constants.COPYFILE_EXCL);
        fs.chmodSync(target, 0o600);
        const fd = fs.openSync(target, "r");
        try {
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
      }
    }
    copy(name);
  }
}
function createSnapshot(source, destination) {
  checkDatabases(source);
  copyTree(source, destination);
  const files = inventory(destination),
    databases = checkDatabases(destination);
  const manifest = {
    schemaVersion: 1,
    quiesced: true,
    createdAt: Date.now(),
    files,
    databases,
    digest: digest(canonicalJson(files)),
  };
  const manifestFile = path.join(destination, "snapshot.json");
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  for (const target of [manifestFile, destination]) {
    const fd = fs.openSync(target, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }
  return {
    destination,
    files: files.length,
    digest: manifest.digest,
    quiesced: true,
  };
}
export function restoreSnapshot(
  snapshot,
  destination,
  { expectedDigest } = {},
) {
  need(
    typeof expectedDigest === "string" && /^[a-f0-9]{64}$/.test(expectedDigest),
    "out-of-band-digest-required",
  );
  const manifest = json(safe(snapshot, "snapshot.json"));
  need(
    manifest.schemaVersion === 1 &&
      manifest.quiesced === true &&
      Array.isArray(manifest.files) &&
      manifest.files.length > 0 &&
      manifest.digest === expectedDigest,
    "snapshot-manifest-required",
  );
  const actual = inventory(snapshot);
  need(
    canonicalJson(actual) === canonicalJson(manifest.files) &&
      digest(canonicalJson(actual)) === manifest.digest,
    "snapshot-inventory-mismatch",
  );
  checkDatabases(snapshot);
  copyTree(snapshot, destination);
  need(
    canonicalJson(inventory(destination)) === canonicalJson(manifest.files),
    "restore-inventory-mismatch",
  );
  const databases = checkDatabases(destination);
  fs.writeFileSync(
    path.join(destination, ".restored-from.json"),
    JSON.stringify({
      schemaVersion: 1,
      digest: manifest.digest,
      restoredAt: Date.now(),
    }) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  return {
    destination,
    files: manifest.files.length,
    digest: manifest.digest,
    databases,
    isolated: true,
  };
}
