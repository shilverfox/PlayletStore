/** Extract the real top-level facade, independent of surrounding KDoc formatting.
 * Kotlin formatting keeps nested declaration braces indented; fail closed if the
 * expected following top-level declaration or facade closing brace is absent. */
export function sessionDebugPolicySource(source) {
  const start = source.search(/^object SessionDebugPolicy \{/m);
  const following = source.search(/^class SessionTrustedOsBase\(/m);
  if (start < 0 || following <= start)
    throw Error("Actual Session Debug facade boundary missing");
  const body = source.slice(start, following);
  const closing = /^\}$/m.exec(body);
  if (!closing) throw Error("Actual Session Debug facade boundary missing");
  return body.slice(0, closing.index + 1) + "\n";
}
