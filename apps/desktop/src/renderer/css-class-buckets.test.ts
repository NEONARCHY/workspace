import { describe, expect, it } from "vitest";
import { expandSelectorList, expandTrailingIs } from "../../css-class-buckets.mts";

describe("CSS class buckets", () => {
  it("expands equally specific alternatives of the final compound", () => {
    expect(expandTrailingIs(".view :is(.card, .panel):not(:disabled):hover"))
      .toEqual([".view .card:not(:disabled):hover", ".view .panel:not(:disabled):hover"]);
    expect(expandTrailingIs("html body :is(.a, .b)::before")).toEqual(["html body .a::before", "html body .b::before"]);
  });
  it("repeats a class so a lighter alternative keeps the weight :is() gave it", () => {
    expect(expandTrailingIs("body :is(.view .header, .card, .row[aria-selected=\"true\"])"))
      .toEqual(["body .card.card", "body .row[aria-selected=\"true\"]", "body :is(.view .header)"]);
  });
  it("keeps type selectors together with the argument that defines their weight", () => {
    expect(expandTrailingIs(".app :is(button, .row)")).toEqual([".app .row", ".app :is(button, .row)"]);
  });
  it("leaves selectors alone when expansion cannot help or is not understood", () => {
    for (const selector of [".a:is(.b, .c)", ".x :is(.b, .c).d", ":is(.a, .b) .c", ".x :where(.a, .b)", ".x :is(.a)", ".x :is(:nth-child(2n), .b)", ".x :is(button, a)"]) {
      expect(expandTrailingIs(selector)).toEqual([selector]);
    }
  });
  it("matches the same elements with the same winner in a real cascade", () => {
    const source = ".shell :is(.view .header, .card, button, [data-kind=\"a, b\"].row)";
    const host = document.createElement("div");
    host.className = "shell";
    host.innerHTML = `<div class="view"><p class="header"></p></div><p class="header"></p><p class="card"></p><button></button><p class="row" data-kind="a, b"></p><p class="row"></p>`;
    document.body.append(host);
    expect([...document.querySelectorAll(expandSelectorList(source))]).toEqual([...document.querySelectorAll(source)]);
    host.remove();
  });
});
