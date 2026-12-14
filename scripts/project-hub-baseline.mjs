// Recreate the original UI for equal-data comparisons without switching a checkout.
import {execFileSync} from "node:child_process";
import {mkdir, writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const baseline = new URL("../apps/desktop/qa/project-overview/baseline/", import.meta.url);
const revision = process.argv[2] ?? "3ba0c345";
if (!/^[a-f0-9]{7,40}$/i.test(revision)) throw new Error("Pass a commit SHA");
await mkdir(baseline, {recursive: true});
for (const name of ["ProjectHubView", "ProjectOverview"]) {
  let source = execFileSync("git", ["show", `${revision}:apps/desktop/src/renderer/${name}.tsx`], {cwd: root, encoding: "utf8"});
  source = source.replaceAll('from "./', 'from "../../../src/renderer/').replaceAll('import "./', 'import "../../../src/renderer/');
  if (name === "ProjectHubView") source = source.replace('from "../../../src/renderer/ProjectOverview"', 'from "./ProjectOverview"');
  await writeFile(new URL(`${name}.tsx`, baseline), source, "utf8");
}
console.log(`Original project UI: ${revision}; QA query: fixture=unslop&phase=before`);
