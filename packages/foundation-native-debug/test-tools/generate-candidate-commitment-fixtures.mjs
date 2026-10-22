/** Fixture authoring only. No SDK/native key import and no caller-provided key. */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  CANONICAL_VERSION,
  MAX_MESSAGE_BYTES,
  SYNTHETIC_KEY_HEX,
  syntheticGoldenV1,
} from "./candidate-commitment-reference.mjs";

const fixturePath = fileURLToPath(
  new URL("../test-cases/candidate-commitment-v1.json", import.meta.url),
);
const base = {
  identity: {
    installation: "installation-a",
    appId: "com.boilerplate",
    environment: "development",
    accountId: "synthetic-account-a",
    generation: 7,
  },
  transitionTicket: "synthetic-ticket-7",
  credentials: { accessToken: "synthetic-access-v1", expiresAt: 4102444800000 },
};
const positives = [];
function positive(name, mutate = () => {}) {
  const input = structuredClone(base);
  mutate(input);
  positives.push({ name, input, expected: syntheticGoldenV1(input) });
}
positive("authenticated-refresh-absent");
positive("authenticated-refresh-present", (v) => {
  v.credentials.refreshToken = "synthetic-refresh-v1";
});
positive("anonymous-generation-zero", (v) => {
  v.identity.accountId = null;
  v.identity.generation = 0;
  v.credentials = null;
});
positive("different-installation", (v) => (v.identity.installation += "-b"));
positive("different-binary-app", (v) => (v.identity.appId += ".other"));
positive("different-environment-staging", (v) => {
  v.identity.environment = "staging";
});
positive("different-environment-production", (v) => {
  v.identity.environment = "production";
});
positive("different-account", (v) => (v.identity.accountId += "-b"));
positive("different-generation", (v) => v.identity.generation++);
positive("different-ticket", (v) => (v.transitionTicket += "-b"));
positive("different-access-token", (v) => (v.credentials.accessToken += "-b"));
positive("different-expiry", (v) => v.credentials.expiresAt++);
positive("different-refresh-token", (v) => {
  v.credentials.refreshToken = "synthetic-refresh-v2";
});
positive("framed-token-pair-ab-c", (v) => {
  v.credentials.accessToken = "ab";
  v.credentials.refreshToken = "c";
});
positive("framed-token-pair-a-bc", (v) => {
  v.credentials.accessToken = "a";
  v.credentials.refreshToken = "bc";
});
positive("ascii-token-punctuation", (v) => {
  v.credentials.accessToken = "!\"#$%&'()*+,-./012:;<=>?@[\\]^_`az{|}~";
  v.credentials.refreshToken = "~!";
});
positive("safe-integer-maximum", (v) => {
  v.identity.generation = Number.MAX_SAFE_INTEGER;
  v.credentials.expiresAt = Number.MAX_SAFE_INTEGER;
});
positive("canonical-zero-expiry-is-not-live-authentication", (v) => {
  v.credentials.expiresAt = 0;
});
positive("maximum-message-33882-bytes", (v) => {
  v.identity.installation = "i".repeat(256);
  v.identity.appId = "a".repeat(256);
  v.identity.accountId = "u".repeat(256);
  v.transitionTicket = "t".repeat(256);
  v.identity.generation = Number.MAX_SAFE_INTEGER;
  v.credentials = {
    accessToken: "A".repeat(16384),
    refreshToken: "R".repeat(16384),
    expiresAt: Number.MAX_SAFE_INTEGER,
  };
});

const negatives = [];
function negative(name, mutate) {
  const input = structuredClone(base);
  mutate(input);
  negatives.push({ name, input, expectedError: "E_REFERENCE_INVALID_INPUT" });
}
negative("unknown-root-key", (v) => (v.extra = true));
negative("unknown-identity-key", (v) => (v.identity.extra = true));
negative("unknown-credentials-key", (v) => (v.credentials.extra = true));
negative("missing-ticket", (v) => delete v.transitionTicket);
negative("missing-generation", (v) => delete v.identity.generation);
negative("missing-access-token", (v) => delete v.credentials.accessToken);
negative("missing-expiry", (v) => delete v.credentials.expiresAt);
negative("null-account-with-credentials", (v) => (v.identity.accountId = null));
negative("account-with-null-credentials", (v) => (v.credentials = null));
negative("boolean-generation", (v) => (v.identity.generation = true));
negative("negative-generation", (v) => (v.identity.generation = -1));
negative("fractional-generation", (v) => (v.identity.generation = 7.5));
negative("unsafe-generation", (v) => {
  v.identity.generation = Number.MAX_SAFE_INTEGER + 1;
});
negative("boolean-expiry", (v) => (v.credentials.expiresAt = false));
negative("negative-expiry", (v) => (v.credentials.expiresAt = -1));
negative("fractional-expiry", (v) => (v.credentials.expiresAt = 1.5));
negative("unsafe-expiry", (v) => {
  v.credentials.expiresAt = Number.MAX_SAFE_INTEGER + 1;
});
negative("unknown-environment", (v) => (v.identity.environment = "preview"));
negative("email-account-not-supported", (v) => {
  v.identity.accountId = "user@example.com";
});
negative(
  "unicode-account-not-supported",
  (v) => (v.identity.accountId = "中文"),
);
negative("leading-space-id", (v) => (v.identity.installation = " id"));
negative("trailing-newline-id", (v) => (v.identity.accountId += "\n"));
negative("id-length-257", (v) => (v.transitionTicket = "t".repeat(257)));
negative("empty-token", (v) => (v.credentials.accessToken = ""));
negative("space-in-token", (v) => (v.credentials.accessToken = "bad token"));
negative("newline-in-token", (v) => (v.credentials.accessToken += "\n"));
negative("del-in-token", (v) => (v.credentials.accessToken += "\u007f"));
negative("unicode-token", (v) => (v.credentials.accessToken = "秘密"));
negative(
  "unpaired-high-surrogate",
  (v) => (v.credentials.accessToken = "\ud800"),
);
negative("unpaired-low-surrogate", (v) => (v.transitionTicket = "\udfff"));
negative("valid-surrogate-pair-is-still-not-ascii", (v) => {
  v.credentials.accessToken = "😀";
});
negative(
  "refresh-null-is-not-absent",
  (v) => (v.credentials.refreshToken = null),
);
negative(
  "refresh-empty-is-not-absent",
  (v) => (v.credentials.refreshToken = ""),
);
negative("token-length-16385", (v) => {
  v.credentials.refreshToken = "R".repeat(16385);
});
const maximum = positives.at(-1).input;
negative("maximum-plus-one-token-byte", (v) => {
  Object.assign(v, structuredClone(maximum));
  v.credentials.accessToken += "A";
});

const fixture = {
  formatVersion: 1,
  canonicalVersion: CANONICAL_VERSION,
  purpose: "test-only-native-candidate-canonical",
  syntheticKeyHex: SYNTHETIC_KEY_HEX,
  maxMessageBytes: MAX_MESSAGE_BYTES,
  boundary:
    "Public synthetic fixtures only. No production key, credential validation, native mint or compare implementation.",
  positives,
  negatives,
};
const text = JSON.stringify(fixture, null, 2) + "\n";
const option = process.argv[2];
if (process.argv.length !== 3 || !["--write", "--check"].includes(option)) {
  console.error(
    "Usage: node generate-candidate-commitment-fixtures.mjs --write|--check",
  );
  process.exitCode = 2;
} else if (option === "--write") {
  writeFileSync(fixturePath, text);
  console.log(
    `Wrote ${positives.length} golden and ${negatives.length} negative synthetic cases.`,
  );
} else if (readFileSync(fixturePath, "utf8") !== text) {
  console.error(
    "Synthetic canonical fixture differs; inspect changes before regenerating.",
  );
  process.exitCode = 1;
} else
  console.log(
    `Verified ${positives.length} golden and ${negatives.length} negative synthetic cases.`,
  );
