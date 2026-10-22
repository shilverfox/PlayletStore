import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
export function validateArtifacts(directory, expectedName) {
  const root = realpathSync(directory);
  const manifest = JSON.parse(
    readFileSync(path.join(root, "mf-manifest.json"), "utf8"),
  );
  if (manifest.name !== expectedName)
    throw new Error(`Unexpected manifest name: ${manifest.name}`);
  const files = new Set([manifest.metaData.remoteEntry.name]);
  for (const group of ["shared", "exposes"])
    for (const item of manifest[group] || []) {
      for (const kind of ["js", "css"])
        for (const loading of ["sync", "async"])
          for (const file of item.assets?.[kind]?.[loading] || [])
            files.add(file);
    }
  for (const file of files) {
    if (typeof file !== "string" || !file || path.isAbsolute(file))
      throw new Error("Invalid artifact path");
    const candidate = path.resolve(root, file);
    if (
      !candidate.startsWith(root + path.sep) ||
      !existsSync(candidate) ||
      !realpathSync(candidate).startsWith(root + path.sep)
    )
      throw new Error(`Missing or unsafe artifact: ${file}`);
  }
  return { name: manifest.name, files: files.size };
}
