// Controlled source-port regression only: exact Boot ETS read -> explicitly supplied candidate.
// Other repo tests/config and the .0 package remain physical and unchanged. Not npm consumer proof.
const fs = require("node:fs"),
  path = require("node:path");
const base = process.env.FOUNDATION_BOOT_CANDIDATE_DIR;
if (!base) throw Error("Explicit candidate path required");
const original = path.resolve(
  __dirname,
  "../../../foundation-native-boot/harmony/src/main/ets/FoundationBoot.ets",
);
const read = fs.readFileSync;
let observed = false;
fs.readFileSync = function (file, ...args) {
  const selected = typeof file === "string" && path.resolve(file) === original;
  const target = selected
    ? path.join(base, "src/main/ets/FoundationBoot.ets")
    : file;
  if (selected && !observed) {
    observed = true;
    const bytes = read(target);
    if (!bytes.includes(Buffer.from("static async withSessionGate")))
      throw Error("Candidate gate missing");
    process.stderr.write(
      "[CONTROLLED_BOOT_CANDIDATE_READ] " +
        target +
        " " +
        require("node:crypto")
          .createHash("sha256")
          .update(bytes)
          .digest("hex") +
        "\n",
    );
  }
  return read.call(this, target, ...args);
};
