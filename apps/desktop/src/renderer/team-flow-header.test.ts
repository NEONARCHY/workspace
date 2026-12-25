import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
it("keeps the flow header flat, with a readable dark total", () => {
  const css = readFileSync("src/renderer/team-dashboard.css", "utf8");
  expect(css).not.toContain("--team-flow-header-accent");
  expect(css).toContain("background: #20363b");
  expect(css).toContain("border-color: #456970");
  expect(css).toContain("@media (forced-colors: none)");
});
