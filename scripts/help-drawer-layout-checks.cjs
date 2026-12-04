// CSS regression fixtures, mounted under the illustrated header that used to
// override fixed positioning. The caller loads every renderer CSS file in order.
const assert = require("node:assert/strict");
const path = require("node:path");

exports.checkHelpDrawerLayouts = async (page, theme, output) => {
  const results = [];
  const cases = [
    ["AI Hisobot", "ai-hisobot-view workspace-queue", "hisobot-help-overlay", "hisobot-help", "hisobot-help-content"],
    ["Эффективность", "tasks-view", "eff-help-overlay", "eff-help", "eff-help-content"],
    ["Отпуска", "absences-view", "absence-drawer-scrim", "absence-drawer"],
    ["Настройки", "", "account-scrim account-settings-redesigned", "account-panel"],
  ];
  await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
  for (const [width, height] of [[1440, 1000], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    for (const [label, viewClass, overlayClass, panelClass, contentClass] of cases) {
      await page.evaluate(({ label, viewClass, overlayClass, panelClass, contentClass }) => {
        const provider = document.querySelector(".app-provider");
        if (!provider) throw Error("Missing real Workspace theme provider");
        const view = document.createElement("section");
        view.id = "help-drawer-layout-fixture";
        view.className = `workspace-view ${viewClass}`;
        view.innerHTML = `<header class="ws-illustrated-header ws-section-header"><h1>Проверка справки</h1></header>
          <div data-page-content style="min-height:1200px">Содержимое страницы</div>
          <div class="${overlayClass}" role="presentation"><aside class="${panelClass}" role="dialog" aria-label="${label}">
            <header><h2>${label}</h2><button type="button" aria-label="Закрыть">×</button></header>
            <div class="${contentClass ?? ""}">${Array.from({ length: 24 }, (_, index) => `<section><h3>Правило ${index + 1}</h3><p>Содержимое справки для проверки внутренней прокрутки.</p></section>`).join("")}</div>
          </aside></div>`;
        provider.append(view);
      }, { label, viewClass, overlayClass, panelClass, contentClass });
      try {
        // Let native drawer entry animations finish even with reduced motion.
        await page.waitForTimeout(300);
        const state = await page.locator("#help-drawer-layout-fixture").evaluate((view, { overlayClass, panelClass, contentClass }) => {
          const overlay = view.querySelector('[role="presentation"]');
          const panel = overlay.querySelector(`.${panelClass}`);
          const content = contentClass && panel.querySelector(`.${contentClass}`);
          const rect = element => {
            const box = element.getBoundingClientRect();
            return { top: box.top, right: box.right, bottom: box.bottom, left: box.left };
          };
          if (content) content.scrollTop = 100;
          const ordinary = getComputedStyle(view.querySelector("[data-page-content]"));
          const overlayStyle = getComputedStyle(overlay);
          return { position: overlayStyle.position, zIndex: Number(overlayStyle.zIndex),
            paddingTop: parseFloat(overlayStyle.paddingTop), paddingRight: parseFloat(overlayStyle.paddingRight),
            overlay: rect(overlay), panel: rect(panel), scrolled: content ? content.scrollTop > 0 : null,
            pagePosition: ordinary.position, pageLayer: ordinary.zIndex };
        }, { overlayClass, panelClass, contentClass });
        const context = `${label}, ${theme}, ${width}px`;
        assert.equal(state.position, "fixed", `${context}: drawer must stay out of page flow`);
        assert(state.zIndex >= 55, `${context}: modal layer must not be replaced by page stacking`);
        assert(Math.abs(state.overlay.left) <= 1 && Math.abs(state.overlay.top) <= 1
          && Math.abs(state.overlay.right - width) <= 1 && Math.abs(state.overlay.bottom - height) <= 1,
        `${context}: scrim must cover the viewport: ${JSON.stringify(state.overlay)}`);
        if (overlayClass.includes("account-settings-redesigned")) {
          assert(Math.abs((state.panel.left + state.panel.right) / 2 - width / 2) <= 1,
            `${context}: settings retain their centered layout`);
        } else {
          assert(Math.abs(state.panel.right - (width - state.paddingRight)) <= 1,
            `${context}: panel must remain on the right: ${JSON.stringify(state.panel)}`);
          assert(Math.abs(state.panel.top - state.paddingTop) <= 1,
            `${context}: drawer must start at the top inset`);
        }
        assert(state.panel.top >= -1 && state.panel.bottom <= height + 1,
          `${context}: panel must fit the viewport`);
        if (contentClass) assert(state.scrolled, `${context}: help content must scroll inside the drawer`);
        assert.equal(state.pagePosition, "relative", `${context}: normal page stacking is retained`);
        assert.equal(state.pageLayer, "1", `${context}: ordinary content stays above header art`);
        if (contentClass && width !== 320) {
          await page.screenshot({ path: path.join(output, `help-${overlayClass}-${width}-${theme}.png`), animations: "disabled" });
        }
        results.push({ label, theme, width, ...state });
      } finally {
        await page.locator("#help-drawer-layout-fixture").evaluate(view => view.remove());
      }
    }
  }
  return results;
};
