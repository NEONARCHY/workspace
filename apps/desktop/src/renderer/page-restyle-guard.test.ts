import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { splitTopLevel } from "../../css-class-buckets.mts";

const root = "src/renderer";
const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css"));
const rules = files.flatMap((file) => [...readFileSync(`${root}/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{([^{}]*)\}/g)]
  .map(([, selector, body]) => ({ file, selector: selector!.replace(/\s+/g, " ").trim(), body: body! })));

// Chromium keeps one shared list of what may change after any `:has()`. A nameless
// final part ("any child") puts every element on it, and each opened menu or dialog
// then recalculates the whole page.
it("never ends a selector with a nameless element after :has()", () => {
  const nameless = rules.flatMap(({ file, selector }) => splitTopLevel(selector, /,/).parts.map((part) => part.trim())
    .filter((part) => {
      const compounds = splitTopLevel(part, /[\s>+~]/).parts.filter(Boolean);
      const last = compounds.at(-1) ?? "";
      const named = /^(?:[a-z.#[]|:(?:is|where)\()/i.test(last);
      return !named && compounds.some((compound) => compound.includes(":has("));
    }).map((part) => `${file}: ${part}`));
  expect(nameless).toEqual([]);
});

it("does not blur the page behind menus, drawers or sticky headers", () => {
  expect(rules.filter(({ body }) => /backdrop-filter:(?!\s*none)/.test(body)).map(({ file, selector }) => `${file}: ${selector}`)).toEqual([]);
});
