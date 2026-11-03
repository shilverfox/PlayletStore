import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../..");
const packages = ["session", "storage", "boot", "files", "http", "image"];
const declarations = (source) =>
  [
    ...source.matchAll(
      /^(?:(?:public|internal|private|fun|data|sealed|enum|abstract|open|value|inline|annotation|const|suspend|tailrec)\s+)*(?:class|object|interface|typealias|fun|val)\s+(?:<[^>]+>\s*)?([A-Za-z_][A-Za-z_0-9]*)/gm,
    ),
  ].map((match) => match[1]);
const packageName = (source) => /^package\s+([\w.]+)/m.exec(source)?.[1];
let index;
function productionSources() {
  return (index ??= packages.flatMap((name) => {
    const directory = path.join(
      root,
      `packages/foundation-native-${name}/android/src/main/java/org/foundation/${name}`,
    );
    return fs
      .readdirSync(directory)
      .filter((file) => file.endsWith(".kt"))
      .map((file) => {
        const filename = path.join(directory, file);
        const source = fs.readFileSync(filename, "utf8");
        return {
          filename,
          source,
          namespace: packageName(source),
          declarations: declarations(source),
        };
      });
  }));
}

/** Complete real production compilation units required by supplied sources.
 * Explicit harness model declarations retain precedence; no implementation is
 * generated or substituted here. Missing source files fail at read time. */
export function androidNativeSourceClosure(files) {
  const result = [...new Set(files.map((file) => path.resolve(file)))];
  const sources = result.map((file) => fs.readFileSync(file, "utf8"));
  const declared = new Set(sources.flatMap(declarations));
  for (let cursor = 0; cursor < sources.length; cursor++) {
    const source = sources[cursor];
    const namespace = packageName(source);
    for (const candidate of productionSources()) {
      if (result.includes(candidate.filename)) continue;
      const needed = candidate.declarations.some((name) => {
        if (declared.has(name)) return false;
        if (!new RegExp(`\\b${name}\\b`).test(source)) return false;
        return (
          namespace === candidate.namespace ||
          source.includes(`${candidate.namespace}.${name}`) ||
          source.includes(`import ${candidate.namespace}.*`)
        );
      });
      if (!needed) continue;
      result.push(candidate.filename);
      sources.push(candidate.source);
      for (const name of candidate.declarations) declared.add(name);
    }
  }
  return result;
}
