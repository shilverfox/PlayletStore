// Test-only syntax adapter. Platform imports are replaced by each test's explicit
// ports; authored implementations execute unchanged after TypeScript erasure.
const ts = require("typescript");
const { stripTypeScriptTypes } = require("node:module");

function transpileEts(
  source,
  { fileName = "test.ets", keepExports = false } = {},
) {
  const tree = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  if (tree.parseDiagnostics.length) {
    throw new SyntaxError(
      ts.flattenDiagnosticMessageText(
        tree.parseDiagnostics[0].messageText,
        "\n",
      ),
    );
  }
  const edits = [];
  for (const statement of tree.statements) {
    if (
      ts.isImportDeclaration(statement) ||
      ts.isImportEqualsDeclaration(statement)
    ) {
      edits.push([statement.getStart(tree), statement.end]);
    } else if (!keepExports && ts.isExportDeclaration(statement)) {
      edits.push([statement.getStart(tree), statement.end]);
    } else if (!keepExports && ts.isExportAssignment(statement)) {
      throw new SyntaxError(
        "Function-port loader does not accept export assignments",
      );
    } else if (!keepExports && ts.canHaveModifiers(statement)) {
      for (const modifier of ts.getModifiers(statement) || []) {
        if (
          modifier.kind === ts.SyntaxKind.ExportKeyword ||
          modifier.kind === ts.SyntaxKind.DefaultKeyword
        ) {
          edits.push([modifier.getStart(tree), modifier.end]);
        }
      }
    }
  }
  for (const [start, end] of edits.sort((a, b) => b[0] - a[0])) {
    source = source.slice(0, start) + source.slice(end);
  }
  return stripTypeScriptTypes(source, { mode: "transform" });
}

module.exports = { transpileEts };
