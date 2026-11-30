// Drives the local QA form with isolated API responses and synthetic addresses.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const reviewer = { key: "umid", userId: "reviewer", fullName: "Ражабов Умид Мажидович", canApprove: true };
const check = { id: "qa-docx-check", status: "passed", reviewerKeys: ["umid"], detail: "" };
const stamp = "2026-11-30T10:00:00Z";
const docx = { name: "Письмо для проверки.docx", mimeType: "application/octet-stream", buffer: Buffer.from("Synthetic DOCX for intercepted preflight") };

async function main() {
  const localUrl = new URL(process.env.YUKSALISH_SMOKE_URL || "http://127.0.0.1:5189");
  assert(["http:", "https:"].includes(localUrl.protocol));
  assert(["127.0.0.1", "localhost"].includes(localUrl.hostname));
  const origin = localUrl.origin;
  const output = path.resolve("tmp/ai-referent-auto-mailing");
  await fs.mkdir(output, { recursive: true });

  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const letters = new Map();
    const writes = [];
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));

    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (!url.pathname.startsWith("/api/v1/")) {
        if (url.origin === origin && method === "GET" && !["fetch", "xhr"].includes(request.resourceType())) {
          return route.continue();
        }
        if (request.resourceType() === "fetch" || request.resourceType() === "xhr") {
          errors.push("Unexpected network request: " + method + " " + url.origin + url.pathname);
        }
        return route.abort();
      }

      const endpoint = url.pathname.replace(/^\/api\/v1\//, "/");
      const reply = (json) => route.fulfill({ json });
      if (method !== "GET") {
        const payload = method === "POST" ? request.postDataJSON() : undefined;
        writes.push({ method, endpoint, payload });
        if (method === "PUT" && endpoint === "/ai-referent/document-checks") return reply(check);
        if (method === "POST" && endpoint === "/ai-referent/letters") {
          const id = "qa-letter-" + (letters.size + 1);
          const mailingRecipients = payload.mailingRecipients?.map((entry, index) => ({
            ...entry,
            id: "qa-recipient-" + index,
            route: entry.address.toLowerCase().endsWith("@exat.uz") ? "exat" : "webmail",
            status: "draft", attempts: 0, detail: "",
          }));
          const saved = {
            ...payload, id, mailingRecipients, revision: 1,
            status: "draft", source: "workspace", createdByUserId: "author",
            createdByName: "Автор письма", reviewerName: reviewer.fullName,
            createdAt: stamp, updatedAt: stamp, availableActions: ["submit", "cancel"],
            canEdit: true, canDelete: true, attachments: [], events: [],
          };
          letters.set(id, saved);
          return reply(saved);
        }
        const saved = letters.get(endpoint.split("/").pop());
        if (method === "PUT" && endpoint.startsWith("/attachments/ai_referent_letter/") && saved) {
          const attachment = {
            id: "qa-attachment", fileName: url.searchParams.get("fileName"),
            byteSize: docx.buffer.length, documentRole: "primary",
          };
          letters.set(saved.id, { ...saved, attachments: [attachment], documentCheck: check, revision: 2 });
          return reply(attachment);
        }
      } else {
        if (endpoint === "/ai-referent/visibility") {
          return reply({ incomingMode: "all", canViewJournals: true, canManageVisibility: false, revision: 0 });
        }
        if (endpoint === "/ai-referent/authority") return reply({ writable: true, mode: "legacy", mailingEnabled: true });
        if (endpoint === "/ai-referent/reviewers") return reply({ revision: 1, reviewers: [reviewer], runtimes: [] });
        if (endpoint === "/ai-referent/recipients") return reply({ entries: [], totalCount: 0, updatedAt: stamp });
        if (endpoint === "/ai-referent/incoming") {
          return reply({
            letters: [], totalCount: 0, filteredCount: 0, registeredCount: 0, attentionCount: 0,
            withAttachmentsCount: 0, journal: { available: false },
          });
        }
        if (endpoint === "/ai-referent/letters") {
          const workflowKind = url.searchParams.get("workflowKind") || "delivery";
          const visible = [...letters.values()].filter((letter) => letter.workflowKind === workflowKind);
          return reply({
            letters: visible, totalCount: visible.length, participation: url.searchParams.get("participation"),
            pendingReviewCount: 0, readyCount: 0, sentCount: 0, signedCount: 0,
          });
        }
        const saved = letters.get(endpoint.split("/").pop());
        if (endpoint.startsWith("/ai-referent/letters/") && saved) return reply(saved);
      }

      errors.push("Unexpected API request: " + method + " " + endpoint);
      return route.fulfill({ status: 404, json: { detail: "Unhandled smoke request" } });
    });

    try {
      await page.goto(origin + "/qa/ai-referent.html");
      await page.getByRole("button", { name: "Новое письмо", exact: true }).click();
      const compose = page.getByRole("dialog", { name: "Новое исходящее письмо" });
      await compose.getByRole("button", { name: "Ввести вручную" }).click();
      const address = compose.getByRole("textbox", { name: "Адрес или получатель" });
      const mailing = compose.getByText("Рассылка · адресатов: 2", { exact: true });
      const first = "team@exat.uz";
      const second = "office@example.test";
      await address.fill(first);
      await mailing.waitFor({ state: "hidden" });
      await address.press("End");
      await address.press("Enter");
      await address.pressSequentially(second);
      await mailing.waitFor();
      assert.equal(await address.inputValue(), first + "\n" + second);
      await address.fill(first);
      await mailing.waitFor({ state: "hidden" });

      await address.fill(first + "; " + first.toUpperCase());
      await mailing.waitFor({ state: "hidden" });
      const save = compose.getByRole("button", { name: "Сохранить черновик" });
      await address.fill(first + "; broken-address");
      await save.click();
      await compose.getByText("Проверьте адрес broken-address.", { exact: true }).waitFor();
      assert.deepEqual(writes, []);

      await address.fill([first.toUpperCase(), second, first].join("\n"));
      await mailing.waitFor();
      const reviewerField = compose.getByRole("combobox", { name: "Согласующий", exact: true });
      await reviewerField.click();
      await page.getByRole("option", { name: "Умид Ражабов", exact: true }).click();
      await compose.getByLabel("Выбрать основной документ DOCX", { exact: true }).setInputFiles(docx);
      await compose.getByText("С письмом всё в порядке.", { exact: false }).waitFor();
      assert.deepEqual(writes.map(({ endpoint }) => endpoint), ["/ai-referent/document-checks"]);

      for (const [width, height] of [[1440, 960], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => document.fonts.ready);
        const dialog = await compose.boundingBox();
        assert(dialog && dialog.x >= -1 && dialog.x + dialog.width <= width + 1, JSON.stringify(dialog));
        await page.screenshot({ path: path.join(output, "compose-" + width + ".png"), animations: "disabled" });
      }

      await save.click();
      const detail = page.locator(".ai-referent-detail-dialog");
      await detail.getByRole("button", { name: "Закрыть", exact: true }).waitFor();
      assert.deepEqual(writes.map(({ method, endpoint }) => method + " " + endpoint), [
        "PUT /ai-referent/document-checks",
        "POST /ai-referent/letters",
        "PUT /attachments/ai_referent_letter/qa-letter-1",
      ]);
      const mailingDraft = writes[1].payload;
      assert.equal(mailingDraft.workflowKind, "delivery");
      assert.equal(mailingDraft.reviewerUserId, reviewer.userId);
      assert.equal(mailingDraft.route, "exat");
      assert.equal(mailingDraft.recipientAddress.toLowerCase(), first);
      assert.deepEqual(mailingDraft.mailingRecipients.map(({ address }) => address.toLowerCase()), [first, second]);
      assert(mailingDraft.mailingRecipients.every(({ address, organization }) => organization === address));

      await detail.getByRole("button", { name: "Закрыть", exact: true }).click();
      await page.getByRole("button", { name: "На подпись", exact: true }).click();
      const sign = page.getByRole("dialog", { name: "Подписать без отправки" });
      await sign.getByRole("textbox", { name: "Тема письма (необязательно)" }).fill(first + "; " + second);
      assert.equal(await sign.getByRole("textbox", { name: "Адрес или получатель" }).count(), 0);
      assert.equal(await sign.getByText(/^Рассылка\s*·/).count(), 0);
      await sign.getByRole("button", { name: "Сохранить черновик" }).click();
      await detail.getByText("Только подпись · без доставки", { exact: true }).waitFor();
      assert.equal(writes.length, 4);
      const { method, endpoint, payload: signDraft } = writes[3];
      assert.equal(method + " " + endpoint, "POST /ai-referent/letters");
      assert.equal(signDraft.workflowKind, "sign_only");
      assert.equal(signDraft.recipientAddress, "");
      assert.equal(Object.hasOwn(signDraft, "mailingRecipients"), false);
      assert.deepEqual(errors, []);
      console.log("PASS: 1→2→1 transition, duplicates, invalid list, explicit mailing draft, sign-only, 1440px and 390px.");
    } catch (error) {
      await page.screenshot({ path: path.join(output, "failure.png"), animations: "disabled" });
      throw error;
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
