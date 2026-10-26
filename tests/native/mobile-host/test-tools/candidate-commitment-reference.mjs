/** TEST-ONLY canonical-v1 reference. Fixed public synthetic key; never a native
 * key provider, bridge, SDK export, authentication check or production mint.
 * Node-only imports intentionally keep this outside RN production SDK src.
 */
import { createHmac } from "node:crypto";

export const CANONICAL_VERSION = 1;
export const MAX_MESSAGE_BYTES = 33882;
export const SYNTHETIC_KEY_HEX =
  "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
export const PREFIX = "foundation-session-candidate-v3";

export class ReferenceInputError extends Error {
  constructor() {
    super("E_REFERENCE_INVALID_INPUT");
    this.code = "E_REFERENCE_INVALID_INPUT";
  }
}
const invalid = () => {
  throw new ReferenceInputError();
};
function object(value, required, optional = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const keys = Reflect.ownKeys(value);
  if (
    required.some((key) => !Object.hasOwn(value, key)) ||
    keys.some(
      (key) =>
        typeof key !== "string" ||
        (!required.includes(key) && !optional.includes(key)),
    )
  )
    invalid();
  const copy = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) invalid();
    copy[key] = descriptor.value;
  }
  return copy;
}
function strictUtf8(value) {
  if (typeof value !== "string") invalid();
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) invalid();
    } else if (unit >= 0xdc00 && unit <= 0xdfff) invalid();
  }
  return Buffer.from(value, "utf8");
}
function identifier(value) {
  const bytes = strictUtf8(value);
  if (
    value.length < 1 ||
    value.length > 256 ||
    !/^[A-Za-z0-9]/u.test(value) ||
    /[^A-Za-z0-9:._-]/u.test(value)
  )
    invalid();
  return bytes;
}
function token(value) {
  const bytes = strictUtf8(value);
  if (value.length < 1 || value.length > 16384 || /[^\x21-\x7e]/u.test(value))
    invalid();
  return bytes;
}
function uint64(value) {
  if (!Number.isSafeInteger(value) || value < 0) invalid();
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(value));
  return bytes;
}
function text(bytes) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return [length, bytes];
}

/** Encodes only the approved message target, NOT a Current/fence authorization.
 * Expiry is a safe integer here; native prepare separately checks live expiry,
 * pending ticket, current owner, compiled environment and four-domain admission.
 */
export function canonicalCandidateV1(input) {
  const request = object(input, [
    "identity",
    "transitionTicket",
    "credentials",
  ]);
  const identity = object(request.identity, [
    "installation",
    "appId",
    "environment",
    "accountId",
    "generation",
  ]);
  const installation = identifier(identity.installation);
  const appId = identifier(identity.appId);
  const environment = identifier(identity.environment);
  if (!["development", "staging", "production"].includes(identity.environment))
    invalid();
  const generation = uint64(identity.generation);
  const ticket = identifier(request.transitionTicket);
  const parts = [
    strictUtf8(PREFIX),
    Buffer.from([0]),
    ...text(installation),
    ...text(appId),
    ...text(environment),
  ];
  if (identity.accountId === null) {
    if (request.credentials !== null) invalid();
    parts.push(Buffer.from([0]), generation, ...text(ticket), Buffer.from([0]));
  } else {
    const account = identifier(identity.accountId);
    const credentials = object(
      request.credentials,
      ["accessToken", "expiresAt"],
      ["refreshToken"],
    );
    parts.push(
      Buffer.from([1]),
      ...text(account),
      generation,
      ...text(ticket),
      Buffer.from([1]),
      ...text(token(credentials.accessToken)),
      uint64(credentials.expiresAt),
    );
    if (Object.hasOwn(credentials, "refreshToken"))
      parts.push(Buffer.from([1]), ...text(token(credentials.refreshToken)));
    else parts.push(Buffer.from([0]));
  }
  const size = parts.reduce((total, part) => total + part.length, 0);
  if (size > MAX_MESSAGE_BYTES) invalid();
  return Buffer.concat(parts, size);
}

/** There is deliberately NO key argument. This fixed public synthetic key has
 * no authority for native candidateAuthorization or any installed application.
 */
export function syntheticGoldenV1(input) {
  const bytes = canonicalCandidateV1(input);
  return Object.freeze({
    messageBytes: bytes.length,
    messageHex: bytes.toString("hex"),
    hmacSha256: createHmac("sha256", Buffer.from(SYNTHETIC_KEY_HEX, "hex"))
      .update(bytes)
      .digest("hex"),
  });
}
