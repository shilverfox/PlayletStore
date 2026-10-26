import fs from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import crypto from "node:crypto";

const [input, output, sdkTypescript, prettierEntry] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const ts = require(sdkTypescript);
const prettier = await import(pathToFileURL(prettierEntry));
const before = fs.readFileSync(input, "utf8");
const options = {
  parser: "typescript",
  printWidth: 100,
  singleQuote: true,
  trailingComma: "none",
};
const after = await prettier.format(before, options);
function semantic(text) {
  const source = ts.createSourceFile(
    input,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.ETS,
  );
  if (source.parseDiagnostics.length)
    throw new Error(`ArkTS parse diagnostics: ${input}`);
  function node(value) {
    if (ts.isParenthesizedExpression(value)) return node(value.expression);
    const children = [];
    ts.forEachChild(value, (child) => {
      children.push(node(child));
    });
    const scalar =
      ts.isIdentifier(value) ||
      ts.isLiteralExpression(value) ||
      ts.isTemplateHead(value) ||
      ts.isTemplateMiddle(value) ||
      ts.isTemplateTail(value)
        ? value.text
        : null;
    return [value.kind, scalar, children];
  }
  return JSON.stringify(node(source));
}
const oldTree = semantic(before);
if (oldTree !== semantic(after)) throw new Error(`ArkTS AST changed: ${input}`);
if (after !== (await prettier.format(after, options)))
  throw new Error(`Not idempotent: ${input}`);
fs.writeFileSync(output, after);
console.log(
  JSON.stringify({
    semanticSHA256: crypto.createHash("sha256").update(oldTree).digest("hex"),
    sdkVersion: ts.version,
    prettierVersion: prettier.version,
  }),
);
