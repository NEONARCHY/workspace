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
      .toEqual(["body :where(.view .header):not(.ws-weight.ws-weight)", "body .card.card", "body .row[aria-selected=\"true\"]"]);
  });
  it("gives type selectors the weight of the whole list", () => {
    expect(expandTrailingIs(".app :is(button, .row)")).toEqual([".app :where(button):not(.ws-weight)", ".app .row"]);
    expect(expandTrailingIs(".x :is(button, a)")).toEqual([".x :where(button):not(ws-weight)", ".x :where(a):not(ws-weight)"]);
  });
  it("opens nested and weightless lists, keeping nameless alternatives together", () => {
    expect(expandTrailingIs(".x :where(.a, div)")).toEqual([".x :where(.a)", ".x :where(div)"]);
    expect(expandTrailingIs(".x :is(.y :is(div, p), :focus, [class$=\"-card\"])")).toEqual([
      ".x :where(.y :is(div)):not(ws-weight .ws-weight)",
      ".x :where(.y :is(p)):not(ws-weight .ws-weight)",
      ".x :where(:focus, [class$=\"-card\"]):not(ws-weight .ws-weight)",
    ]);
  });
  it("leaves selectors alone when expansion cannot help or is not understood", () => {
    for (const selector of [".a:is(.b, .c)", ".x :is(.b, .c).d", ":is(.a, .b) .c", ".x :is(.a)", ".x :is(:nth-child(2n), .b)", ".x :is(:focus, :hover)"]) {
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
  it("neither wins nor loses against a neighbouring rule after expansion", () => {
    const list = ".shell :is(.view .item, button, .card)";
    const host = document.createElement("div");
    host.className = "shell";
    host.innerHTML = `<div class="view"><p class="item"></p></div><button></button><p class="card"></p>`;
    document.body.append(host);
    const paint = (selector: string, rival: string) => {
      const style = document.createElement("style");
      style.textContent = `${selector} { opacity: .5; } ${rival} { opacity: .9; }`;
      document.head.append(style);
      const seen = [...host.querySelectorAll(".item, button, .card")].map((element) => getComputedStyle(element).opacity);
      style.remove();
      return seen;
    };
    for (const rival of [".shell p", ".shell button.shell, .shell p.shell", "body .shell .item, body .shell button", ".shell .shell *, .shell *"]) {
      expect(paint(expandSelectorList(list), rival)).toEqual(paint(list, rival));
    }
    host.remove();
  });
});
