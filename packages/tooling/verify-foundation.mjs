import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  foundationVerificationPlan,
  runVerificationPlan,
} from "./foundation-verification-plan.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const steps = foundationVerificationPlan(root);
    console.log(
      `Foundation verification: ${steps[0].argv.length - 2} Node test files; ${steps.length - 1} explicit React/static steps`,
    );
    const report = runVerificationPlan(steps);
    console.log(
      `Foundation verification completed: ${report.checks.join(", ")}`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
