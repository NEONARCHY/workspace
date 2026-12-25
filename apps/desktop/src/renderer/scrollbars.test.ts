import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("shared scrollbars", () => {
  it("lets trip detail and approval-stage strips inherit the shared scrollbar treatment", () => {
    const css = readFileSync("src/renderer/workspace-2-projects-trips.css", "utf8");
    for (const selector of [".trip-dialog:not(.record-composer-dialog) .trip-detail", ".trip-dialog:not(.record-composer-dialog) .trip-detail-stages", ".context-record-workspace > :is(.project-detail, .trip-detail)"]) {
      const rule = css.split(`${selector} {`)[1]?.split("}")[0];
      expect(rule).toBeDefined();
      expect(rule).not.toMatch(/scrollbar-(width|color)/);
    }
    expect(css).not.toContain(":is(.project-detail, .trip-detail)::-webkit-scrollbar");
  });
  it("uses one flat theme-aware thumb colour", () => {
    const css = readFileSync("src/renderer/scrollbars.css", "utf8");
    expect(css).toContain("html { --ws-scrollbar-thumb-rgb: 141 164 170; }");
    expect(css).toContain('html[data-color-theme="dark"] { --ws-scrollbar-thumb-rgb: 100 128 150; }');
    expect(css).not.toContain("--ws-theme-wash-teal");
    expect(css).not.toContain("rgb(141 164 170 /");
    expect(css).toContain("background: rgb(var(--ws-scrollbar-thumb-rgb));");
    expect(css).toContain("background: CanvasText");
  });
  it("does not paint an opaque dark backing under the thumb", () => {
    const css = readFileSync("src/renderer/dark-theme.css", "utf8");
    expect(css).not.toContain("::-webkit-scrollbar-thumb");
  });
  it("never drives thumb paint from script: inherited scroll variables restyle the whole subtree", () => {
    const css = readFileSync("src/renderer/scrollbars.css", "utf8");
    expect(css).not.toMatch(/--ws-scroll-(start|end|left|right)/);
    expect(css).not.toContain("gradient(");
    expect(readFileSync("src/renderer/main.tsx", "utf8")).not.toContain("ScrollbarEdges");
  });
});
