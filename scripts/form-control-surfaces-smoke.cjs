// Development-only QA. Workspace data and all requests are isolated.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { createRequire } = require("node:module");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core");
const { checkHelpDrawerLayouts } = require("./help-drawer-layout-checks.cjs");

const repo = path.resolve(__dirname, "..");
const desktop = path.join(repo, "apps", "desktop");
const output = path.join(repo, "tmp", "form-control-surfaces");
const widths = [[1440, 1000], [390, 844], [320, 640]];
const subject = "Если пропустить — будет автоматически поставлен исходящий номер";
const fakeApi = {
  "/api/v1/ai-referent/authority": { writable: true, mode: "legacy", mailingEnabled: true },
  "/api/v1/ai-referent/visibility": { incomingMode: "all", canViewJournals: true, canManageVisibility: false },
  "/api/v1/ai-referent/incoming": {
    letters: [], totalCount: 0, filteredCount: 0, registeredCount: 0, attentionCount: 0,
    withAttachmentsCount: 0, journal: { available: false },
  },
  "/api/v1/ai-referent/reviewers": {
    revision: 1, runtimes: [],
    reviewers: [{ key: "umid", userId: "reviewer", fullName: "Ражабов Умид Мажидович", canApprove: true }],
  },
  "/api/v1/ai-referent/recipients": {
    entries: [{ id: "synthetic-agency", name: "Учебный центр", addressBookOrganization: "Учебный центр",
      categoryKey: "agencies", route: "exat", addresses: ["desk@exat.uz", "desk@example.test"] }],
    totalCount: 1, updatedAt: "2026-12-01T08:00:00Z",
  },
  "/api/v1/ai-referent/letters": {
    letters: [], totalCount: 0, pendingReviewCount: 0, readyCount: 0, sentCount: 0, signedCount: 0,
  },
};

const shellSelector = ".fui-Input, .fui-Textarea, .fui-Select, .fui-Combobox, .fui-Dropdown";
const slotSelector = ".fui-Input__input, .fui-Textarea__textarea, .fui-Select__select, .fui-Combobox__input, .fui-Dropdown__button";

async function styles(locator) {
  return locator.evaluate((target, { shellSelector, slotSelector }) => {
    const shell = target.closest(shellSelector) ?? target;
    const snapshot = (node) => {
      const style = getComputedStyle(node);
      return {
        color: style.backgroundColor, image: style.backgroundImage,
        borderWidth: parseFloat(style.borderTopWidth), borderColor: style.borderTopColor,
        outlineStyle: style.outlineStyle, outlineWidth: parseFloat(style.outlineWidth),
      };
    };
    const slot = shell.querySelector(slotSelector);
    return {
      ...snapshot(shell), slot: slot ? snapshot(slot) : null,
      provider: Boolean(shell.closest(".app-provider")),
    };
  }, { shellSelector, slotSelector });
}

function hasEdge({ borderWidth, borderColor }) {
  return borderWidth > 0 && borderColor !== "transparent" && !/^rgba\([^)]*, 0\)$/.test(borderColor);
}

function hasFocus({ outlineWidth, outlineStyle }) {
  return outlineWidth >= 2 && !["none", "hidden"].includes(outlineStyle);
}

function hasKeyboardIndicator(current) {
  return hasEdge(current) || hasFocus(current);
}

function hasFill({ color }) {
  return color !== "transparent" && !/^rgba\([^)]*, 0\)$/.test(color);
}

function assertSingleFill(current, panel, label) {
  assert(current.provider, label + " needs the shared app provider");
  assert(/^rgb\(/.test(current.color) && current.color !== panel.color,
    label + " needs an opaque fill distinct from its panel: " + JSON.stringify(current));
  assert.equal(current.image, "none", label + " must not be covered by a paint layer");
  assert.equal(hasEdge(current), false, label + " must not draw a neutral frame: " + JSON.stringify(current));
  if (current.slot) {
    assert.equal(hasFill(current.slot), false, label + " inner slot must not repaint the field");
    assert.equal(current.slot.image, "none", label + " inner slot must not draw a gradient");
    assert.equal(hasEdge(current.slot), false, label + " inner slot must not draw a second edge");
  }
}

async function captureComposer(page, fixture, theme, expectedCss, metadata) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(fixture + (theme === "dark" ? "?dark" : ""));
  await page.getByRole("button", { name: "Новое письмо", exact: true }).click();
  const css = await page.locator("link[data-renderer-style]").evaluateAll((links) => links.map((link) => ({
    file: link.dataset.rendererStyle, loaded: Boolean(link.sheet?.cssRules.length),
  })));
  assert.deepEqual(css, expectedCss.map((file) => ({ file, loaded: true })), "QA must use the renderer's full stylesheet order");
  const dialog = page.getByRole("dialog", { name: "Новое исходящее письмо", exact: true });
  await dialog.getByRole("button", { name: "Из справочника" }).click();
  await dialog.getByRole("button", { name: "Добавить Учебный центр, desk@exat.uz", exact: true }).click();
  await dialog.getByRole("button", { name: "Добавить Учебный центр, desk@example.test", exact: true }).click();
  await dialog.getByRole("button", { name: "Скрыть справочник" }).click();
  await dialog.getByRole("textbox", { name: "Ввести email" }).fill("logistics@example.test");
  await dialog.getByRole("button", { name: "Добавить", exact: true }).click();
  await dialog.getByText("В списке: 3 из 50", { exact: true }).waitFor();
  for (const [width, height] of widths) {
    await page.setViewportSize({ width, height });
    await dialog.locator(".fui-DialogContent").evaluate((content) => { content.scrollTop = 0; });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await dialog.getByRole("textbox", { name: "Тема письма (необязательно)" }).getAttribute("placeholder"), subject);
    const panel = await styles(dialog);
    const fields = {};
    for (const [selector, label] of [
      [".ai-referent-form > label .fui-Input", "subject"],
      [".ai-referent-recipient-entry .fui-Textarea", "recipients"],
      [".ai-referent-form > label .fui-Textarea", "note"],
      [".workspace-select", "reviewer"],
    ]) {
      fields[label] = await styles(dialog.locator(selector));
      assertSingleFill(fields[label], panel, `${theme}/${width} ${label}`);
    }
    const save = await styles(dialog.getByRole("button", { name: "Сохранить черновик" }));
    const submit = await styles(dialog.getByRole("button", { name: "Отправить на согласование" }));
    const upload = await styles(dialog.getByText("Выбрать DOCX", { exact: true }));
    assert(hasFill(save) && save.color !== panel.color && !hasEdge(save), `${theme}/${width} neutral button surface`);
    assert(hasFill(submit) && submit.color !== save.color, `${theme}/${width} primary button surface`);
    assert(hasFill(upload) && !hasEdge(upload), `${theme}/${width} file chooser has no decorative button edge`);
    metadata[`${theme}-${width}`] = { panel, fields, save, submit, upload };
    const geometry = await dialog.evaluate((node) => {
      const { left, right } = node.getBoundingClientRect();
      const { bottom } = node.querySelector(".ai-referent-form-actions").getBoundingClientRect();
      const content = node.querySelector(".fui-DialogContent");
      return { left, right, bottom, overflow: content.scrollWidth - content.clientWidth };
    });
    assert(geometry.left >= 0 && geometry.right <= width + 1 && geometry.bottom <= height + 1 && geometry.overflow <= 1, JSON.stringify(geometry));
    await page.screenshot({ path: path.join(output, `after-${width}-${theme}.png`), animations: "disabled" });
  }
}

async function checkSamples(page, fixture, theme) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(fixture + "?controls" + (theme === "dark" ? "&dark" : ""));
  const control = (name) => name === "date-time"
    ? page.locator("button.ws-date-time-trigger")
    : page.locator(`[data-surface-case="${name}"]`);
  const start = page.getByRole("button", { name: "Начало проверки" });
  await start.waitFor();
  const panel = await styles(control("panel"));
  const traversal = ["input", "textarea", "select", "combobox", "dropdown", "workspace-select", "priority", "date-time", "native-input", "native-textarea", "native-select"];
  for (const name of traversal.filter((name) => name !== "priority")) {
    assertSingleFill(await styles(control(name)), panel, `${theme} ${name}`);
  }
  await control("dropdown").hover();
  assertSingleFill(await styles(control("dropdown")), panel, `${theme} dropdown hover`);
  for (const target of [control("messenger"), page.locator(".assistant-editor")]) {
    assert.equal(hasFill(await styles(target)), false, "Embedded text uses the composer surface");
  }
  const search = await styles(page.locator(".workspace-search-field"));
  assert(hasFill(search) && !hasFill(search.slot), "Search must keep one pill surface");
  const priority = await styles(page.locator(".workspace-priority-select"));
  assert(hasFill(priority) && priority.color !== (await styles(control("dropdown"))).color, "Priority uses its semantic fill");

  for (const name of ["invalid", "native-invalid"]) {
    const invalid = await styles(control(name));
    assert(hasEdge(invalid), `${theme} ${name} needs its semantic edge: ${JSON.stringify(invalid)}`);
    assert(hasFill(invalid) && invalid.color !== panel.color);
    await control(name).hover();
    assert.equal((await styles(control(name))).borderColor, invalid.borderColor, "Hover must preserve the error color");
  }
  const disabled = page.getByRole("textbox", { name: "Отключённый ввод" });
  assert(await disabled.isDisabled());
  assert(!hasKeyboardIndicator(await styles(control("disabled"))), "Disabled input must not draw a focus ring");
  const input = page.getByRole("textbox", { name: "Fluent Input", exact: true });
  const expectInputFocus = () => input.evaluate((node) => node === document.activeElement);
  await input.click();
  assert(await expectInputFocus(), "Pointer does focus the input");
  assert(!hasKeyboardIndicator(await styles(control("input"))), "Pointer focus must not draw a Tab ring");
  await page.keyboard.press("Shift");
  assert.equal(await page.locator("html").getAttribute("data-workspace-tab-focus"), null);
  await start.click();
  await page.keyboard.press("Tab");
  assert(await expectInputFocus() && hasKeyboardIndicator(await styles(control("input"))), "Tab must reveal focus on the shell");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  assert(await expectInputFocus() && hasKeyboardIndicator(await styles(control("input"))), "Shift+Tab must reveal focus on the shell");
  for (const name of traversal.slice(1)) {
    await page.keyboard.press("Tab");
    const focused = await control(name).evaluate((node, selector) => (node.closest(selector) ?? node).matches(":focus-within"), shellSelector);
    const current = await styles(control(name));
    const indicator = name === "priority" ? hasFocus(current) : hasKeyboardIndicator(current);
    assert(focused && indicator, `${theme} ${name} must show keyboard focus: ${JSON.stringify(current)}`);
  }
  const invalidInput = page.getByRole("textbox", { name: "Неверный ввод", exact: true });
  const nativeInvalidInput = page.getByRole("textbox", { name: "Неверный email", exact: true });
  const nativeInvalid = await styles(control("native-invalid"));
  await invalidInput.click();
  await page.keyboard.press("Tab");
  assert(await nativeInvalidInput.evaluate((node) => node === document.activeElement));
  assert.equal((await styles(control("native-invalid"))).borderColor, nativeInvalid.borderColor, "Keyboard focus must preserve the native error color");
  if (theme === "dark") {
    await start.click();
    await page.keyboard.press("Tab");
    await page.emulateMedia({ forcedColors: "active" });
    try {
      const enabled = await styles(control("input"));
      const disabled = await styles(control("disabled"));
      assert(hasEdge(enabled), "Forced colors need a system edge");
      assert(hasFocus(enabled), "Forced colors need a keyboard focus indicator");
      assert(hasEdge(disabled) && disabled.borderColor !== enabled.borderColor, "Forced colors need the disabled system color");
      await page.screenshot({ path: path.join(output, "after-forced-colors.png"), animations: "disabled" });
    } finally {
      await page.emulateMedia({ forcedColors: "none" });
    }
  }
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const main = await fs.readFile(path.join(desktop, "src", "renderer", "main.tsx"), "utf8");
  const expectedCss = [...main.matchAll(/^import "(\.\/[^"]+\.css)";/gm)].map(([, file]) => file);
  let server;
  let browser;
  try {
    let url = process.env.YUKSALISH_SMOKE_URL || "http://127.0.0.1:5197";
    if (process.argv.includes("--serve")) {
      const desktopRequire = createRequire(path.join(desktop, "package.json"));
      const { createServer } = await import(pathToFileURL(desktopRequire.resolve("vite")).href);
      server = await createServer({
        root: desktop,
        configFile: path.join(desktop, "vite.config.mts"),
        server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, watch: null },
      });
      await server.listen();
      const address = server.httpServer?.address();
      assert(address && typeof address !== "string", "Vite must listen on localhost");
      url = `http://127.0.0.1:${address.port}`;
    }
    const local = new URL(url);
    assert(["http:", "https:"].includes(local.protocol));
    assert(["127.0.0.1", "localhost"].includes(local.hostname));
    const origin = local.origin;
    const fixture = origin + "/qa/ai-referent.html";
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const context = await browser.newContext({ serviceWorkers: "block", reducedMotion: "reduce" });
    const page = await context.newPage();
    // Hosted CI loads the complete renderer graph from a cold Vite cache.
    page.setDefaultTimeout(30_000);
    const errors = [];
    const metadata = {};
    const helpDrawers = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (url.pathname.startsWith("/api/v1/")) {
        const json = method === "GET" && fakeApi[url.pathname];
        if (json) return route.fulfill({ json });
        errors.push(`Unexpected API ${method} ${url.pathname}`);
        return route.fulfill({ status: 404, json: {} });
      }
      if (url.origin === origin && method === "GET" && !["xhr", "fetch"].includes(request.resourceType())) {
        return route.continue();
      }
      return route.abort();
    });
    for (const theme of ["dark", "light"]) {
      await captureComposer(page, fixture, theme, expectedCss, metadata);
      await checkSamples(page, fixture, theme);
      helpDrawers.push(...await checkHelpDrawerLayouts(page, theme, output));
    }
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(output, "after-styles.json"), JSON.stringify({ css: expectedCss, composer: metadata, helpDrawers }, null, 2) + "\n");
    console.log(`PASS: ${expectedCss.length} renderer CSS files, composer 1440/390/320 in both themes, Fluent/native fills, transparent slots, exemptions, Tab/Shift+Tab, invalid/disabled/forced colors. Console/page errors: 0.`);
    console.log(`PASS: ${helpDrawers.length} help/drawer layouts retain viewport positioning and modal layers after illustrated headers.`);
  } finally {
    try {
      await browser?.close();
    } finally {
      await server?.close();
    }
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
