// Local branding/layout checks; no business writes. Each owned QA session is revoked in finally.
const { chromium, _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

async function main() {
  const origin = process.env.YUKSALISH_SMOKE_URL || "http://127.0.0.1:5173";
  assert(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
  const native = Boolean(process.env.BRANDING_ELECTRON_EXE);
  const output = path.resolve(`tmp/branding-smoke${native ? "-desktop" : ""}`);
  await fs.mkdir(output, { recursive: true });
  let browser, app, page;
  if (native) {
    app = await electron.launch({ executablePath: path.resolve(process.env.BRANDING_ELECTRON_EXE), args: [`--user-data-dir=${await fs.mkdtemp(path.join(output, "profile-"))}`] });
    page = await app.firstWindow();
    assert.equal(await app.evaluate(({ app }) => app.getVersion()), JSON.parse(await fs.readFile("apps/desktop/package.json", "utf8")).version);
  } else {
    browser = await chromium.launch({ channel: "msedge", headless: true });
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  }
  const errors = [], checks = [];
  const ownedSessions = new Map(), sessionResponses = [], sessionCaptureErrors = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!["localhost", "127.0.0.1"].includes(url.hostname)
      || !/^\/api\/v1\/auth\/(login|refresh)$/.test(url.pathname)
      || !response.ok()) return;
    // Capture only tokens issued to this isolated QA page, never existing user sessions.
    sessionResponses.push(response.json().then((session) => {
      assert.equal(typeof session.accessToken, "string");
      // One login per page; refresh replaces the token of that same session.
      ownedSessions.set(url.origin, { origin: url.origin, token: session.accessToken });
    }).catch(() => { sessionCaptureErrors.push("Could not capture the owned QA session for cleanup"); }));
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/v1/chats/*/read", (route) => route.fulfill({ status: 204 }));
  const stable = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const resize = async (width, height = 900) => {
    if (native) await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), [width, height]);
    else await page.setViewportSize({ width, height });
    await stable();
  };
  const inspectLogo = async (selector) => {
    await page.waitForFunction((selector) => {
      const img = document.querySelector(selector);
      return img?.complete && img.naturalWidth > 0;
    }, selector);
    const logo = await page.locator(selector).evaluate((img) => {
      const rect = img.getBoundingClientRect();
      return { source: img.currentSrc, alt: img.alt, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, width: rect.width, height: rect.height, left: rect.left, right: rect.right, viewport: innerWidth };
    });
    assert.equal(logo.alt, "Yuksalish");
    assert.equal(logo.naturalWidth, 1907);
    assert.equal(logo.naturalHeight, 825);
    assert(logo.source.includes("yuksalish-logo"));
    assert(native ? logo.source.startsWith("file:") : new URL(logo.source).origin === origin);
    assert(logo.width > 50 && logo.height > 10, `${selector}: legible size`);
    assert(Math.abs(logo.width / logo.height - 1907 / 825) < 0.02, `${selector}: preserved proportions`);
    assert(logo.left >= 0 && logo.right <= logo.viewport + 1, `${selector}: inside window`);
  };
  const inspectLayout = async () => {
    const issues = await page.evaluate(() => [...document.querySelectorAll(".auth-screen,.auth-card,.auth-mode-switch,.global-bar,.global-brand")].filter((el) => el.getClientRects().length).flatMap((el) => {
      const rect = el.getBoundingClientRect();
      return el.scrollWidth > el.clientWidth + 2 || rect.left < -1 || rect.right > innerWidth + 2 ? [el.className] : [];
    }));
    assert.deepEqual(issues, [], "no branding/header/form overflow");
  };
  const inspectAlignment = async () => {
    const offset = await page.locator(".auth-brand").evaluate((img) => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext("2d");
      context.drawImage(img, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let left = canvas.width;
      let right = 0;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          if (data[(y * canvas.width + x) * 4 + 3] > 127) {
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
        }
      }
      const rect = img.getBoundingClientRect();
      const visibleCenter = rect.left + rect.width * (left + right + 1) / (2 * canvas.width);
      const intro = img.closest(".auth-intro").getBoundingClientRect();
      return visibleCenter - (intro.left + intro.width / 2);
    });
    assert(Math.abs(offset) < 1, `visible logo is horizontally centered: ${offset}`);
  };
  const inspectHeader = async () => {
    assert.equal(await page.locator(".global-bar img,.brand-lockup,.header-brand").count(), 0, "no duplicate header branding");
    const status = page.locator(".global-bar .connection-state");
    assert(await status.isVisible(), "connection status remains visible");
    assert.equal(await status.textContent(), "Сервер подключён");
    assert(await status.evaluate((node) => node.classList.contains("online")));
    const centered = await status.evaluate((node) => {
      const rect = node.getBoundingClientRect(), bar = node.closest(".global-bar").getBoundingClientRect();
      return Math.abs(rect.top + rect.height / 2 - bar.top - bar.height / 2) < 2;
    });
    assert(centered, "status vertically centered in header");
  };
  const inspectRailAlignment = async () => {
    const alignment = await page.locator(".rail-brand").evaluate((img) => {
      const logo = img.getBoundingClientRect();
      const header = img.closest(".workspace-logo");
      const button = header.querySelector(".rail-toggle").getBoundingClientRect();
      return {
        offset: logo.top + logo.height / 2 - button.top - button.height / 2,
        clearance: logo.top - header.getBoundingClientRect().top,
      };
    });
    assert(Math.abs(alignment.offset) < 1, "rail logo and menu button are vertically aligned");
    assert(alignment.clearance >= 0, "rail logo remains inside its header");
  };
  try {
    if (!native) await page.goto(origin);
    await page.locator(".auth-brand").waitFor();
    for (const width of native ? [1440, 800, 640] : [1440, 800, 640, 480, 320]) {
      await resize(width);
      for (const mode of ["Вход", "Активация приглашения", "Сброс доступа"]) {
        await page.getByRole("button", { name: mode, exact: true }).click();
        assert.equal(await page.getByText(/Сообщения, задачи и согласования доступны только после входа/).count(), 0);
        assert.equal(await page.getByText(/получает отдельную отзываемую сессию/).count(), 0);
        await inspectLogo(".auth-brand");
        await inspectAlignment();
        await inspectLayout();
        checks.push(`${width} login/${mode}`);
      }
      await page.getByRole("button", { name: "Вход", exact: true }).click();
      await page.screenshot({ path: path.join(output, `login-${width}.png`), fullPage: true });
    }
    await resize(1440);
    await page.getByRole("textbox", { name: /Логин/ }).fill("malika");
    await page.getByLabel(/Пароль/).fill("Yuksalish-Local-2026!");
    await page.getByRole("button", { name: "Войти", exact: true }).click();
    await page.locator(".app-shell").waitFor();
    for (const width of native ? [1440, 800, 640] : [1440, 800, 640, 480]) {
      await resize(width, width < 1000 ? 600 : 900);
      for (const collapsed of [false, true]) {
        const isCollapsed = await page.locator(".app-shell").evaluate((node) => node.classList.contains("rail-collapsed"));
        if (isCollapsed !== collapsed) await page.locator(".rail-toggle").click();
        await stable();
        assert.equal(await page.locator(".rail-brand").isVisible(), !collapsed);
        if (!collapsed) {
          await inspectLogo(".rail-brand");
          await inspectRailAlignment();
        }
        await inspectHeader();
        await inspectLayout();
        checks.push(`${width} app/${collapsed ? "collapsed" : "expanded"}`);
        await page.screenshot({ path: path.join(output, `app-${width}-${collapsed ? "collapsed" : "expanded"}.png`) });
      }
    }
    await resize(1440);
    for (const label of ["Задачи", "Заявки на оплату", "Согласование поездок", "Сотрудники"]) {
      await page.locator(`.rail-action[aria-label="${label}"]`).click();
      await inspectHeader();
    }
    assert.deepEqual(errors, []);
    console.log(`PASS: ${checks.length} branding layouts, pixel-measured logo alignment, all login modes, original local artwork, preserved proportions, status-only header, menu collapse/expand and navigation${native ? " in packaged Electron" : " in Edge"}.`);
  } catch (error) { await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => undefined); throw error; }
  finally {
    try {
      await Promise.all(sessionResponses);
      for (const { origin: apiOrigin, token } of ownedSessions.values()) {
        const headers = { Authorization: `Bearer ${token}` };
        const response = await fetch(`${apiOrigin}/api/v1/auth/logout`, {
          method: "POST", headers, signal: AbortSignal.timeout(10_000),
        });
        assert.equal(response.status, 204, "owned branding QA session revoked");
        const denied = await fetch(`${apiOrigin}/api/v1/auth/sessions`, {
          headers, signal: AbortSignal.timeout(10_000),
        });
        assert.equal(denied.status, 401, "revoked QA token can no longer access sessions");
      }
      assert.deepEqual(sessionCaptureErrors, [], "QA session capture succeeded");
      if (ownedSessions.size) console.log(`PASS: ${ownedSessions.size} owned QA session(s) revoked; existing sessions untouched.`);
    } finally {
      if (app) await app.close();
      if (browser) await browser.close();
    }
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
