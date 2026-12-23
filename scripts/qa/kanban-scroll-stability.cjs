// Actual payment board with synthetic data; every API request is intercepted.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = process.env.UI_QA_ORIGIN || "http://127.0.0.1:5191";
const baseline = process.argv.includes("--before");
assert(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const avatar = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2iUAAAAASUVORK5CYII=", "base64");

(async () => {
  const renderer = "apps/desktop/src/renderer";
  const main = await fs.readFile(path.join(renderer, "main.tsx"), "utf8");
  const styles = [...main.matchAll(/^import "\.\/(.+\.css)";$/gm)]
    .map(([, file]) => `import "/src/renderer/${file}";`).join("\n");
  const browser = await chromium.launch({ channel: "msedge", headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "no-preference" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/v1/")) {
        if (request.method() !== "GET") return route.abort();
        if (url.pathname.includes("/profile/avatar/")) return route.fulfill({ contentType: "image/png", body: avatar });
        return route.fulfill({ json: url.pathname.endsWith("/archive/counts")
          ? { completed: 0, cancelled: 0 } : { projects: [], workstreams: [], items: [] } });
      }
      if (url.pathname === "/qa/approval-performance-styles.js") {
        return route.fulfill({ contentType: "text/javascript", body: styles });
      }
      return route.continue();
    });
    await page.goto(origin + "/qa/approval-performance.html?section=payments&total=2000&theme=dark");
    await page.locator("#qa-open").click();
    const board = page.locator(".approval-kanban");
    await board.waitFor();
    await page.waitForFunction(() => document.querySelectorAll("[data-spatial-card]").length === 30);
    await page.evaluate(async () => {
      await document.fonts.ready;
      const module = await import("/src/renderer/ScrollbarEdges.tsx");
      window.__stopScrollEdges = module.observeScrollbarEdges(document.body);
      const animate = Element.prototype.animate;
      window.__cardMoves = [];
      Element.prototype.animate = function (frames, options) {
        if (this.matches("[data-spatial-card]") && Array.isArray(frames)
          && /^translate\(/.test(frames[0]?.transform || "")) {
          window.__cardMoves.push({ id: this.getAttribute("data-spatial-card"), frames });
        }
        return animate.call(this, frames, options);
      };
    });
    const ids = () => board.locator("[data-spatial-card]").evaluateAll(nodes => nodes.map(node => node.dataset.spatialCard));
    const original = await ids();
    const scroll = await board.evaluate(node => {
      node.scrollLeft = 200;
      const lane = node.querySelector('[data-stage-key="qa_review"] .approval-column-stack');
      lane.scrollTop = 80;
      return { left: node.scrollLeft, top: lane.scrollTop };
    });
    assert(scroll.left > 0 && scroll.top > 0, "both axes must actually scroll");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.evaluate(() => { window.__cardMoves = []; });
    // Every title matches. This causes a real React update with unchanged records/layout.
    await page.getByLabel("Поиск заявок", { exact: true }).fill("Заявка");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await ids(), original, "horizontal scrolling/update must not reorder records");
    const moves = await page.evaluate(() => window.__cardMoves);
    if (baseline) assert(moves.length > 0, "baseline must reproduce spurious FLIP animations");
    else assert.equal(moves.length, 0, "scroll offsets must not be treated as layout moves");
    await page.getByLabel("Поиск заявок", { exact: true }).fill("");
    assert.deepEqual(await ids(), original);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ baseline, scroll, unchangedRecords: original.length, spuriousAnimations: moves.length }));
    await page.evaluate(() => window.__stopScrollEdges());
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
