// Isolated TasksView using Chromium/Edge and the real renderer CSS.
// Server: pnpm --filter @yuksalish/desktop exec vite --host 127.0.0.1 --port 5197 --strictPort
// Runner: node scripts/task-performance-smoke.cjs
// Set QA_BASELINE=73d5eef1 to compare the Git baseline and PLAYWRIGHT_MODULE for an external install.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const root = path.resolve(__dirname, "..");
const renderer = "apps/desktop/src/renderer";
const output = path.join(root, "tmp/task-performance");
const origin = new URL(process.env.QA_URL || "http://127.0.0.1:5197");
assert(["127.0.0.1", "localhost"].includes(origin.hostname), "Use a loopback Vite server");
const baseline = process.env.QA_BASELINE;
const fixtures = [
  ["dark", 750, 1440, true], ["light", 750, 1440, true],
  ["dark", 750, 390, true], ["dark", 5000, 1440, false],
];
const baselineModules = ["TasksView.tsx", "TaskRecords.tsx", "TaskParticipantAvatar.tsx",
  "TaskPersonAvatar.tsx", "ProfileAvatar.tsx", "useTaskDeadlineClock.ts"];
const localModules = new Set(baselineModules.map(name => name.replace(/\.tsx?$/, "")));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2iUAAAAASUVORK5CYII=", "base64");

async function writeFixture(directory) {
  const main = await fs.readFile(path.join(root, renderer, "main.tsx"), "utf8");
  const styles = Array.from(main.matchAll(/^import "\.\/(.+\.css)";$/gm), ([, css]) => `import "../../src/renderer/${css}";`);
  await fs.writeFile(path.join(directory, "styles.ts"), styles.join("\n"));
  if (!baseline) return;
  for (const file of baselineModules) {
    const source = execFileSync("git", ["show", `${baseline}:${renderer}/${file}`], { cwd: root, encoding: "utf8" });
    const rewritten = source.replace(/(["'])\.\/([^"']+)\1/g, (matched, quote, name) =>
      localModules.has(name) ? matched : `${quote}../../src/renderer/${name}${quote}`);
    await fs.writeFile(path.join(directory, file), rewritten);
  }
}

async function probe(browser, directory, phase, [theme, size, width, photos]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const isBaseline = phase === "before";
  const sample = `${theme}-${width}${photos ? "" : "-initials"}`;
  const requestCounts = {}, pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await page.addInitScript(() => {
      window.taskPerformanceSprings = 0;
      window.taskPerformanceSearchLabels = 0;
      const lower = String.prototype.toLocaleLowerCase;
      String.prototype.toLocaleLowerCase = function (...args) {
        if (String(this).startsWith("Проверка материалов · задача ")) window.taskPerformanceSearchLabels++;
        return lower.apply(this, args);
      };
    });
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname.startsWith("/api/v1/")) {
        requestCounts[url.pathname] = (requestCounts[url.pathname] ?? 0) + 1;
        if (request.method() !== "GET") return route.abort();
        return url.pathname.includes("/profile/avatar/")
          ? route.fulfill({ contentType: "image/png", body: png })
          : route.fulfill({ json: [] });
      }
      if (url.origin !== origin.origin) return route.abort();
      if (!url.pathname.endsWith("/TaskParticipantAvatar.tsx")) return route.continue();
      const source = await route.fetch();
      const countCall = "((hook, ...args) => { window.taskPerformanceSprings++; return hook(...args); })(useSpring, ";
      const body = (await source.text()).replaceAll(/\buseSpring\(/g, countCall);
      return route.fulfill({ response: source, body });
    });

    const href = new URL("/qa/task-performance.html", origin);
    href.search = new URLSearchParams({ fixture: path.basename(directory), theme, size: String(size) });
    if (isBaseline) href.searchParams.set("baseline", "");
    if (!photos) href.searchParams.set("initials", "");
    await page.goto(href.href);
    const rows = page.locator(".task-row");
    await rows.first().waitFor();
    if (photos) await page.waitForFunction(expected => document.querySelectorAll(".task-row img").length === expected, width > 700 ? 150 : 50);
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.screenshot({ path: path.join(output, `smoke-${phase}-${sample}.png`), animations: "disabled" });
    const initial = await page.evaluate(() => ({
      springCalls: window.taskPerformanceSprings, rows: document.querySelectorAll(".task-row").length,
      images: document.querySelectorAll(".task-row img").length,
      firstRow: document.querySelector(".task-row").getBoundingClientRect().toJSON(),
    }));
    const initialRequests = { ...requestCounts };
    const avatars = Object.values(Object.fromEntries(Object.entries(initialRequests).filter(([url]) => url.includes("/profile/avatar/"))));
    if (!isBaseline) {
      assert.deepEqual(avatars, photos ? [1, 1, 1, 1, 1] : []);
      assert.equal(initial.springCalls, 0);
      assert.equal(initialRequests["/api/v1/tasks/project-options"], undefined);
    }

    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(metric => [metric.name, metric.value]));
    const measure = async action => {
      const before = await metrics();
      await page.evaluate(() => {
        window.taskPerformanceSprings = window.taskPerformanceSearchLabels = 0;
        window.taskPerformanceRenders = [];
      });
      await action();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const after = await metrics();
      const react = await page.evaluate(() => ({
        springCalls: window.taskPerformanceSprings, normalizedLabels: window.taskPerformanceSearchLabels,
        renderMs: Math.round(window.taskPerformanceRenders.reduce((total, duration) => total + duration, 0)),
      }));
      return { ...react, scriptMs: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000),
        layoutMs: Math.round((after.LayoutDuration - before.LayoutDuration) * 1000) };
    };
    const search = page.getByRole("textbox", { name: "Поиск задач" });
    const typing = await measure(async () => {
      await search.pressSequentially("материал");
      assert.equal(await rows.count(), initial.rows);
    });
    if (!isBaseline) {
      assert.equal(typing.springCalls, 0);
      assert.equal(typing.normalizedLabels, size);
    }
    let hover, sort;
    if (width > 700) {
      const popover = page.locator(".task-participant-popover");
      hover = await measure(async () => {
        await rows.first().locator(".task-participant-anchor").first().hover();
        await popover.waitFor();
      });
      assert(hover.springCalls >= 2, "Opening the participant popover still runs its springs");
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "hidden" });
      await search.fill("");
      sort = await measure(async () => {
        await page.getByRole("button", { name: "Крайний срок", exact: true }).click();
        assert.equal(await page.getByRole("columnheader", { name: "Крайний срок" }).getAttribute("aria-sort"), "ascending");
      });
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await search.fill("");
    const projectOptions = "/api/v1/tasks/project-options";
    const projectsBeforeDetail = requestCounts[projectOptions];
    const open = rows.first().locator(".record-open");
    const title = (await open.getAttribute("aria-label")).replace("Открыть задачу: ", "");
    await open.click();
    const detail = page.locator(".task-record-dialog");
    await detail.waitFor();
    assert.equal(await detail.getAttribute("aria-label"), title);
    assert.equal(requestCounts[projectOptions], projectsBeforeDetail);
    if (photos) await page.screenshot({ path: path.join(output, `smoke-${phase}-detail-${sample}.png`), animations: "disabled" });
    await page.getByRole("button", { name: "Закрыть задачу" }).click();
    await page.getByRole("button", { name: "Новая задача" }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Проект новой задачи"]:not([disabled])'));
    assert.equal(requestCounts[projectOptions], 1);
    assert.deepEqual(pageErrors, []);
    return { phase, theme, size, width, photos, initial, initialRequests, typing, hover, sort };
  } finally {
    await page.close();
  }
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const directory = await fs.mkdtemp(path.join(root, "apps/desktop/qa", "task-performance-run-"));
  try {
    await writeFixture(directory);
    const browser = await chromium.launch({ channel: "msedge", headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
    try {
      const results = [];
      for (const phase of baseline ? ["before", "after"] : ["after"]) {
        for (const fixture of fixtures) {
          const result = await probe(browser, directory, phase, fixture);
          results.push(result);
          console.log(JSON.stringify(result));
        }
      }
      await fs.writeFile(path.join(output, "smoke-report.json"), JSON.stringify(results, null, 2));
    } finally {
      await browser.close();
    }
  } finally {
    for (const file of await fs.readdir(directory)) await fs.unlink(path.join(directory, file));
    await fs.rmdir(directory);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
