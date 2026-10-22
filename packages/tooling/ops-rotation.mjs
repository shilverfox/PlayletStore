import fs from "node:fs";
import path from "node:path";
import { createPrivateKey, createPublicKey, verify } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  safe,
  secret,
  json,
  inventory,
  digest,
  loadDeployment,
  databasePaths,
} from "./ops-deployment.mjs";
import { canonicalJson } from "../module-contracts/artifact-manifest.mjs";
const need = (ok, code) => {
  if (!ok) throw Error(code);
};
const domains = ["release", "config", "upgrade"];
const publicFingerprint = (key) =>
  digest(createPublicKey(key).export({ type: "spki", format: "der" }));
function evidence(root, trust, relative, stage, expected, now) {
  const envelope = json(safe(root, relative)),
    p = envelope.payload;
  need(
    p?.schemaVersion === 1 && p.stage === stage && p.status === "passed",
    "rotation-proof-required",
  );
  need(
    Number.isSafeInteger(p.observedAt) &&
      p.observedAt >= 0 &&
      p.observedAt <= now + 30000 &&
      now - p.observedAt <= 86400000,
    "rotation-proof-stale",
  );
  const keyFile = trust.rotationAttestors?.[envelope.keyId];
  need(keyFile, "rotation-attestor-not-trusted");
  const key = createPublicKey(fs.readFileSync(safe(root, keyFile)));
  need(
    key.asymmetricKeyType === "ed25519" &&
      verify(
        null,
        Buffer.from(canonicalJson(p)),
        key,
        Buffer.from(envelope.signature ?? "", "base64"),
      ),
    "rotation-proof-signature",
  );
  for (const [name, value] of Object.entries(expected))
    need(
      canonicalJson(p[name]) === canonicalJson(value),
      "rotation-proof-binding",
    );
  const ids = trust.enrollments.map((e) => e.id);
  need(
    ids.length > 0 &&
      ids.every((id) => typeof id === "string" && id) &&
      new Set(ids).size === ids.length,
    "rotation-enrollment-ids-required",
  );
  need(
    Array.isArray(p.enrollmentIds) &&
      canonicalJson([...p.enrollmentIds].sort()) ===
        canonicalJson([...ids].sort()),
    "rotation-fleet-coverage-incomplete",
  );
  return p;
}
function atomic(file, value) {
  const temp = file + ".rotation-next";
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  fs.renameSync(temp, file);
}
/** Operates only on an independently restored, stopped candidate; never hot-swaps live services. */
export function rotateCandidate(
  root,
  stage,
  request,
  { now = Date.now() } = {},
) {
  need(["overlap", "revoke"].includes(stage), "invalid-rotation-stage");
  need(
    fs.existsSync(safe(root, ".restored-from.json")),
    "restored-candidate-required",
  );
  const lease = new DatabaseSync(path.join(root, ".ops-lease.sqlite"));
  try {
    lease.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
  } catch (error) {
    lease.close();
    throw Error("rotation-requires-stopped-candidate");
  }
  try {
    const { config, trust } = loadDeployment(root),
      statePath = path.join(root, "config/rotation-state.json");
    if (stage === "overlap") {
      need(
        !fs.existsSync(statePath) &&
          request.profiles &&
          domains.every((d) => request.profiles[d]),
        "complete-three-domain-overlap-required",
      );
      const nextKeys = {},
        priorKeys = {},
        oldPrivateFiles = {};
      for (const domain of domains) {
        const next = request.profiles[domain],
          profile = trust.profiles[domain];
        need(
          typeof next.keyId === "string" &&
            next.keyId !== profile.activeKeyId &&
            !profile.keys[next.keyId],
          "fresh-rotation-key-required",
        );
        const key = createPrivateKey(secret(root, next.privateKeyFile)),
          publicKey = fs.readFileSync(safe(root, next.publicKeyFile));
        need(
          key.asymmetricKeyType === "ec" &&
            key.asymmetricKeyDetails?.namedCurve === "prime256v1" &&
            publicFingerprint(key) === publicFingerprint(publicKey),
          "rotation-key-mismatch",
        );
        need(
          publicFingerprint(key) !==
            publicFingerprint(
              fs.readFileSync(safe(root, profile.keys[profile.activeKeyId])),
            ),
          "rotation-key-material-reused",
        );
        nextKeys[domain] = {
          keyId: next.keyId,
          fingerprint: publicFingerprint(key),
        };
        priorKeys[domain] = profile.activeKeyId;
        oldPrivateFiles[domain] = config.services[domain].signingPrivateKeyFile;
        for (const enrollment of trust.enrollments)
          need(
            enrollment.keys?.[domain]?.includes(next.keyId),
            "new-key-not-enrolled",
          );
      }
      need(
        new Set(Object.values(nextKeys).map((k) => k.fingerprint)).size === 3,
        "independent-rotation-domains-required",
      );
      evidence(
        root,
        trust,
        request.proofFile,
        "overlap",
        {
          enrollmentDigest: digest(canonicalJson(trust.enrollments)),
          priorKeys,
          nextKeys,
        },
        now,
      );
      for (const domain of domains) {
        const next = request.profiles[domain];
        trust.profiles[domain].keys[next.keyId] = next.publicKeyFile;
        trust.profiles[domain].activeKeyId = next.keyId;
        config.services[domain].signingKeyId = next.keyId;
        config.services[domain].signingPrivateKeyFile = next.privateKeyFile;
      }
      const minimumOverlapMs = Math.max(
        ...["config", "upgrade"].map(
          (d) => config.services[d].maxTtlMs ?? 86400000,
        ),
      );
      need(
        Number.isSafeInteger(minimumOverlapMs) &&
          minimumOverlapMs >= 1000 &&
          minimumOverlapMs <= 86400000,
        "invalid-rotation-ttl",
      );
      let latestPolicyExpiry = 0;
      for (const domain of ["config", "upgrade"]) {
        const db = new DatabaseSync(safe(root, databasePaths(config)[domain]), {
          readOnly: true,
        });
        try {
          latestPolicyExpiry = Math.max(
            latestPolicyExpiry,
            db.prepare("SELECT MAX(expires) value FROM policies").get().value ??
              0,
          );
        } finally {
          db.close();
        }
      }
      atomic(path.join(root, config.trustFile), trust);
      atomic(path.join(root, "deployment.json"), config);
      loadDeployment(root);
      const state = {
        schemaVersion: 1,
        stage: "overlap",
        startedAt: now,
        earliestRevokeAt: Math.max(now + minimumOverlapMs, latestPolicyExpiry),
        priorKeys,
        nextKeys,
        oldPrivateFiles,
        enrollmentDigest: digest(canonicalJson(trust.enrollments)),
      };
      atomic(statePath, state);
      return {
        stage: "overlap",
        domains,
        earliestRevokeAt: state.earliestRevokeAt,
        offlineCandidate: true,
      };
    }
    const state = json(safe(root, "config/rotation-state.json"));
    need(
      state.stage === "overlap" && now >= state.earliestRevokeAt,
      "rotation-overlap-not-expired",
    );
    for (const domain of domains)
      need(
        config.services[domain].signingKeyId === state.nextKeys[domain].keyId,
        "rotation-active-key-mismatch",
      );
    evidence(
      root,
      trust,
      request.proofFile,
      "revoke",
      {
        enrollmentDigest: digest(canonicalJson(trust.enrollments)),
        priorKeys: state.priorKeys,
        nextKeys: state.nextKeys,
        earliestRevokeAt: state.earliestRevokeAt,
      },
      now,
    );
    const db = new DatabaseSync(safe(root, databasePaths(config).release), {
      readOnly: true,
    });
    try {
      for (const row of db.prepare("SELECT signature FROM releases").all())
        need(
          JSON.parse(row.signature).keyId !== state.priorKeys.release,
          "historical-release-key-still-referenced",
        );
    } finally {
      db.close();
    }
    for (const domain of domains) {
      need(
        trust.profiles[domain].activeKeyId !== state.priorKeys[domain],
        "cannot-revoke-active-key",
      );
      delete trust.profiles[domain].keys[state.priorKeys[domain]];
      for (const enrollment of trust.enrollments)
        enrollment.keys[domain] = enrollment.keys[domain].filter(
          (id) => id !== state.priorKeys[domain],
        );
    }
    atomic(path.join(root, config.trustFile), trust);
    loadDeployment(root);
    for (const file of Object.values(state.oldPrivateFiles))
      fs.unlinkSync(safe(root, file));
    atomic(statePath, { ...state, stage: "revoked", revokedAt: now });
    return { stage: "revoked", domains, offlineCandidate: true };
  } finally {
    lease.exec("ROLLBACK");
    lease.close();
  }
}
