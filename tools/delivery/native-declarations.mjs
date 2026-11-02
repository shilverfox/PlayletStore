// Restricted readers for declarations the delivery BOM understands. Never
// evaluate Ruby/Groovy or infer an unregistered native dependency from a name.
export function readPodDeclarations(source, label) {
  const subspecs = [],
    dependencies = [];
  let active = null;
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    const subspec = line.match(
      /^s\.subspec\s+(['"])([A-Za-z][A-Za-z0-9_-]*)\1\s+do\s+\|([a-z][A-Za-z0-9_]*)\|$/u,
    );
    if (subspec) {
      if (active || subspecs.includes(subspec[2]))
        throw Error("Unsupported/duplicate Pod subspec: " + label);
      active = { name: subspec[2], variable: subspec[3] };
      subspecs.push(active.name);
      continue;
    }
    if (line === "end" && active) {
      active = null;
      continue;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*\.dependency\b/u.test(line)) continue;
    const match = line.match(
      /^([A-Za-z_][A-Za-z0-9_]*)\.dependency\s+(['"])([^'"]+)\2(?:,\s*(.+))?$/u,
    );
    if (!match || (match[1] !== "s" && match[1] !== active?.variable))
      throw Error("Unsupported Pod dependency: " + label + ":" + line);
    dependencies.push({
      name: match[3],
      expression: match[4] ?? null,
      ...(match[1] === "s" ? {} : { subspec: active.name }),
    });
  }
  return { subspecs, dependencies };
}

export function podRequestedVersion(expression, dependencies) {
  if (!expression) return null;
  const interpolation = expression.match(
    /^"= #\{metadata\["dependencies"\]\["([^"]+)"\]\}"$/u,
  );
  const fetch = expression.match(
    /^metadata\.fetch\((['"])dependencies\1\)\.fetch\((['"])([^'"]+)\2\)$/u,
  );
  if (interpolation || fetch)
    return (
      dependencies[(interpolation ?? fetch)[interpolation ? 1 : 3]] ?? null
    );
  return (
    expression.match(/^['"](=?\s*[^'"]+)['"]$/u)?.[1]?.replace(/^=\s*/u, "") ??
    null
  );
}

export function registeredExternalNative(item, manifest, platform, nativeName) {
  const npmName = item.externalNativeDependencies?.[platform]?.[nativeName];
  if (!npmName) return null;
  // Some native libraries have no npm wrapper. Register their actual native
  // distribution instead of inventing an npm identity or omitting the pin.
  if (typeof npmName === "object") {
    const pin = npmName;
    if (
      platform !== "iosPods" ||
      Array.isArray(pin) ||
      Object.keys(pin).sort().join(",") !== "license,source,version" ||
      !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(pin.version ?? "") ||
      typeof pin.source !== "string" ||
      pin.source.length > 500 ||
      typeof pin.license !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9.+-]{0,79}$/u.test(pin.license)
    )
      throw Error("Unpinned external native artifact: " + nativeName);
    let url;
    try {
      url = new URL(pin.source);
    } catch {
      throw Error("Invalid external native source: " + nativeName);
    }
    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error("Invalid external native source: " + nativeName);
    return {
      name: nativeName,
      version: pin.version,
      distribution: "cocoapods",
      source: pin.source,
      license: pin.license,
    };
  }
  if (typeof npmName !== "string")
    throw Error("Invalid external native mapping: " + nativeName);
  const versions = [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
  ].flatMap((field) =>
    manifest[field]?.[npmName] ? [manifest[field][npmName]] : [],
  );
  const version = versions[0];
  if (
    npmName.startsWith("@foundation/") ||
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(version ?? "") ||
    versions.some((value) => value !== version)
  )
    throw Error("Unpinned external native dependency: " + nativeName);
  return { name: npmName, version };
}

export function validateExternalNativeRegistry(item, manifest) {
  const registry = item.externalNativeDependencies ?? {};
  if (!registry || typeof registry !== "object" || Array.isArray(registry))
    throw Error("Invalid external native registry: " + item.name);
  for (const [platform, entries] of Object.entries(registry)) {
    if (
      !["androidProjects", "iosPods"].includes(platform) ||
      !entries ||
      typeof entries !== "object" ||
      Array.isArray(entries)
    )
      throw Error("Invalid external native platform: " + platform);
    for (const [name, npmName] of Object.entries(entries)) {
      if (
        !/^[A-Za-z][A-Za-z0-9_-]*$/u.test(name) ||
        !(
          typeof npmName === "string" ||
          (npmName && typeof npmName === "object" && !Array.isArray(npmName))
        )
      )
        throw Error("Invalid external native mapping: " + name);
      registeredExternalNative(item, manifest, platform, name);
    }
  }
}
