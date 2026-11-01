import { safePath } from "./index.ts";
import type { SignedArtifact } from "./index.ts";
export interface TransactionFiles {
  listChildren(path: string): Promise<{ name: string; isDirectory: boolean }[]>;
  readText(path: string): Promise<string | null>;
  writeTextAtomic(path: string, text: string): Promise<void>;
  inspectFile(path: string): Promise<{ size: number; sha256: string }>;
  moveDirectory(source: string, target: string): Promise<void>;
  removeTree(path: string): Promise<void>;
}
export type RepairRegistration = {
  journal: string;
  stage: string;
  target: string;
  quarantine: string;
};
type Journal = {
  schemaVersion: 1;
  stage: string;
  target: string;
  quarantine: string;
  phase: "prepared" | "isolated" | "committed";
};
async function exists(files: TransactionFiles, handle: string) {
  const parts = safePath(handle).split("/");
  const name = parts.pop()!;
  return (await files.listChildren(parts.join("/"))).some(
    (entry) => entry.name === name,
  );
}
export async function matchesInventory(
  files: TransactionFiles,
  handle: string,
  artifact: SignedArtifact,
): Promise<boolean> {
  try {
    const allowed = new Set(
      artifact.manifest.files.map((file) => safePath(file.path)),
    );
    allowed.add("signed-artifact.json");
    const walk = async (prefix: string): Promise<boolean> => {
      for (const item of await files.listChildren(
        prefix ? `${handle}/${prefix}` : handle,
      )) {
        safePath(item.name);
        if (item.name.includes("/")) throw Error("Invalid native child name");
        const relative = prefix ? `${prefix}/${item.name}` : item.name;
        if (item.isDirectory) {
          if (
            ![...allowed].some((file) => file.startsWith(relative + "/")) ||
            !(await walk(relative))
          )
            return false;
        } else if (!allowed.has(relative)) return false;
      }
      return true;
    };
    if (!(await walk(""))) return false;
    for (const file of artifact.manifest.files) {
      const actual = await files.inspectFile(
        `${handle}/${safePath(file.path)}`,
      );
      if (actual.size !== file.size || actual.sha256 !== file.sha256)
        return false;
    }
    return true;
  } catch {
    return false;
  }
}
/** Caller must hold the global module-store OS lock, and validate the incoming signature first. */
export async function commitRepair(
  files: TransactionFiles,
  stage: string,
  target: string,
  createId: () => string,
  beforeCreateRepair?: (registration: RepairRegistration) => Promise<void>,
): Promise<void> {
  safePath(stage);
  safePath(target);
  if (!stage.startsWith("staging/") || !target.startsWith("installed/"))
    throw Error("Invalid repair boundary");
  const signedText = await files.readText(`${stage}/signed-artifact.json`);
  if (signedText === null || signedText.length > 524288)
    throw Error("Missing staged metadata");
  const incoming = JSON.parse(signedText) as SignedArtifact;
  if (!(await matchesInventory(files, stage, incoming)))
    throw Error("Staged inventory invalid");
  if (!(await exists(files, target))) {
    await files.moveDirectory(stage, target);
    return;
  }
  if (
    (await matchesInventory(files, target, incoming)) &&
    (await files.readText(`${target}/signed-artifact.json`)) === signedText
  ) {
    // Installed content is immutable. Only an identical signed envelope is a no-op;
    // changed metadata follows the same registered replacement transaction as repair.
    await files.removeTree(stage);
    return;
  }
  const id = createId();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id))
    throw Error("Invalid repair id");
  const journalPath = `journals/${id}.json`;
  const journal: Journal = {
    schemaVersion: 1,
    stage,
    target,
    quarantine: `quarantine/${id}`,
    phase: "prepared",
  };
  await beforeCreateRepair?.({
    journal: journalPath,
    stage,
    target,
    quarantine: journal.quarantine,
  });
  await files.writeTextAtomic(journalPath, JSON.stringify(journal));
  await files.moveDirectory(target, journal.quarantine);
  journal.phase = "isolated";
  await files.writeTextAtomic(journalPath, JSON.stringify(journal));
  await files.moveDirectory(stage, target);
  journal.phase = "committed";
  await files.writeTextAtomic(journalPath, JSON.stringify(journal));
  await files.removeTree(journalPath);
}
/** Recovery never promotes a stage. Existing pointer selection is verified separately before execution. */
export async function recoverRepairs(files: TransactionFiles): Promise<void> {
  for (const item of await files.listChildren("journals")) {
    if (item.isDirectory || !/^[-A-Za-z0-9._]+\.json$/.test(item.name))
      throw Error("Invalid journal entry");
    const handle = `journals/${item.name}`;
    const raw = await files.readText(handle);
    if (raw === null || raw.length > 8192) throw Error("Invalid journal");
    const journal = JSON.parse(raw) as Journal;
    if (
      journal.schemaVersion !== 1 ||
      !["prepared", "isolated", "committed"].includes(journal.phase) ||
      !journal.stage?.startsWith("staging/") ||
      !journal.target?.startsWith("installed/") ||
      !journal.quarantine?.startsWith("quarantine/")
    )
      throw Error("Invalid repair journal");
    for (const name of [journal.stage, journal.target, journal.quarantine])
      safePath(name);
    const targetExists = await exists(files, journal.target);
    const quarantineExists = await exists(files, journal.quarantine);
    if (!targetExists && quarantineExists)
      await files.moveDirectory(journal.quarantine, journal.target);
    if (!targetExists && !quarantineExists)
      throw Error("Repair lost both installed and quarantine directories");
    if (await exists(files, journal.stage))
      await files.removeTree(journal.stage);
    await files.removeTree(handle);
  }
  // Only run under the global lock: no process can have a live download here.
  for (const item of await files.listChildren("staging")) {
    if (!item.name.startsWith("modules-")) continue;
    safePath(item.name);
    if (item.name.includes("/")) throw Error("Invalid staging child");
    await files.removeTree(`staging/${item.name}`);
  }
}
