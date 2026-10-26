// Explicit historical-source comparison only, isolated --require test process.
// Never enabled in product or the normal current-source test command.
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { execFileSync } = require("node:child_process");
const archive = process.env.FOUNDATION_SESSION_BASELINE_ARCHIVE;
if (!archive || !path.isAbsolute(archive))
  throw Error("Explicit absolute baseline archive required");
const bytes = execFileSync("tar", [
  "-xOf",
  archive,
  "package/harmony/src/main/ets/SessionStore.ets",
]);
const target = path.resolve(
    __dirname,
    "../../../packages/foundation-native-session/harmony/src/main/ets/SessionStore.ets",
  ),
  original = fs.readFileSync;
fs.readFileSync = function (file, encoding, ...options) {
  if (typeof file === "string" && path.resolve(file) === target) {
    process.stderr.write(
      "[EXPLICIT_OLD_SESSION_SOURCE] " +
        JSON.stringify({
          archive,
          sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
        }) +
        "\n",
    );
    return typeof encoding === "string"
      ? bytes.toString(encoding)
      : Buffer.from(bytes);
  }
  return original.call(this, file, encoding, ...options);
};
