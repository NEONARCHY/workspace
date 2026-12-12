// Synthetic local QA only. No requests are allowed to reach a Workspace API.
const { chromium } = require("playwright-core");
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");

async function main() {
  const output = path.resolve("tmp/grant-overview-smoke");
  await fs.mkdir(output, {recursive: true});
  const browser = await chromium.launch({channel: "msedge", headless: true});
  const page = await browser.newPage();
  const errors = [];
  const report = [];
  page.on("pageerror", error => errors.push(error.message));
  const titles = ["Развитие местных инициатив", "Климатическая устойчивость сообществ", "Молодёжное участие в регионах", "Открытый диалог", "Новая международная инициатива"];
  const rows = ["planned", "submitted", "ongoing", "rejected", null].map((stage, i) => ({
    id: `grant-${i}`, title: titles[i], description: "Синтетические данные для проверки интерфейса.",
    authorUserId: "actor-0", initiatorUserId: "actor-0", assigneeId: `actor-${i % 2}`,
    coAssigneeIds: ["actor-2"], leaderUserId: "actor-3", chairUserId: "actor-4",
    workflowVersion: 2, launchApprovedAt: null, launchApprovedByUserId: null,
    dueAt: "2027-12-01T10:00:00Z", status: "completed", revision: 1, checklist: [], resultText: "Материалы приняты.",
    chatId: "synthetic-chat", createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z",
    allowedActions: ["update_registry"], attachments: [], events: [],
    registry: stage ? {stage, donor: "Международный фонд развития", country: "Узбекистан", budgetAmount: `${(i + 1) * 25000}.50`,
      budgetCurrency: i === 1 ? "EUR" : "USD", submissionDueAt: "2026-12-22T10:00:00Z"} : null,
  }));
  let writes = 0;
  await page.route("**/api/v1/**", async route => {
    const url = new URL(route.request().url());
    let data;
    if (url.pathname.endsWith("/grants/settings")) data = {leaderUserId: "actor-3", chairUserId: "actor-4", revision: 1};
    else if (url.pathname.endsWith("/grants")) data = rows;
    else {
      const match = url.pathname.match(/\/grants\/(grant-\d)(\/registry)?$/);
      const row = rows.find(item => item.id === match?.[1]);
      if (!row) return route.fulfill({status: 404, json: {detail: "Synthetic route unavailable"}});
      if (match[2]) {
        const {expectedRevision, reason, ...registry} = route.request().postDataJSON();
        assert.equal(expectedRevision, row.revision);
        assert(reason.length >= 3);
        row.registry = registry; row.revision += 1; writes += 1;
      }
      data = row;
    }
    return route.fulfill({status: 200, json: data});
  });
  try {
    for (const theme of ["light", "dark"]) {
      for (const [width, height] of [[1440, 1000], [1024, 768], [640, 480], [512, 384]]) {
        await page.setViewportSize({width, height});
        await page.goto(`http://127.0.0.1:5179/qa/grants/?theme=${theme}`, {waitUntil: "networkidle"});
        await page.getByRole("button", {name: "Обзор грантовых заявок", exact: true}).click();
        await page.getByRole("heading", {name: "Карта международных проектов"}).waitFor();
        await page.addScriptTag({path: require.resolve("axe-core/axe.min.js")});
        const audit = await page.evaluate(async () => axe.run(document.querySelector("main"), {runOnly: {type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]}}));
        assert.deepEqual(audit.violations.map(issue => ({id: issue.id, nodes: issue.nodes.map(node => node.target)})), []);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "No page overflow");
        assert(await page.locator(".grant-overview-metric").evaluateAll(elements => elements.every(element => {
          const css = getComputedStyle(element);
          return css.borderTopWidth === "0px" && !css.boxShadow.includes("inset");
        })), "No decorative card borders");
        await page.screenshot({path: path.join(output, `overview-${theme}-${width}.png`)});
        const submitted = page.getByRole("button", {name: /^Поданы/});
        assert.equal(await submitted.locator("strong").textContent(), "2");
        assert((await submitted.textContent()).includes("Отправку нужно подтвердить: 1"));
        await page.getByRole("button", {name: "Проверить отправку · 1"}).click();
        const confirmations = page.getByRole("region", {name: "Реестр грантовых заявок"});
        assert.equal(await confirmations.getByRole("article").count(), 1);
        await page.waitForFunction(() => document.activeElement === document.querySelector('.grant-overview-register h3'));
        await confirmations.screenshot({path: path.join(output, `confirmation-${theme}-${width}.png`)});
        await confirmations.getByRole("button", {name: `Открыть заявку: ${titles[4]}`}).click();
        const legacy = page.getByRole("dialog", {name: titles[4]});
        await legacy.waitFor();
        assert((await legacy.locator(".grant-registry-facts").textContent()).includes("Этап не уточнён"), "Overview must not overwrite the factual donor stage");
        await page.keyboard.press("Escape"); await legacy.waitFor({state: "hidden"});
        // Keyboard selection must drill down just like pointer selection.
        const planned = page.getByRole("button", {name: /^Планируются/});
        await planned.focus(); await page.keyboard.press("Enter");
        const register = page.getByRole("region", {name: "Реестр грантовых заявок"});
        assert.equal(await register.getByRole("article").count(), 1);
        await register.scrollIntoViewIfNeeded();
        await page.screenshot({path: path.join(output, `register-${theme}-${width}.png`)});
        await register.getByRole("button", {name: `Открыть заявку: ${titles[0]}`}).click();
        const dialog = page.getByRole("dialog", {name: titles[0]});
        await dialog.waitFor();
        await dialog.getByRole("button", {name: "Изменить данные реестра"}).click();
        await dialog.getByRole("textbox", {name: "Донор", exact: true}).fill("Синтетический фонд");
        await dialog.getByRole("textbox", {name: "Основание изменения реестра"}).fill("Уточнение реквизитов донора");
        const save = dialog.getByRole("button", {name: "Сохранить данные реестра"});
        await save.scrollIntoViewIfNeeded();
        assert(await save.isVisible(), "Save reachable in compact window");
        await save.evaluate(async element => { await Promise.all(element.getAnimations({subtree: true}).map(animation => animation.finished.catch(() => undefined))); });
        const formAudit = await page.evaluate(async () => axe.run(document.querySelector('[role="dialog"]'), {runOnly: {type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]}}));
        assert.deepEqual(formAudit.violations.map(issue => ({id: issue.id, nodes: issue.nodes.map(node => ({target: node.target, reason: node.failureSummary}))})), []);
        await save.click();
        await dialog.getByRole("button", {name: "Изменить данные реестра"}).waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({state: "hidden"});
        await register.getByText("Синтетический фонд · Узбекистан", {exact: true}).waitFor();
        report.push(`${theme} ${width}x${height}: axe AA, keyboard, provisional submission, factual stage preserved, focused drilldown, save, live update, overflow, borderless metrics`);
      }
    }
    assert.equal(writes, 8);
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(output, "report.json"), JSON.stringify({report, errors, writes}, null, 2));
    console.log(JSON.stringify({report, writes, output}));
  } catch (error) {
    await page.screenshot({path: path.join(output, "failure.png")});
    console.error(errors);
    throw error;
  } finally {await browser.close();}
}
main().catch(error => {console.error(error); process.exitCode = 1;});
