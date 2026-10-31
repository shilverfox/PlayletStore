import path from "node:path";
/** Only task-owned diagnostic rounds, including explicitly restarted validation batches. */
export function isOwnedScopeDirectory(root, directory) {
  const relative = path.relative(root, directory).split(path.sep).join("/");
  return /^artifacts\/foundation-v2\/(?:debug-v3-qualification|revalidation-[0-9]{8}T[0-9]{4}\/debug-v3-qualification)\/(?:android|ios)-r[1-9][0-9]*$/.test(
    relative,
  );
}
