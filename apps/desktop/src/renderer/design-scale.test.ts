import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const root = "src/renderer";
const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css"));
// Illustration, chat artwork and the search capsule keep geometry of their own.
const artwork = /recognition|reaction|emoji|auth-waves|desktop-installer|satin-surfaces|sidebar-theme|workspace-search/;
const styles = files.map((file) => ({ file, css: readFileSync(`${root}/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "") }));

const outside = (property: RegExp, allowed: ReadonlySet<number>, skip?: RegExp) => styles
  .filter(({ file }) => !skip?.test(file))
  .flatMap(({ file, css }) => [...css.matchAll(property)].flatMap(([declaration]) =>
    [...declaration.matchAll(/(\d+(?:\.\d+)?)px/g)].filter(([, size]) => !allowed.has(Number(size)))
      .map(([size]) => `${file}: ${declaration.trim()} (${size})`)));

it("uses the shared text sizes", () => {
  expect(outside(/(?<![\w-])font-size:[^;}]+/g, new Set([12, 13, 14, 16, 20, 24, 32]))).toEqual([]);
});

it("uses the shared corner radii", () => {
  // 0–3 px are hairline details; 999 px is a capsule.
  expect(outside(/(?<![\w-])border-radius:[^;}]+/g, new Set([0, 1, 2, 3, 4, 8, 12, 16, 999]), artwork)).toEqual([]);
});

it("does not accumulate near-duplicate colours again", () => {
  const colours = new Set(styles.flatMap(({ css }) => css.match(/#[\da-f]{3,8}\b/gi) ?? []).map((colour) => colour.toLowerCase()));
  expect(colours.size).toBeLessThanOrEqual(300);
});
