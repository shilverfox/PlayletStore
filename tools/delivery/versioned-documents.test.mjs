import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CURRENT_PACKAGES_START,
  CURRENT_PACKAGES_END,
  validateVersionedDocuments,
} from "./versioned-documents.mjs";

const nativeName = "@foundation/native-security";
const sdkName = "@foundation/security";
const storageName = "@foundation/native-storage";
const filesName = "@foundation/native-files";
const release = "0.1.0-next.3";
const block = (text) =>
  `${CURRENT_PACKAGES_START}\n${text}\n${CURRENT_PACKAGES_END}\n`;

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "versioned-documents-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const rows = new Map();
  function item(name, version, manifest = {}) {
    const absoluteDirectory = path.join(base, name.split("/")[1]);
    fs.mkdirSync(absoluteDirectory);
    const entry = {
      name,
      absoluteDirectory,
      manifest: { name, version, files: [], ...manifest },
    };
    rows.set(name, entry);
    return entry;
  }
  const native = item(nativeName, release, {
    dependencies: { [storageName]: "0.1.0-next.1" },
    peerDependencies: { [filesName]: "0.1.0-next.0" },
  });
  const sdk = item(sdkName, release, {
    peerDependencies: { [nativeName]: release },
  });
  item(storageName, "0.1.0-next.1");
  item(filesName, "0.1.0-next.0");
  native.versionedDocuments = [
    { file: "README.md", packages: [nativeName] },
    { file: "ANDROID.md", packages: [nativeName, storageName] },
    { file: "IOS.md", packages: [nativeName] },
    { file: "harmony/README.md", packages: [nativeName, filesName] },
  ];
  sdk.versionedDocuments = [
    { file: "README.md", packages: [sdkName, nativeName] },
  ];
  native.manifest.files = native.versionedDocuments.map((entry) => entry.file);
  sdk.manifest.files = ["README.md"];
  const write = (entry, file, text) => {
    const target = path.join(entry.absoluteDirectory, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  };
  write(native, "README.md", block(`Version \`${nativeName}@${release}\`.`));
  write(
    native,
    "ANDROID.md",
    block(
      `Install \`${nativeName}@${release}\` and \`${storageName}@0.1.0-next.1\`.`,
    ),
  );
  write(native, "IOS.md", block(`Install \`${nativeName}@${release}\`.`));
  write(
    native,
    "harmony/README.md",
    block(
      `\`${nativeName}@${release}\` owns the HAR. Use \`${filesName}@0.1.0-next.0\`, RNOH 0.84.4 (\`@rnoh/react-native-openharmony@0.84.4\`).`,
    ),
  );
  write(
    sdk,
    "README.md",
    block(
      `Install \`${sdkName}@${release}\` with peer \`${nativeName}@${release}\`.`,
    ),
  );
  const catalog = { packages: [...rows.values()] };
  return { base, native, sdk, rows, catalog, write };
}

test("five current delivery sections follow individual manifest versions and exact peers", (t) => {
  const { native, sdk, catalog } = fixture(t);
  const checked = [
    ...validateVersionedDocuments(native, catalog),
    ...validateVersionedDocuments(sdk, catalog),
  ];
  assert.equal(checked.length, 5);
  assert.equal(
    checked.reduce((sum, doc) => sum + doc.packages.length, 0),
    8,
  );
  assert.equal(checked[1].packages[1].version, "0.1.0-next.1");
  assert.equal(checked[3].packages[1].version, "0.1.0-next.0");
});

test("regression mutations reject stale Android install and Harmony owner identity", (t) => {
  for (const file of ["ANDROID.md", "harmony/README.md"]) {
    const f = fixture(t);
    const target = path.join(f.native.absoluteDirectory, file);
    fs.writeFileSync(
      target,
      fs
        .readFileSync(target, "utf8")
        .replace(`${nativeName}@${release}`, `${nativeName}@0.1.0-next.1`),
    );
    assert.throws(
      () => validateVersionedDocuments(f.native, f.catalog),
      /current package version mismatch/,
    );
  }
});

test("historical introduced versions stay valid outside the current section", (t) => {
  const { native, catalog, write } = fixture(t);
  write(
    native,
    "ANDROID.md",
    `${block(`Install \`${nativeName}@${release}\` and \`${storageName}@0.1.0-next.1\`.`)}\n## Introduced in 0.1.0-next.1\nHistorical \`${nativeName}@0.1.0-next.1\` had a different defect; never install this as the current version.\n`,
  );
  assert.equal(validateVersionedDocuments(native, catalog).length, 4);
});

test("a correct prose pin cannot hide an unversioned or stale copied install command", (t) => {
  for (const suffix of ["", "@latest", "@^0.1.0-next.3", "@0.1.0-next.1"]) {
    const { native, catalog, write } = fixture(t);
    write(
      native,
      "README.md",
      block(
        `Current \`${nativeName}@${release}\`.\n\`npm install ${nativeName}${suffix}\``,
      ),
    );
    assert.throws(
      () => validateVersionedDocuments(native, catalog),
      /current package version mismatch/,
    );
  }
});

test("dependency, optional peer and future release drift are checked against actual manifests", (t) => {
  const f = fixture(t);
  f.native.manifest.dependencies[storageName] = "0.1.0-next.2";
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /exact declared dependency/,
  );
  f.native.manifest.dependencies[storageName] = "0.1.0-next.1";
  f.native.manifest.peerDependencies[filesName] = "^0.1.0-next.0";
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /exact declared dependency/,
  );
  f.native.manifest.peerDependencies[filesName] = "0.1.0-next.0";
  f.native.manifest.version = "0.1.0-next.4";
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /current package version mismatch/,
  );
  assert.throws(
    () => validateVersionedDocuments(f.sdk, f.catalog),
    /exact declared dependency/,
  );
});

test("missing, repeated, reversed or unknown marker pairs cannot disable checking", (t) => {
  for (const text of [
    "Current version omitted markers",
    block(""),
    block(`${nativeName}@${release}`) + block(`${nativeName}@${release}`),
    `${CURRENT_PACKAGES_END}\n${nativeName}@${release}\n${CURRENT_PACKAGES_START}`,
    "<!-- foundation-current-packages:other -->\n" +
      block(`${nativeName}@${release}`),
  ]) {
    const f = fixture(t);
    f.write(f.native, "README.md", text);
    assert.throws(
      () => validateVersionedDocuments(f.native, f.catalog),
      /marker pair|missing current package coordinate/,
    );
  }
});

test("unregistered references and missing identities fail even when other pins match", (t) => {
  for (const text of [
    `${nativeName}@${release} @foundation/typo@${release}`,
    `${nativeName}@${release} ${storageName}@0.1.0-next.1`,
    "RNOH 0.84.4 only",
  ]) {
    const f = fixture(t);
    f.write(f.native, "README.md", block(text));
    assert.throws(
      () => validateVersionedDocuments(f.native, f.catalog),
      /unregistered current package reference|missing current package coordinate/,
    );
  }
  const f = fixture(t);
  f.native.versionedDocuments[0].packages = [storageName];
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /including package identity/,
  );
});

test("current registration cannot invent catalog relationships or duplicate files", (t) => {
  const f = fixture(t);
  f.native.versionedDocuments[0].packages.push("@foundation/missing");
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /unknown catalog package/,
  );
  f.native.versionedDocuments[0].packages.pop();
  f.native.versionedDocuments[0].packages.push(sdkName);
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /exact declared dependency/,
  );
  f.native.versionedDocuments[0].packages.pop();
  f.native.versionedDocuments.push(f.native.versionedDocuments[0]);
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /duplicate current document registration/,
  );
});

test("only published regular Markdown files inside the package can provide current sections", (t) => {
  for (const file of [
    "../README.md",
    "/README.md",
    "harmony/../README.md",
    "harmony\\README.md",
    "README.js",
  ]) {
    const f = fixture(t);
    f.native.versionedDocuments[0].file = file;
    assert.throws(
      () => validateVersionedDocuments(f.native, f.catalog),
      /invalid or duplicate/,
    );
  }
  const f = fixture(t);
  f.native.manifest.files = f.native.manifest.files.filter(
    (file) => file !== "README.md",
  );
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /explicit published file/,
  );
});

test("symbolic files and parent directories cannot substitute current installation evidence", (t) => {
  for (const parent of [false, true]) {
    const f = fixture(t);
    const original = path.join(
      f.native.absoluteDirectory,
      parent ? "harmony" : "README.md",
    );
    const target = path.join(f.base, parent ? "other-directory" : "other.md");
    fs.renameSync(original, target);
    fs.symlinkSync(target, original);
    assert.throws(
      () => validateVersionedDocuments(f.native, f.catalog),
      /cannot use symbolic links/,
    );
  }
});

test("unconfigured packages retain their existing delivery checks", () => {
  assert.deepEqual(
    validateVersionedDocuments({ name: "@foundation/other" }, { packages: [] }),
    [],
  );
  assert.throws(
    () =>
      validateVersionedDocuments(
        { name: nativeName, versionedDocuments: [] },
        { packages: [] },
      ),
    /nonempty/,
  );
});

function harmonyFixture(t) {
  const f = fixture(t);
  const file = "harmony/oh-package.json5";
  const files = f.rows.get(filesName);
  for (const item of [f.native, files]) {
    item.nativeFiles = [file];
    item.manifest.files.push(file);
  }
  f.native.versionedDocuments = [
    {
      file: "harmony/README.md",
      packages: [nativeName, filesName],
      coordinate: "harmony",
    },
  ];
  const writeOwner = (version = "0.1.0-next.1", dependency = "0.1.0-next.2") =>
    f.write(
      f.native,
      file,
      `{name:'${nativeName}',version:'${version}',dependencies:{'${filesName}':'${dependency}'}}`,
    );
  writeOwner();
  f.write(files, file, `{name:'${filesName}',version:'0.1.0-next.2'}`);
  f.write(
    f.native,
    "harmony/README.md",
    block(`${nativeName}@0.1.0-next.1 requires ${filesName}@0.1.0-next.2.`),
  );
  return { ...f, file, files, writeOwner };
}

test("explicit Harmony document coordinates follow actual HAR versions while npm remains the default", (t) => {
  const f = harmonyFixture(t);
  const docs = validateVersionedDocuments(f.native, f.catalog);
  assert.deepEqual(
    docs[0].packages.map((p) => p.version),
    ["0.1.0-next.1", "0.1.0-next.2"],
  );
  delete f.native.versionedDocuments[0].coordinate;
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /current package version mismatch/,
  );
  f.write(
    f.native,
    "harmony/README.md",
    block(`${nativeName}@${release} requires ${filesName}@0.1.0-next.0.`),
  );
  assert.equal(validateVersionedDocuments(f.native, f.catalog).length, 1);
  f.native.versionedDocuments[0].coordinate = "ohpm";
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /invalid or duplicate/,
  );
});

test("Harmony documentation refuses npm identities and wrong HAR dependency pins", (t) => {
  for (const text of [
    `${nativeName}@${release} requires ${filesName}@0.1.0-next.2.`,
    `${nativeName}@0.1.0-next.1 requires ${filesName}@0.1.0-next.0.`,
  ]) {
    const f = harmonyFixture(t);
    f.write(f.native, "harmony/README.md", block(text));
    assert.throws(
      () => validateVersionedDocuments(f.native, f.catalog),
      /current package version mismatch/,
    );
  }
  const f = harmonyFixture(t);
  f.writeOwner("0.1.0-next.1", "0.1.0-next.0");
  assert.throws(
    () => validateVersionedDocuments(f.native, f.catalog),
    /exact declared HAR dependency/,
  );
});

test("Harmony coordinate evidence is registered plain data, never linked or executable", (t) => {
  const unregistered = harmonyFixture(t);
  unregistered.files.nativeFiles = [];
  assert.throws(
    () => validateVersionedDocuments(unregistered.native, unregistered.catalog),
    /unregistered Harmony manifest/,
  );
  const linked = harmonyFixture(t);
  const manifest = path.join(linked.native.absoluteDirectory, linked.file);
  fs.renameSync(manifest, manifest + ".actual");
  fs.symlinkSync(manifest + ".actual", manifest);
  assert.throws(
    () => validateVersionedDocuments(linked.native, linked.catalog),
    /cannot use symbolic links/,
  );
  const expression = harmonyFixture(t);
  expression.write(
    expression.native,
    expression.file,
    `{name:'${nativeName}',version:(()=> '0.1.0-next.1')()}`,
  );
  assert.throws(
    () => validateVersionedDocuments(expression.native, expression.catalog),
    /Non-data native manifest/,
  );
});
