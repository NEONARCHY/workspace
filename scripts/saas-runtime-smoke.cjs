// Production bundles against a synthetic HTTPS origin. Every network request is intercepted.
// No API server, real account, browser profile, database or installed Electron is used.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");
const origin = "https://acme.example.test";
const output = path.join(root, "tmp/saas-foundation");
const builds = {
  legacy: path.join(root, "apps/desktop/dist-web"),
  saas: path.join(root, "apps/desktop/tmp/saas-build"),
};
const widths = [1440, 1024, 390, 320];
const themes = ["light", "dark"];
const onlyCase = process.env.SAAS_QA_CASE || "";
const privateKeys = ["assistant", "ai_referent", "ai_hisobot", "ai_monthly_reports", "survey_analytics", "telegram_access", "members"];
const publicKeys = ["home", "messenger", "tasks", "employees", "calendar", "feed", "payment_requests", "projects", "project_hub"];
const adminId = "20000000-0000-4000-8000-000000000001";
const person = { id: adminId, username: "qa.admin", name: "Администратор Acme", initials: "AA", role: "admin", color: "#0091a8", jobTitle: "Kompaniya administratori", adminModeEnabled: true };
const permissions = { view: true, create: true, edit: true, approve: true, admin: true };
const fileBytes = Buffer.from("ACME SYNTHETIC EXISTING FILE\n");
const file = { id: "qa-existing-file", ownerType: "message", ownerId: "qa-existing-message", fileName: "acme-existing.bin", contentType: "application/octet-stream", byteSize: fileBytes.length, sha256: crypto.createHash("sha256").update(fileBytes).digest("hex"), uploadedByUserId: adminId, documentRole: "general", mediaKind: "file", createdAt: "2026-12-14T09:00:00Z" };
const initialMessage = { id: "qa-existing-message", chatId: "qa-chat", authorId: adminId, body: "Существующий файл компании", time: "12:00", createdAt: "2026-12-14T09:00:00Z", own: true, canEdit: true, canDelete: true, canPin: true, reactions: [] };
const logo = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="100" viewBox="0 0 320 100"><rect width="320" height="100" rx="14" fill="#293a55"/><path d="M25 74 49 22 73 74H60l-4-10H40l-4 10zm20-22h7l-3-9z" fill="#39d6da"/><text x="88" y="68" font-family="Arial,sans-serif" font-size="48" font-weight="700" fill="white">ACME</text></svg>';
const mime = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".mp3": "audio/mpeg" };
const summary = { origin, syntheticOnly: true, builds, checks: [], screenshots: [], cases: [], errors: [] };
const releaseReadIds = [];
let currentPage;
let currentState;

async function waitUntil(check, message, timeout = 10_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 30)); }
  assert.fail(message);
}
function check(name, value) { assert(value, name); summary.checks.push(name); }
async function stable(page) { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); }
async function capture(page, name) {
  await stable(page);
  const nameWithExtension = `${name}.png`;
  await page.screenshot({ path: path.join(output, nameWithExtension), animations: "disabled" });
  summary.screenshots.push(nameWithExtension);
}
async function layout(page, name) {
  const result = await page.evaluate(() => ({
    overflow: Math.max(document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
    mainHeight: document.querySelector(".app-shell") ? document.getElementById("workspace-content")?.getBoundingClientRect().height : null,
    outside: [...document.querySelectorAll(".app-shell,.auth-card,.account-panel,.organization-branding-settings")]
      .filter(node => node.getClientRects().length && getComputedStyle(node).visibility !== "hidden")
      .filter(node => { const rect = node.getBoundingClientRect(); return rect.left < -1 || rect.right > innerWidth + 1; }).map(node => node.className),
  }));
  assert(result.overflow <= 1, `${name}: document overflow ${result.overflow}px`);
  assert.deepEqual(result.outside, [], `${name}: visible containers stay inside viewport`);
  if (result.mainHeight !== null) assert(result.mainHeight >= 100, `${name}: workspace content has usable height (${result.mainHeight}px)`);
  summary.checks.push(`${name}: overflow <=1px`);
}
async function navigate(page, label) {
  const destination = page.locator(".app-rail").getByRole("button", { name: label, exact: true });
  if (!await destination.isVisible()) await page.getByRole("button", { name: "Открыть меню", exact: true }).click();
  await destination.click();
}
async function openAppearance(page) {
  await navigate(page, "Настройки");
  const dialog = page.getByRole("dialog", { name: "Настройки профиля", exact: true });
  await dialog.waitFor();
  const appearance = dialog.getByRole("button", { name: "Оформление", exact: true });
  if (await appearance.isVisible()) await appearance.click();
  else {
    await dialog.getByRole("combobox", { name: "Раздел настроек" }).click();
    await page.getByRole("option", { name: "Оформление", exact: true }).click();
  }
  await dialog.getByRole("heading", { name: "Оформление компании", exact: true }).waitFor();
  return dialog;
}
async function closeSettings(page) {
  await page.getByRole("dialog", { name: "Настройки профиля", exact: true }).getByRole("button", { name: "Закрыть", exact: true }).click();
}
async function login(page) {
  await page.getByRole("button", { name: "Войти", exact: true }).waitFor();
  await page.getByRole("textbox", { name: /^Логин/ }).fill("qa.admin");
  await page.getByLabel(/^Пароль/).fill("Synthetic-QA-Only-2026!");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.locator(".app-shell").waitFor();
}
async function messenger(page) {
  await navigate(page, "Мессенджер");
  await page.locator('.chat-list-item[data-chat-id="qa-chat"] .chat-row').click();
  await page.getByText("acme-existing.bin", { exact: true }).waitFor();
}
async function downloadExisting(page, name) {
  const downloaded = page.waitForEvent("download").then(download => ({ download }), error => ({ error }));
  await page.locator(".attachment-document").filter({ hasText: "acme-existing.bin" }).click();
  const outcome = await downloaded;
  if (outcome.error) throw outcome.error;
  const download = outcome.download;
  assert.equal(download.suggestedFilename(), "acme-existing.bin");
  assert.deepEqual(await fs.readFile(await download.path()), fileBytes);
  summary.checks.push(`${name}: stored-file bytes downloaded`);
}
async function readonlyComposer(page, name) {
  const send = page.getByRole("button", { name: "Отправить сообщение", exact: true });
  check(`${name}: sending unavailable`, !await send.count() || !await send.isVisible() || await send.isDisabled());
}

async function scenario(browser, variant, width, theme, options = {}) {
  const state = { variant, width, theme, name: "Acme Test Company", revision: 1, expired: Boolean(options.expired),
    failBranding: false, wrongOrigin: Boolean(options.wrongOrigin), standaloneDescriptor: Boolean(options.standaloneDescriptor),
    runtimeCalls: 0, authCalls: 0, bootstrapCalls: 0, fileDownloads: 0, blockedWrites: 0, businessWrites: [], privateRequests: [], externalRequests: [], messages: [{ ...initialMessage }], errors: [], consoleErrors: [],
    holdRuntime: Boolean(options.holdRuntime), releaseRuntime: undefined };
  const height = width < 500 ? 844 : width === 1024 ? 768 : 900;
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, acceptDownloads: true, serviceWorkers: "block" });
  await context.addInitScript(({ theme, adminId }) => {
    localStorage.setItem("yuksalish:color-theme:last", theme);
    localStorage.setItem(`yuksalish:color-theme:${adminId}`, theme);
  }, { theme, adminId });
  if (options.restore) await context.addCookies([{ name: "__Host-yuksalish_csrf", value: "synthetic-csrf", domain: "acme.example.test", path: "/", secure: true, sameSite: "Strict" }]);
  assert.equal(typeof context.routeWebSocket, "function", "Playwright must support WebSocket interception");
  await context.routeWebSocket("**/*", socket => socket.close());
  const page = await context.newPage(); currentPage = page;
  currentState = state;
  page.setDefaultTimeout(10_000);
  page.on("pageerror", error => state.errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") state.consoleErrors.push(message.text()); });
  const snapshot = () => ({ deploymentMode: state.standaloneDescriptor ? "standalone" : "saas",
    tenant: state.standaloneDescriptor ? null : { id: "10000000-0000-4000-8000-000000000001", slug: "acme", origin: state.wrongOrigin ? "https://other.example.test" : origin },
    branding: { productName: "Workspace", companyName: state.name, logoUrl: `/api/v1/runtime/branding/logo?v=${state.revision}` },
    serverNow: new Date().toISOString(), subscriptionExpiresAt: new Date(Date.now() + (state.expired ? -60_000 : 86_400_000)).toISOString(), readOnly: state.expired,
    entitledModules: [...publicKeys, ...privateKeys], revision: state.revision });
  const chatPermissions = () => ({ sendMessages: !state.expired, uploadFiles: !state.expired, inviteMembers: !state.expired, manageMembers: !state.expired, editInfo: !state.expired, manageMessages: !state.expired });
  const bootstrap = () => ({ currentUser: person, people: [person], positions: [], departments: [],
    moduleAccess: [...publicKeys, ...privateKeys].map(moduleKey => ({ moduleKey, permissions: { ...permissions,
      ...((variant === "legacy" && privateKeys.includes(moduleKey)) ? { view: false } : {}),
      ...(state.expired ? { create: false, edit: false, approve: false, admin: false } : {}) } })),
    personalPreferences: { pinnedChatIds: [], archivedChatIds: [], navigationOrder: [...publicKeys, ...privateKeys, "settings"], hiddenNavigationKeys: [], locale: "ru", revision: 0 },
    canCreatePaymentRequests: !state.expired, canReopenCompletedTasks: !state.expired,
    chats: [{ id: "qa-chat", title: "Команда Acme", kind: "group", preview: "Существующий файл компании", time: "12:00", unread: 0, description: "Синтетическая проверка", permissions: chatPermissions(), members: [{ userId: adminId, role: "owner", permissions: chatPermissions() }], canDelete: !state.expired, canLeave: false }],
    messages: state.messages, messageHistoryPaged: false, tasks: [], requests: [], requestWorkflows: [], projects: [], tripRequests: [], absenceRequests: [], presenceSummary: [], workingUserIds: [], feedPosts: [], calendarEvents: [], notifications: [], attachments: [file],
    workflow: null, projectWorkflow: null, tripWorkflow: null,
    notificationPreferences: { desktopEnabled: false, soundEnabled: false, messagesEnabled: false, tasksEnabled: false, approvalsEnabled: false, tripsEnabled: false, calendarEnabled: false, absencesEnabled: false, zoomEnabled: false, remindersEnabled: false } });
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    if (url.origin !== origin) { state.externalRequests.push(url.origin); return route.abort(); }
    const endpoint = url.pathname.replace(/^\/api\/v1/, "");
    if (url.pathname.startsWith("/api/v1/")) {
      if (endpoint === "/runtime" && method === "GET") {
        state.runtimeCalls++;
        if (state.holdRuntime) await new Promise(resolve => { state.releaseRuntime = () => { state.holdRuntime = false; resolve(); }; });
        return route.fulfill({ json: snapshot() });
      }
      if (endpoint === "/runtime/branding/logo" && method === "GET") return route.fulfill({ contentType: "image/svg+xml", body: logo });
      if (/^\/auth\/(web\/)?(refresh|login)$/.test(endpoint)) {
        state.authCalls++;
        return route.fulfill({ json: { accessToken: "synthetic-access-token", tokenType: "bearer", expiresIn: 3600, user: person } });
      }
      if (endpoint === "/workspace/bootstrap") { state.bootstrapCalls++; return route.fulfill({ json: bootstrap() }); }
      if (endpoint === "/runtime/branding" && method === "PUT") {
        if (state.expired) { state.blockedWrites++; return route.fulfill({ status: 403, json: { detail: { code: "subscription_read_only", message: "Подписка завершена." } } }); }
        if (state.failBranding) return route.fulfill({ status: 403, json: { detail: "Синтетический отказ изменения оформления." } });
        state.name = request.postDataJSON().companyName; state.revision++; state.businessWrites.push(endpoint);
        return route.fulfill({ json: snapshot() });
      }
      if (/^\/(assistant|ai-referent|hisobot|monthly-reports|survey-analyses|telegram-access|members)(\/|$)/.test(endpoint)) {
        state.privateRequests.push(endpoint);
        return route.fulfill({ status: 403, json: { detail: { code: "feature_disabled", message: "Модуль недоступен компании." } } });
      }
      if (endpoint === "/attachments/qa-existing-file") { state.fileDownloads++; return route.fulfill({ contentType: "application/octet-stream", headers: { "Content-Disposition": 'attachment; filename="acme-existing.bin"' }, body: fileBytes }); }
      if (endpoint === "/chats/qa-chat/messages" && method === "GET") return route.fulfill({ json: { messages: state.messages, attachments: [file], hasOlder: false, hasNewer: false, pins: [], replyPreviews: [] } });
      if (endpoint === "/chats/qa-chat/messages" && method === "POST") {
        if (state.expired) { state.blockedWrites++; return route.fulfill({ status: 403, json: { detail: { code: "subscription_read_only", message: "Подписка завершена." } } }); }
        const payload = request.postDataJSON();
        const message = { ...initialMessage, id: "qa-renewed-message", body: payload.body, createdAt: new Date().toISOString() };
        state.messages.push(message); state.businessWrites.push(endpoint);
        return route.fulfill({ json: message });
      }
      if (endpoint === "/support-requests") return route.fulfill({ json: { mode: "inbox", requests: [], unreadResponseCount: 0, indicator: null } });
      if (endpoint === "/workday/me") return route.fulfill({ json: { status: "not_started", schedule: { userId: adminId, startsAt: "09:00", endsAt: "18:00" }, session: null, absenceKind: null, asOf: new Date().toISOString() } });
      if (endpoint === "/workday/team") return route.fulfill({ json: { asOf: new Date().toISOString(), workingCount: 0, members: [] } });
      if (endpoint.startsWith("/recognition/profiles/")) return route.fulfill({ json: { person, activeTaskCountVisible: true, rewardCatalog: [], canIssueReward: false, canManageSettings: false, rewards: [], achievements: [] } });
      if (endpoint === "/profile/me/efficiency") return route.fulfill({ json: { employee: { userId: adminId, name: person.name, jobTitle: person.jobTitle, period: "2026-12", timezone: "Asia/Tashkent", percentage: null, onTimeCount: 0, eligibleCount: 0, overdueCount: 0, awaitingReviewCount: 0, noDueDateCount: 0, returnedForRevisionCount: 0, excludedCount: 0, sampleSize: 0, methodologyVersion: "EFF-2.0", trackingStartedAt: "2026-12-01T00:00:00Z", historyCompleteness: "complete", smallSample: true, history: [] }, taskDetailsVisible: true, workload: { new: 0, inProgress: 0, awaitingReview: 0, completed: 0 }, recentTasks: [], impactTasks: [], impactTaskCount: 0 } });
      if (endpoint === "/home/reactions") return route.fulfill({ json: { totalCount: 0, reactions: [] } });
      if (endpoint.startsWith("/home/approval-inbox/")) return route.fulfill({ json: { enabled: false, items: [] } });
      if (endpoint === "/auth/totp") return route.fulfill({ json: { enabled: false } });
      if (endpoint === "/auth/sessions") return route.fulfill({ json: [] });
      if (endpoint === "/profile/birthday") return route.fulfill({ json: { month: null, day: null } });
      if (endpoint === "/assistant/birthday" && variant === "legacy") return route.fulfill({ json: { month: null, day: null } });
      if (endpoint === "/personal-preferences/release-history") return route.fulfill({ json: { readEntryIds: releaseReadIds } });
      if (endpoint === "/updates/policy") return route.fulfill({ json: { mandatory: false, minimumVersion: null, publishedVersion: null, release: null } });
      if (endpoint === "/directory") return route.fulfill({ json: { employees: [{ ...person, status: "active" }], positions: [], departments: [], modules: [], moduleAccessRules: [] } });
      if (method !== "GET" && method !== "HEAD") {
        if (state.expired) { state.blockedWrites++; return route.fulfill({ status: 403, json: { detail: { code: "subscription_read_only", message: "Подписка завершена." } } }); }
        return route.fulfill({ status: 204 });
      }
      return route.fulfill({ status: 204 });
    }
    const relative = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const resolved = path.resolve(builds[variant], relative);
    assert(resolved.startsWith(builds[variant] + path.sep), "Static route stays inside its build");
    try { return route.fulfill({ body: await fs.readFile(resolved), contentType: mime[path.extname(resolved)] || "application/octet-stream", headers: { "Cache-Control": "no-store" } }); }
    catch (error) { if (error.code !== "ENOENT") throw error; return route.fulfill({ status: 404 }); }
  });
  return { page, context, state };
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  await Promise.all(Object.values(builds).map(folder => fs.access(path.join(folder, "index.html"))));
  async function knownReleaseIds(folder) {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await knownReleaseIds(file);
      else if (entry.name.endsWith(".json")) { const data = JSON.parse(await fs.readFile(file, "utf8")); if (typeof data.id === "string") releaseReadIds.push(`update:${data.id}`); }
    }
  }
  await knownReleaseIds(path.join(root, "apps/desktop/release-notes"));
  for (const folder of Object.values(builds)) {
    const manifest = JSON.parse(await fs.readFile(path.join(folder, "version.json"), "utf8"));
    for (const entry of manifest.history ?? []) releaseReadIds.push(`release:${entry.version}`);
  }
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const gate = await scenario(browser, "saas", 1440, "light", { restore: true, holdRuntime: true });
    await gate.page.goto(origin, { waitUntil: "domcontentloaded" });
    await gate.page.locator(".workspace-runtime-gate").waitFor();
    await waitUntil(() => Boolean(gate.state.releaseRuntime), "runtime request is held");
    check("runtime gate precedes refresh restore", gate.state.authCalls === 0);
    await capture(gate.page, "runtime-gate"); gate.state.releaseRuntime();
    await gate.page.locator(".app-shell").waitFor();
    check("verified runtime permits restore", gate.state.authCalls === 1);
    await gate.context.close();
    for (const invalid of ["wrongOrigin", "standaloneDescriptor"]) {
      const run = await scenario(browser, "saas", 1440, "light", { restore: true, [invalid]: true });
      await run.page.goto(origin); await run.page.getByRole("button", { name: "Повторить подключение" }).waitFor();
      check(`${invalid}: login and restore blocked`, run.state.authCalls === 0 && await run.page.getByRole("button", { name: "Войти", exact: true }).count() === 0);
      await run.page.keyboard.press("Tab");
      check(`${invalid}: retry reachable by keyboard`, await run.page.getByRole("button", { name: "Повторить подключение" }).evaluate(node => node === document.activeElement));
      summary.gateFocus = await run.page.getByRole("button", { name: "Повторить подключение" }).evaluate(node => ({
        tabMode: document.documentElement.getAttribute("data-workspace-tab-focus"),
        outline: getComputedStyle(node).outline, afterOutline: getComputedStyle(node, "::after").outline,
        boxShadow: getComputedStyle(node).boxShadow,
      }));
      await capture(run.page, `runtime-${invalid}`); await run.context.close();
    }
    for (const variant of ["legacy", "saas"]) for (const width of widths) for (const theme of themes) {
      const tag = `${variant}-${theme}-${width}`;
      if (onlyCase && tag !== onlyCase) continue;
      const run = await scenario(browser, variant, width, theme);
      const { page, state } = run;
      await page.goto(origin);
      await page.getByRole("button", { name: "Войти", exact: true }).waitFor();
      check(`${tag}: requested theme applied`, await page.locator("html").getAttribute("data-color-theme") === theme);
      await page.getByRole("img", { name: variant === "saas" ? state.name : "Yuksalish", exact: true }).waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll("img.company-logo")].some(image => image.complete && image.naturalWidth > 0));
      check(`${tag}: original or company logo decoded`, true);
      await page.mouse.click(width - 2, 2); await page.keyboard.press("Shift");
      check(`${tag}: Shift has no focus mode`, !await page.locator("html").getAttribute("data-workspace-tab-focus"));
      await page.getByRole("textbox", { name: /^Логин/ }).click();
      await page.keyboard.press("Tab");
      check(`${tag}: Tab enables keyboard focus`, await page.locator("html").getAttribute("data-workspace-tab-focus") === "true");
      await page.keyboard.press("Shift+Tab");
      check(`${tag}: Shift+Tab keeps keyboard focus`, await page.locator("html").getAttribute("data-workspace-tab-focus") === "true");
      await layout(page, `${tag} login`); await capture(page, `${tag}-login`);
      await login(page); await messenger(page);
      await layout(page, `${tag} active`); await capture(page, `${tag}-active`);
      if (variant === "legacy") check(`${tag}: no extra runtime endpoint`, state.runtimeCalls === 0);
      else {
        check(`${tag}: private modules hidden for admin`, await page.locator('[data-navigation-key="ai_modules"]').count() === 0 && state.privateRequests.length === 0);
        const dialog = await openAppearance(page);
        const name = dialog.getByRole("textbox", { name: "Название компании", exact: true });
        assert.equal(await name.getAttribute("maxlength"), "160");
        await name.fill("Acme QA Company"); await dialog.getByRole("button", { name: "Сохранить название", exact: true }).click();
        await dialog.getByText("Оформление компании сохранено.", { exact: true }).waitFor();
        check(`${tag}: branding persisted`, state.name === "Acme QA Company");
        await layout(page, `${tag} branding`); await capture(page, `${tag}-branding`);
        state.failBranding = true; await name.fill("Acme denied name");
        await dialog.getByRole("button", { name: "Сохранить название", exact: true }).click();
        await dialog.getByText("Синтетический отказ изменения оформления.", { exact: true }).waitFor();
        check(`${tag}: failed save preserves brand`, state.name === "Acme QA Company");
        await capture(page, `${tag}-branding-error`); await closeSettings(page);
        state.expired = true; state.revision++;
        const writesBeforeExpiry = state.businessWrites.length;
        const beforeExpiryBootstrap = state.bootstrapCalls;
        await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("focus")); });
        await page.getByText(/Подписка завершена\. Доступен просмотр/).waitFor();
        await waitUntil(() => state.bootstrapCalls > beforeExpiryBootstrap, "server-clipped readonly bootstrap is loaded");
        await readonlyComposer(page, tag);
        await layout(page, `${tag} expired`);
        await downloadExisting(page, tag);
        check(`${tag}: expiry accepts no business writes`, state.businessWrites.length === writesBeforeExpiry);
        await layout(page, `${tag} expired`); await capture(page, `${tag}-expired`);
        const beforeRenewalBootstrap = state.bootstrapCalls;
        state.expired = false; state.revision++;
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await waitUntil(() => state.bootstrapCalls > beforeRenewalBootstrap, "renewal reloads raw server permissions");
        await page.getByRole("textbox", { name: "Новое сообщение", exact: true }).waitFor();
        await page.getByRole("textbox", { name: "Новое сообщение", exact: true }).fill("Синтетическая проверка после продления");
        await page.getByRole("button", { name: "Отправить сообщение", exact: true }).click();
        await waitUntil(() => state.businessWrites.includes("/chats/qa-chat/messages"), "renewal restores sending");
        check(`${tag}: no stale readonly notice`, await page.getByText(/Подписка завершена\. Доступен просмотр/).count() === 0);
        await layout(page, `${tag} renewed`); await capture(page, `${tag}-renewed`);
      }
      assert.deepEqual(state.errors, [], `${tag}: page errors`);
      assert.deepEqual(state.externalRequests, [], `${tag}: no external network`);
      if (variant === "saas") assert.deepEqual(state.privateRequests, [], `${tag}: no private requests after settings/expiry/renewal`);
      summary.cases.push({ tag, viewport: page.viewportSize(), runtimeCalls: state.runtimeCalls, authCalls: state.authCalls, bootstrapCalls: state.bootstrapCalls, fileDownloads: state.fileDownloads, pageErrors: state.errors.length, privateRequests: state.privateRequests.length, externalRequests: state.externalRequests.length });
      console.log(`PASS ${tag}`); await run.context.close();
    }
    const expiredLogin = await scenario(browser, "saas", 1440, "light", { expired: true });
    await expiredLogin.page.goto(origin); await login(expiredLogin.page); await messenger(expiredLogin.page);
    await readonlyComposer(expiredLogin.page, "login during expiry");
    expiredLogin.state.expired = false; expiredLogin.state.revision++;
    await expiredLogin.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expiredLogin.page.getByRole("textbox", { name: "Новое сообщение", exact: true }).waitFor();
    check("renewal after expired login restores server-clipped matrix", true);
    await capture(expiredLogin.page, "saas-expired-login-renewed"); await expiredLogin.context.close();
  } catch (error) {
    summary.errors.push(error.stack || error.message);
    summary.failureState = currentState;
    if (currentPage && !currentPage.isClosed()) {
      await currentPage.screenshot({ path: path.join(output, "failure.png") }).catch(() => undefined);
      await fs.writeFile(path.join(output, "failure.html"), await currentPage.content()).catch(() => undefined);
    }
    throw error;
  } finally {
    await browser.close();
    await fs.writeFile(path.join(output, "report.json"), JSON.stringify(summary, null, 2));
    await fs.writeFile(path.join(output, "index.html"), `<!doctype html><meta charset="utf-8"><title>Synthetic Acme SaaS QA</title><style>body{font:14px system-ui;margin:24px;background:#eef2f3;color:#293a55}article{margin:28px 0}img{display:block;max-width:100%;max-height:900px;object-fit:contain;object-position:left top}a{color:#006779}</style><h1>Synthetic Acme SaaS QA</h1><p>${summary.checks.length} checks; ${summary.cases.length} matrix cases; ${summary.errors.length} failures. All API traffic intercepted.</p>${summary.screenshots.map(name => `<article><h2>${name}</h2><a href="${name}"><img loading="lazy" src="${name}" alt="${name}"></a></article>`).join("")}`);
  }
  console.log(`PASS: ${summary.checks.length} checks, ${summary.cases.length} matrix cases, ${summary.screenshots.length} screenshots; ${path.join(output, "report.json")}`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
