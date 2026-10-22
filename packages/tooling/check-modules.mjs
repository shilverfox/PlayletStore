import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateArtifacts } from "../module-contracts/validate-artifacts.mjs";
import {selectModules} from './module-definitions.mjs';
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../artifacts/modules",
);
const selection=selectModules();
for (const platform of selection.platforms)
  for (const {moduleId:name} of selection.modules.filter((m) => m.platforms.includes(platform)))
    console.log(
      platform,
      validateArtifacts(path.join(root, platform, name), name),
    );
