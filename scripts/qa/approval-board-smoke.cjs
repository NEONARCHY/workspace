// Run the desktop Vite server on port 5202, then node scripts/qa/approval-board-smoke.cjs.
// Optional QA_BASELINE=af612d64 to capture before/after and QA_SAMPLE=payments-81 to limit the run.
// PLAYWRIGHT_MODULE can point to an existing Playwright installation. All data and API replies are synthetic.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const repo = path.resolve(__dirname, "../..");
const renderer = "apps/desktop/src/renderer";
const output = path.join(repo, "tmp/approval-performance/board-smoke");
const origin = new URL(process.env.UI_QA_ORIGIN || "http://127.0.0.1:5202");
assert(["127.0.0.1", "localhost"].includes(origin.hostname), "Use a local Vite server");
const baselineRef = process.env.QA_BASELINE;
const samples = [["payments", 81], ["payments", 2000], ["trips", 2000]]
  .filter(([section, total]) => !process.env.QA_SAMPLE || process.env.QA_SAMPLE === `${section}-${total}`);
assert(samples.length, "QA_SAMPLE must name a defined sample");
const baselineModules = ["ApprovalsView", "TripApprovalsView", "SpatialBoard"];
const avatar = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2iUAAAAASUVORK5CYII=", "base64");
const stylesPath = "/qa/approval-performance-styles.js";

async function prepareBaseline(directory) {
  for (const module of baselineModules) {
    const file = `${module}.tsx`;
    const source = execFileSync("git", ["show", `${baselineRef}:${renderer}/${file}`], { cwd: repo, encoding: "utf8" });
    await fs.writeFile(path.join(directory, file), source.replace(/(["'])\.\/([^"']+)\1/g, (matched, quote, relative) =>
      baselineModules.includes(relative) ? matched : `${quote}../../src/renderer/${relative}${quote}`));
  }
}

async function withFixture(browser, query, styles, run) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  const errors = [];
  let avatarGets = 0;
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname.startsWith("/api/v1/")) {
        if (request.method() !== "GET") return route.abort();
        if (url.pathname.includes("/profile/avatar/")) {
          avatarGets++;
          return route.fulfill({ contentType: "image/png", body: avatar });
        }
        if (/\/(?:approval-requests|trip-requests)\/archive\/counts$/.test(url.pathname)) {
          return route.fulfill({ json: { completed: 0, cancelled: 0 } });
        }
        return route.fulfill({ json: { projects: [], workstreams: [], items: [] } });
      }
      if (url.origin !== origin.origin) return route.abort();
      if (url.pathname === stylesPath) return route.fulfill({ contentType: "text/javascript", body: styles });
      return route.continue();
    });
    const url = new URL("/qa/approval-performance.html", origin);
    url.search = new URLSearchParams({ theme: "dark", ...query });
    await page.goto(url.href);
    const result = await run(page, () => avatarGets);
    assert.deepEqual(errors, [], "renderer errors");
    return result;
  } finally {
    await page.close();
  }
}

const settle = page => page.evaluate(async () => {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function captureBoard(browser, styles, section, total, baseline) {
  const payments = section === "payments";
  const phase = baseline ? "before" : "after";
  const label = `${phase}-${section}-${total}`;
  return withFixture(browser, { section, total, ...(baseline && { baseline: path.basename(baseline) }) }, styles, async (page, avatarGets) => {
    const launch = page.locator("#qa-open");
    await launch.waitFor();
    await settle(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(metric => [metric.name, metric.value]));
    const started = await metrics();
    await launch.click();
    const board = page.locator(".approval-kanban");
    const lanes = board.locator("[data-spatial-lane]");
    const active = board.locator(`[data-spatial-lane="${payments ? "qa_review" : "manager_approval"}"]`);
    await active.locator(".approval-board-card").first().waitFor({ state: "attached" });
    await settle(page);
    const initialByLane = await lanes.evaluateAll(nodes => Object.fromEntries(nodes.map(node =>
      [node.dataset.spatialLane, node.querySelectorAll(".approval-board-card").length])));
    const selectedTotal = payments ? total : total - 81;
    if (payments) {
      const start = board.locator('[data-spatial-lane="start"]');
      assert.equal(initialByLane.qa_review, baseline ? 81 : 15);
      assert.equal(initialByLane.start, baseline ? total - 81 : Math.min(total - 81, 15));
      assert.match(await active.getAttribute("aria-label"), /: 81 заявок$/);
      assert.match(await start.getAttribute("aria-label"), new RegExp(`: ${total - 81} заявок$`));
      const checkMoney = async (lane, expected) => {
        const values = await lane.locator("[data-total-currency]").evaluateAll(nodes => Object.fromEntries(nodes.map(node =>
          [node.dataset.totalCurrency, Number(node.dataset.totalValue.replace(/[^0-9]/g, ""))])));
        assert.deepEqual(values, expected);
      };
      await checkMoney(active, { UZS: 41000, USD: 40000 });
      if (total > 81) await checkMoney(start, { UZS: 959000, USD: 960000 });
    } else {
      assert.equal(initialByLane.manager_approval, baseline ? selectedTotal : 15);
      assert.match(await active.getAttribute("aria-label"), new RegExp(`: ${selectedTotal} поездок$`));
    }
    const boardDomNodes = await page.locator("*").count();
    const ended = await metrics();
    const boardAvatarGets = avatarGets();
    await page.screenshot({ path: path.join(output, `${label}.png`), animations: "disabled" });
    await active.screenshot({ path: path.join(output, `${label}-${payments ? "review" : "running"}.png`), animations: "disabled" });

    if (!baseline) {
      await active.getByRole("button", { name: "Показать ещё 15", exact: true }).dispatchEvent("click");
      await active.locator(".approval-board-card").nth(29).waitFor({ state: "attached" });
      await page.waitForFunction(() => document.activeElement?.matches(".approval-card-open"));
    }
    await page.getByRole("button", { name: "Список", exact: true }).click();
    const rowSelector = payments ? ".approval-record-list .process-record-row" : ".trip-list .trip-list-item";
    const rows = page.locator(rowSelector);
    await rows.first().waitFor();
    const listRows = await rows.count();
    assert.equal(listRows, baseline ? selectedTotal : 15);
    if (!baseline) {
      const lateTitle = `${payments ? "Заявка на оплату" : "Командировка"} ${total}`;
      await page.getByRole("textbox", { name: payments ? "Поиск заявок" : "Поиск поездок" }).fill(lateTitle);
      await page.waitForFunction(selector => document.querySelectorAll(selector).length === 1, rowSelector);
      await rows.first().click();
      await page.getByRole("dialog").getByText(lateTitle, { exact: true }).first().waitFor();
    }
    return { phase, section, total, initialByLane, listRows, boardDomNodes, boardAvatarGets,
      scriptMs: Math.round((ended.ScriptDuration - started.ScriptDuration) * 1000),
      layoutMs: Math.round((ended.LayoutDuration - started.LayoutDuration) * 1000) };
  });
}

async function checkKeyboardHandoff(browser, styles) {
  return withFixture(browser, { handoff: "" }, styles, async page => {
    const handle = page.getByRole("button", { name: "Перенести: Перенос за пределами окна" });
    await handle.focus();
    await page.keyboard.press("Space");
    await page.locator(".spatial-drag-preview").waitFor();
    await settle(page);
    await page.keyboard.press("ArrowRight");
    const destination = page.locator('[data-spatial-lane="next"]');
    await page.locator('[data-spatial-lane="next"].is-target').waitFor();
    await page.keyboard.press("Space");
    const moved = destination.locator('[data-spatial-card="qa-moved"] button');
    await moved.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent === "Открыть запись");
    const cardCount = () => destination.locator("[data-spatial-card]").count();
    assert.equal(await cardCount(), 16);
    await settle(page);
    await page.waitForTimeout(300);
    assert.equal(await cardCount(), 16, "the individually retained card must not trigger loading intervening batches");
    await page.locator("#qa-leave").focus();
    await moved.waitFor({ state: "detached" });
    // Blur can put the ordinary sentinel back in range. One natural batch is allowed.
    assert(await cardCount() <= 30);
    return { recordsInTarget: 1500, mountedWhileFocused: 16, releasedAfterBlur: true };
  });
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const main = await fs.readFile(path.join(repo, renderer, "main.tsx"), "utf8");
  const styles = Array.from(main.matchAll(/^import "\.\/(.+\.css)";$/gm), ([, file]) => `import "/src/renderer/${file}";`).join("\n");
  assert(styles.includes("workspace-2-payments.css"));
  const baseline = baselineRef ? await fs.mkdtemp(path.join(repo, "apps/desktop/qa/approval-baseline-")) : undefined;
  try {
    if (baseline) await prepareBaseline(baseline);
    const browser = await chromium.launch({ channel: "msedge", headless: true });
    try {
      const results = [];
      for (const version of baseline ? [baseline, undefined] : [undefined]) {
        for (const [section, total] of samples) {
          const result = await captureBoard(browser, styles, section, total, version);
          results.push(result);
          console.log(JSON.stringify(result));
        }
      }
      const keyboard = await checkKeyboardHandoff(browser, styles);
      console.log(JSON.stringify({ keyboard }));
      await fs.writeFile(path.join(output, process.env.QA_SAMPLE ? `report-${process.env.QA_SAMPLE}.json` : "report.json"),
        JSON.stringify({ results, keyboard }, null, 2));
    } finally {
      await browser.close();
    }
  } finally {
    if (baseline) {
      for (const file of await fs.readdir(baseline)) await fs.unlink(path.join(baseline, file));
      await fs.rmdir(baseline);
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
