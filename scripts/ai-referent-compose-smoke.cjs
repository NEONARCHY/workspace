// Isolated UI regression check. All API requests are intercepted; no real login or business writes.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

async function main() {
  const localUrl = new URL(process.env.YUKSALISH_SMOKE_URL || "http://127.0.0.1:5187");
  assert(["http:", "https:"].includes(localUrl.protocol));
  assert(["127.0.0.1", "localhost"].includes(localUrl.hostname));
  const origin = localUrl.origin;
  const output = path.resolve("tmp/ai-referent-compose");
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors = [], writes = [];
  let reviewersAvailable = false;
  page.on("pageerror", (error) => errors.push(error.message));
  const check = { id: "check", status: "passed", reviewerKeys: ["umid"], detail: "" };
  let letter = {
    id: "letter-qa", subject: "Письмо партнёру", recipientOrganization: "Организация-получатель",
    recipientAddress: "office@example.test", route: "webmail", note: "", status: "draft",
    workflowKind: "delivery", source: "workspace", createdByUserId: "author",
    createdByName: "Автор письма", reviewerUserId: "reviewer", reviewerName: "Ражабов Умид Мажидович",
    revision: 3, createdAt: "2026-09-29T10:00:00Z", updatedAt: "2026-09-29T10:00:00Z",
    documentCheck: check, availableActions: ["submit", "cancel"], canEdit: true, canDelete: true,
    attachments: [{ id: "document", fileName: "Письмо.docx", byteSize: 1234, documentRole: "primary" }],
    events: [{ id: "event", actorName: "Автор письма", createdAt: "2026-09-29T10:00:00Z", toStatus: "draft", comment: "Черновик создан в Workspace." }],
  };
  await context.route("**/*", async (route) => {
    const request = route.request(), url = new URL(request.url()), endpoint = url.pathname;
    const method = request.method();
    if (!endpoint.startsWith("/api/v1/")) {
      const isDataRequest = ["fetch", "xhr"].includes(request.resourceType());
      if (url.origin === origin && method === "GET" && !isDataRequest) return route.continue();
      if (isDataRequest) errors.push("Unexpected network request: " + method + " " + url.origin + endpoint);
      return route.abort();
    }
    const payload = ["POST", "PATCH"].includes(method) ? request.postDataJSON() : undefined;
    if (method !== "GET") writes.push({ endpoint, method, payload });
    let data;
    if (endpoint.endsWith("/visibility")) data = { incomingMode: "all", canViewJournals: true, canManageVisibility: false, revision: 0 };
    else if (endpoint.endsWith("/authority")) data = { writable: true, mode: "legacy", mailingEnabled: true };
    else if (endpoint.endsWith("/reviewers")) {
      if (!reviewersAvailable) return route.fulfill({ status: 503, json: { detail: "Список временно недоступен" } });
      data = { revision: 1, runtimes: [], reviewers: [
        { key: "umid", userId: "reviewer", fullName: "Ражабов Умид Мажидович", canApprove: true },
      ] };
    }
    else if (endpoint.endsWith("/incoming")) data = { letters: [], totalCount: 0, filteredCount: 0, registeredCount: 0, attentionCount: 0, withAttachmentsCount: 0, journal: { available: false } };
    else if (endpoint.endsWith("/recipients")) data = { entries: [], totalCount: 0 };
    else if (endpoint.endsWith("/recipients/manual") && method === "POST") {
      data = { id: "qa-manual-address", name: payload.name, route: "webmail", addresses: [payload.address], categoryKey: payload.categoryKey };
    }
    else if (endpoint.endsWith("/document-checks")) data = check;
    else if (endpoint.endsWith("/actions") && method === "POST") {
      assert.equal(payload.action, "submit");
      letter = { ...letter, status: "pending_review", canEdit: false, availableActions: [], revision: letter.revision + 1 };
      data = letter;
    } else if (endpoint.endsWith("/letters") && method === "GET") {
      data = { letters: [letter], totalCount: 1, pendingReviewCount: 0, readyCount: 0, sentCount: 0, signedCount: 0 };
    } else if (endpoint.endsWith("/letters") && method === "POST") {
      letter = { ...letter, ...payload, attachments: [], revision: 1 };
      data = letter;
    } else if (endpoint.endsWith("/letters/letter-qa") && method === "PATCH") {
      letter = { ...letter, ...payload, revision: letter.revision + 1 };
      data = letter;
    } else if (endpoint.endsWith("/letters/letter-qa") && method === "GET") data = letter;
    else if (endpoint === "/api/v1/attachments/ai_referent_letter/letter-qa" && method === "PUT") {
      data = { id: "document", fileName: url.searchParams.get("fileName"), byteSize: request.postDataBuffer().length, documentRole: "primary" };
      letter = { ...letter, attachments: [data], revision: letter.revision + 1 };
    }
    else { errors.push("Unexpected API request: " + endpoint); return route.fulfill({ status: 404, json: {} }); }
    return route.fulfill({ json: data });
  });
  const stable = () => page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter((animation) =>
      Number(animation.effect?.getComputedTiming().endTime) < 2000
    ).map((animation) => animation.finished.catch(() => undefined)));
  });
  try {
    await page.goto(origin + "/qa/ai-referent.html");
    await page.getByRole("button", { name: "Новое письмо", exact: true }).click();
    const reviewer = page.getByRole("combobox", { name: "Согласующий", exact: true });
    const retry = page.getByRole("button", { name: "Обновить согласующих" });
    await retry.waitFor();
    assert.equal(await reviewer.isDisabled(), true);
    reviewersAvailable = true;
    await retry.click();
    await retry.waitFor({ state: "hidden" });
    const compose = page.getByRole("dialog", { name: "Новое исходящее письмо" });
    const address = compose.getByRole("textbox", { name: "Ввести email" });
    const recipients = compose.getByRole("list", { name: "Выбранные получатели" });
    await compose.getByRole("button", { name: "Указать организацию" }).click();
    const organization = compose.getByRole("textbox", { name: "Организация", exact: true });
    await organization.fill("Партнёр");
    await address.fill("office@EXAT.UZ");
    await compose.getByRole("button", { name: "Добавить", exact: true }).click();
    await recipients.getByText("E-XAT", { exact: true }).waitFor();
    assert.deepEqual(writes, []);
    await recipients.getByRole("button", { name: "Убрать office@EXAT.UZ" }).click();
    await organization.fill("Партнёр");
    await address.fill("office@example.test");
    await compose.getByRole("button", { name: "Добавить в письмо и справочник", exact: true }).click();
    await compose.getByText("Адрес сохранён в общем справочнике.", { exact: true }).waitFor();
    await recipients.getByText("Webmail", { exact: true }).waitFor();
    assert.equal(await recipients.getByRole("listitem").count(), 1);
    assert.deepEqual(writes, [{
      endpoint: "/api/v1/ai-referent/recipients/manual", method: "POST",
      payload: { name: "Партнёр", address: "office@example.test", categoryKey: "other" },
    }]);
    await reviewer.click();
    await page.getByRole("option", { name: "Умид Ражабов", exact: true }).click();
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      compose.getByText("Выбрать DOCX", { exact: true }).click(),
    ]);
    await chooser.setFiles({ name: "Письмо.docx", mimeType: "application/octet-stream", buffer: Buffer.from("QA intercepted document") });
    await page.getByText("С письмом всё в порядке.", { exact: false }).waitFor();
    for (const [width, height] of [[1440, 960], [1024, 768], [640, 480]]) {
      await page.setViewportSize({ width, height }); await stable();
      const layout = await page.locator(".ai-referent-form-dialog").evaluate((dialog) => {
        const avatar = dialog.querySelector(".workspace-select-person-avatar").getBoundingClientRect();
        const field = dialog.querySelector(".workspace-select-person-wrap").getBoundingClientRect();
        const footer = dialog.querySelector(".ai-referent-form-actions").getBoundingClientRect();
        return { avatarInside: avatar.top >= field.top && avatar.bottom <= field.bottom,
          footerVisible: footer.top >= 0 && footer.bottom <= innerHeight,
          overflow: dialog.scrollWidth - dialog.clientWidth };
      });
      assert(layout.avatarInside && layout.footerVisible && layout.overflow <= 2, JSON.stringify(layout));
      await page.screenshot({ path: path.join(output, "compose-" + width + ".png") });
    }
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.getByRole("button", { name: "Отправить на согласование", exact: true }).click();
    await page.getByText("На согласовании", { exact: true }).waitFor(); await stable();
    const created = writes.filter((entry) => entry.endpoint === "/api/v1/ai-referent/letters" && entry.method === "POST");
    assert.equal(created.length, 1);
    assert.equal(created[0].payload.workflowKind, "delivery");
    assert.equal(created[0].payload.recipientAddress, "office@example.test");
    assert.equal(created[0].payload.recipientOrganization, "Партнёр");
    assert.equal(created[0].payload.reviewerUserId, "reviewer");
    assert.equal(created[0].payload.route, "webmail");
    assert.equal(Object.hasOwn(created[0].payload, "mailingRecipients"), false);
    assert.equal(writes.filter((entry) => entry.endpoint.endsWith("/actions")).length, 1);
    assert.equal(letter.status, "pending_review");
    for (const [width, height] of [[1440, 960], [1024, 768], [640, 480]]) {
      await page.setViewportSize({ width, height }); await stable();
      let expected;
      for (const tab of ["Обзор", "Документы · 1", "История · 1"]) {
        await page.getByRole("tab", { name: tab, exact: true }).click(); await stable();
        const layout = await page.locator(".ai-referent-detail-dialog").evaluate((dialog) => {
          const rect = dialog.getBoundingClientRect();
          const tabList = dialog.querySelector(".ai-referent-detail-tabs");
          const tabs = tabList.getBoundingClientRect();
          const footer = dialog.querySelector(".ai-referent-detail-actions").getBoundingClientRect();
          return { width: rect.width, height: rect.height, top: rect.top,
            tabsHeight: tabs.height, footerHeight: footer.height,
            tabRows: new Set([...tabList.querySelectorAll('[role="tab"]')].map((tab) => tab.getBoundingClientRect().top)).size,
            fits: rect.top >= 0 && rect.bottom <= innerHeight && footer.bottom <= innerHeight };
        });
        assert(layout.fits && layout.tabRows === 1 && layout.tabsHeight <= 64 && layout.footerHeight < 150, JSON.stringify(layout));
        if (expected) assert.deepEqual([layout.width, layout.height, layout.top], expected);
        else expected = [layout.width, layout.height, layout.top];
        await page.screenshot({ path: path.join(output, "detail-" + width + "-" + tab.split(" ")[0] + ".png") });
      }
    }
    letter = { ...letter, status: "draft", canEdit: true, availableActions: ["submit", "cancel"],
      attachments: [...letter.attachments, { id: "appendix", fileName: "Приложение.pdf", byteSize: 500, documentRole: "additional" }] };
    await page.goto(origin + "/qa/ai-referent.html?detail");
    await page.getByRole("button", { name: "Редактировать", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Редактировать письмо", exact: true });
    await edit.getByRole("list", { name: "Выбранные получатели" }).getByText("office@example.test", { exact: true }).waitFor();
    await page.getByRole("list", { name: "Сохранённое письмо", exact: true }).getByText("Письмо.docx", { exact: false }).waitFor();
    await page.getByRole("list", { name: "Сохранённые вложения" }).getByText("Приложение.pdf", { exact: false }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Скачать Письмо.docx" }).isEnabled(), true);
    const uploadsBefore = writes.filter((entry) => entry.endpoint.startsWith("/api/v1/attachments/")).length;
    await edit.getByRole("textbox", { name: "Тема письма (необязательно)" }).fill("Изменённая тема");
    await page.getByRole("button", { name: "Сохранить черновик", exact: true }).click();
    await page.getByRole("button", { name: "Редактировать", exact: true }).waitFor();
    assert.equal(writes.filter((entry) => entry.endpoint.startsWith("/api/v1/attachments/")).length, uploadsBefore);
    assert.equal(writes.filter((entry) => entry.endpoint.endsWith("/actions")).length, 1);
    const updates = writes.filter((entry) => entry.endpoint.endsWith("/letters/letter-qa") && entry.method === "PATCH");
    assert.equal(updates.length, 1);
    assert.equal(updates[0].payload.subject, "Изменённая тема");
    assert.equal(updates[0].payload.recipientAddress, "office@example.test");
    assert.equal(Object.hasOwn(updates[0].payload, "mailingRecipients"), false);
    assert.equal(letter.status, "draft");
    assert.deepEqual(errors, []);
    console.log("PASS: 12 layouts, stable tabs/footer, reviewer retry, one recipient, route inference, opt-in directory write, preflight, one submission, draft edit without reupload.");
  } catch (error) {
    await page.screenshot({ path: path.join(output, "failure.png") }); throw error;
  } finally { await browser.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
