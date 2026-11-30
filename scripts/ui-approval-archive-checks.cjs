// Production App, synthetic intercepted API only. No server or working account is used.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const assert = require('node:assert/strict');
const origin = process.env.UI_QA_ORIGIN || 'http://127.0.0.1:5187';
const before = process.argv.includes('--before');
const output = path.resolve(process.env.UI_QA_OUTPUT || 'tmp/approval-archive-qa', before ? 'before' : 'after');
const configurations = process.env.UI_QA_CONFIGS ? JSON.parse(process.env.UI_QA_CONFIGS) : [
  { width: 1440, height: 960, theme: 'light' }, { width: 1440, height: 960, theme: 'dark' },
  { width: 390, height: 844, theme: 'dark' }, { width: 320, height: 800, theme: 'light' },
];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate) { for (let i = 0; i < 200; i++) { if (await predicate()) return; await delay(50); } throw Error('Condition timed out'); }
const archivedPayment = item => ['approved', 'rejected', 'cancelled'].includes(item.status);
const archivedTrip = item => !item.orderRevisionStage && ['approved', 'rejected', 'annulled'].includes(item.status);
function archive(items, kind, status) {
  return items.filter(item => (kind === 'payments' ? archivedPayment(item) : archivedTrip(item))
    && (status === 'finished' || (status === 'completed' ? item.status === 'approved' : item.status !== 'approved')));
}
function match(item, query) { return !query || JSON.stringify([item.number, item.title, item.destination, item.purpose, item.details]).toLocaleLowerCase('ru-RU').includes(query.toLocaleLowerCase('ru-RU')); }
function counts(items, kind, query = '') {
  return { completed: archive(items, kind, 'completed').filter(item => match(item, query)).length,
    cancelled: archive(items, kind, 'cancelled').filter(item => match(item, query)).length };
}
async function firstVisible(rail) {
  return rail.evaluate(node => { const top = node.getBoundingClientRect().top;
    const row = [...node.querySelectorAll('[data-archive-record]')].find(item => item.getBoundingClientRect().bottom > top);
    return row ? { id: row.dataset.archiveRecord, top: row.getBoundingClientRect().top } : undefined; });
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  // Reuse the existing synthetic fixture recipe rather than duplicating workspace data.
  const sharedFile = path.join(__dirname, 'ui-consistency-smoke.cjs');
  const shared = await fs.readFile(sharedFile, 'utf8');
  const start = shared.indexOf('function fixtures(demo) {'), end = shared.indexOf('\nasync function measure', start);
  assert(start >= 0 && end > start, 'Shared fixture recipe must exist');
  const fixtures = vm.runInNewContext(`(${shared.slice(start, end)})`, { require: createRequire(sharedFile) });
  const browser = await chromium.launch({ headless: true, channel: process.env.UI_QA_BROWSER_CHANNEL || 'msedge' });
  const results = [];
  try { for (const config of configurations) {
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    let data, moduleAccess = [], releaseIds = [], held, releaseHeld;
    const pageErrors = [], requests = [], unhandled = new Set();
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.routeWebSocket('**/api/v1/events', socket => socket.onMessage(message => {
      try { const payload = JSON.parse(String(message));
        if (payload.type === 'authenticate') socket.send(JSON.stringify({ type: 'authenticated' }));
        else if (payload.type === 'ping') socket.send(JSON.stringify({ type: 'pong' }));
      } catch { /* Ignore non-JSON frames in this synthetic service. */ }
    }));
    await page.addInitScript(theme => {
      localStorage.setItem('yuksalish:color-theme:last', theme);
      window.__archivePeakRows = 0;
      new MutationObserver(() => { window.__archivePeakRows = Math.max(window.__archivePeakRows, document.querySelectorAll('[data-archive-record]').length); }).observe(document, { subtree: true, childList: true });
    }, config.theme);
    await page.route('**/*', async route => {
      const url = new URL(route.request().url()), endpoint = url.pathname.split('/api/v1')[1];
      if (!endpoint) return url.origin === origin ? route.continue() : route.abort();
      const send = json => route.fulfill({ json });
      if (/\/auth\/(web\/)?login$/.test(endpoint)) return send({ accessToken: 'qa-token', expiresIn: 3600, user: data.user });
      if (!data) return route.fulfill({ status: 404, json: { detail: 'Fixture not initialized' } });
      if (endpoint === '/workspace/bootstrap') {
        const windowed = url.searchParams.get('approvalArchive') === 'windowed';
        return send({ currentUser: data.user, people: data.people, tasks: data.tasks,
          requests: windowed ? data.requests.filter(item => !archivedPayment(item)) : data.requests,
          tripRequests: windowed ? data.tripRequests.filter(item => !archivedTrip(item)) : data.tripRequests,
          ...(windowed ? { approvalArchiveCounts: { payments: counts(data.requests, 'payments'), trips: counts(data.tripRequests, 'trips') }, linkedArchivedPayments: [] } : {}),
          workflow: data.workflow, projectWorkflow: null, tripWorkflow: null, requestWorkflows: {}, projects: [], chats: [], messages: [],
          departments: [], positions: [], attachments: [], feedPosts: [], calendarEvents: [], notifications: [], absenceRequests: [], presenceSummary: [],
          canCreatePaymentRequests: true, moduleAccess,
          notificationPreferences: { desktopEnabled: false, soundEnabled: false, messagesEnabled: true, tasksEnabled: true, approvalsEnabled: true, calendarEnabled: true, tripsEnabled: true, remindersEnabled: true } });
      }
      const archiveRoute = endpoint.match(/^\/(approval|trip)-requests\/archive(\/counts)?$/);
      if (archiveRoute) {
        const kind = archiveRoute[1] === 'approval' ? 'payments' : 'trips';
        const source = kind === 'payments' ? data.requests : data.tripRequests;
        const query = url.searchParams.get('q') || '';
        if (archiveRoute[2]) return send(counts(source, kind, query));
        const status = url.searchParams.get('status'), offset = Number(url.searchParams.get('offset') || 0);
        const items = archive(source, kind, status).filter(item => match(item, query));
        requests.push({ kind, status, offset, size: Math.min(15, Math.max(0, items.length - offset)) });
        if (held && held.kind === kind && held.status === status && held.offset === offset) { const gate = held; held = undefined; await gate.promise; }
        return send({ items: items.slice(offset, offset + 15), total: items.length, offset });
      }
      if (endpoint === '/trip-requests/map') return send({ items: data.tripRequests.filter(item => item.status === 'approved').map(({ id, number, status, destination, startDate, endDate, employeeIds }) => ({ id, number, status, destination, startDate, endDate, employeeIds })) });
      const detail = endpoint.match(/^\/(approval|trip)-requests\/([^/]+)$/);
      if (detail) { const item = (detail[1] === 'approval' ? data.requests : data.tripRequests).find(item => item.id === detail[2]); return item ? send(detail[1] === 'approval' ? { request: item, attachments: [] } : item) : route.fulfill({ status: 404, json: { detail: 'Not found' } }); }
      if (endpoint === '/personal-preferences/release-history') return send({ readEntryIds: releaseIds });
      if (endpoint === '/home' || endpoint === '/personal-home') return send(data.home);
      if (endpoint.includes('/context/exchange')) return send(data.rates);
      if (endpoint.includes('/weather')) return send(data.weather);
      if (endpoint === '/workday/me') return send({ status: 'not_started', schedule: { startsAt: '09:00', endsAt: '18:00' }, session: null });
      if (endpoint === '/workday/team') return send({ asOf: '2026-11-26T07:00:00Z', members: [], workingCount: 0 });
      if (endpoint === '/support-requests') return send({ mode: 'inbox', requests: [], unreadResponseCount: 0, indicator: null });
      if (endpoint === '/updates/policy') return send({ mandatory: false, minimumVersion: null, publishedVersion: null });
      if (endpoint.includes('/approval-inbox/')) return send({ enabled: false, items: [] });
      if (endpoint === '/project-hub' || endpoint.includes('/targets')) return send({ projects: [], workstreams: [], items: [], requests: [] });
      if (endpoint === '/hisobot/reporting-periods') return send({ periods: [] });
      if (endpoint === '/notifications') return send({ items: [], totalCount: 0, unreadCount: 0, actionableCount: 0, readCount: 0 });
      if (endpoint.includes('plans') || endpoint.includes('proposals')) return send([]);
      unhandled.add(endpoint);
      return route.fulfill({ status: 404, json: { detail: 'Synthetic endpoint not needed' } });
    });
    await page.goto(origin);
    data = fixtures(await page.evaluate(async () => { const d = await import('/src/renderer/test-fixtures/demo-data.ts'), h = await import('/src/renderer/test-fixtures/personal-home-fixture.ts'), c = await import('/qa/context-fixtures.ts'); return { people: d.people, initialTasks: d.initialTasks, home: h.homeFixture('malika', Date.parse('2026-11-26T09:30:00Z')), personalEfficiency: h.homeEfficiency('malika'), recognition: h.homeRecognition('malika'), contextRates: c.contextRates, contextWeather: c.contextWeather }; }));
    moduleAccess = await page.evaluate(async () => (await import('/src/renderer/module-catalog.ts')).fallbackModules.map(module => ({ moduleKey: module.key, permissions: { view: true, create: true, edit: true, approve: true, admin: true } })));
    releaseIds = await page.evaluate(async () => (await import('/src/renderer/release-history.ts')).bundledReleaseEntries().map(item => item.id));
    const payment = data.requests[0], trip = data.tripRequests[0];
    data.requests = [...data.requests.filter(item => !archivedPayment(item)).slice(0, 4), ...Array.from({ length: 81 }, (_, i) => ({ ...payment, id: `pay-done-${i}`, number: `P-${i + 1}`, title: `Итоговая заявка ${i + 1}${i % 3 === 0 ? ' · Материалы региональной программы и рабочей встречи' : ''}`, status: 'approved', statusLabel: 'Согласовано', stageLabel: 'Выполнено', activeStages: [], requesterId: data.user.id })), ...Array.from({ length: 10 }, (_, i) => ({ ...payment, id: `pay-cancel-${i}`, number: `C-${i + 1}`, title: `Отменённая заявка ${i + 1}`, status: i % 2 ? 'rejected' : 'cancelled', statusLabel: 'Отменено', stageLabel: 'Отмена', activeStages: [], requesterId: data.user.id }))];
    data.tripRequests = [...data.tripRequests.filter(item => !archivedTrip(item)).slice(0, 3), ...Array.from({ length: 64 }, (_, i) => ({ ...trip, id: `trip-done-${i}`, number: `TR-${i + 1}`, status: 'approved', statusLabel: 'Завершена', stage: 'approved', stageLabel: 'Завершена', orderRevisionStage: null, destination: `Ташкент · Поездка ${i + 1}`, allowedActions: [] })), ...Array.from({ length: 19 }, (_, i) => ({ ...trip, id: `trip-cancel-${i}`, status: i % 2 ? 'rejected' : 'annulled', stage: 'rejected', statusLabel: 'Отменена', stageLabel: 'Отмена', orderRevisionStage: null, allowedActions: [] })), { ...trip, id: 'trip-revision', status: 'approved', stage: 'approved', orderRevisionStage: 'hr', stageLabel: 'Переоформление', allowedActions: ['complete_revision'] }];
    await page.evaluate(({ id, theme }) => localStorage.setItem(`yuksalish:color-theme:${id}`, theme), { id: data.user.id, theme: config.theme });
    await page.getByRole('textbox', { name: /Логин/ }).fill('qa-user');
    await page.getByLabel(/Пароль/).fill('qa-only-password');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await page.locator('.app-shell').waitFor();
    const nav = async label => {
      let button = page.getByRole('button', { name: label, exact: true }).first();
      if (!await button.count()) {
        const menu = page.locator('button[aria-label="Открыть меню"]');
        if (await menu.count()) { await menu.click(); await until(async () => await menu.getAttribute('aria-expanded') === 'true'); }
      }
      if (!await button.count()) {
        const more = page.getByRole('button', { name: /^Ещё/ }).first();
        if (await more.count()) await more.evaluate(node => node.click());
        button = page.getByRole('button', { name: label, exact: true }).first();
      }
      try {
        await button.evaluate(node => node.click());
        const menu = page.locator('button[aria-label="Открыть меню"]');
        if (await menu.count()) await until(async () => await menu.getAttribute('aria-expanded') === 'false');
        const targetView = { 'Задачи': '.tasks-view', 'Заявки на оплату': '.approvals-view', 'Поездки': '.trips-view' }[label];
        if (targetView) await page.locator(targetView).waitFor({ state: 'visible' });
      }
      catch (error) { await page.screenshot({ path: path.join(output, `navigation-error-${config.width}.png`) }); console.error('NAV', await page.locator('button').evaluateAll(nodes => nodes.map(node => [node.textContent, node.getAttribute('aria-label')]))); console.error('UNHANDLED', [...unhandled]); throw error; }
    };
    for (const [kind, label, rootSelector] of [['payments', 'Заявки на оплату', '.approvals-view'], ['trips', 'Поездки', '.trips-view']]) {
      await nav(label);
      const root = page.locator(rootSelector); await root.waitFor();
      await page.evaluate(() => document.fonts.ready);
      await delay(150);
      await page.screenshot({ path: path.join(output, `${kind}-${config.theme}-${config.width}-board.png`) });
      if (before) { results.push({ kind, ...config, baseline: true, pageErrors: pageErrors.length }); continue; }
      if (kind === 'payments') assert.equal(await root.locator('.approval-column.column-end').count(), 0);
      await root.getByRole('button', { name: /^Выполненные/ }).click();
      const rows = root.locator('[data-archive-record]'), rail = root.locator('.windowed-archive-scroll');
      await until(async () => await rows.count() === 15);
      assert.equal(await root.locator('.approval-kanban').count(), 0);
      if (config.width <= 390) {
        const rowGeometry = await rail.evaluate(node => {
          const railRect = node.getBoundingClientRect();
          return [...node.querySelectorAll('[data-archive-record] > button')].map(row => {
            const rect = row.getBoundingClientRect(), style = getComputedStyle(row);
            return { width: rect.width, right: rect.right, railRight: railRect.right, railWidth: node.clientWidth,
              border: Math.max(...['Top', 'Right', 'Bottom', 'Left'].map(side => parseFloat(style[`border${side}Width`]) || 0)) };
          });
        });
        assert(rowGeometry.length === 15 && rowGeometry.every(row => row.right <= row.railRight + 1 && row.width <= row.railWidth + 1 && row.border === 0), `${kind} row geometry ${JSON.stringify(rowGeometry.find(row => row.right > row.railRight + 1 || row.width > row.railWidth + 1 || row.border))}`);
      }
      await page.screenshot({ path: path.join(output, `${kind}-${config.theme}-${config.width}-archive.png`) });
      await root.getByRole('button', { name: 'Следующие 15', exact: true }).evaluate(button => button.click());
      await until(async () => await rows.count() === 30);
      const anchorCheck = async (direction, offset) => {
        let unlock; const promise = new Promise(resolve => { unlock = resolve; });
        held = { kind, status: 'completed', offset, promise }; releaseHeld = unlock;
        const previousRequests = requests.length;
        await rail.hover();
        const requested = () => requests.slice(previousRequests).some(item => item.kind === kind && item.offset === offset);
        // Mobile cards can be much taller than the rail; keep using real wheel input
        // until the edge triggers the held request, with a finite guard for failures.
        for (let step = 0; step < 40 && !requested(); step++) {
          await page.mouse.wheel(0, direction === 'next' ? 900 : -900);
          await delay(40);
        }
        try { await until(requested); }
        catch (error) {
          console.error('WHEEL_DIAGNOSTIC', kind, direction, config, await rail.evaluate(node => {
            const rect = node.getBoundingClientRect();
            return { top: rect.top, bottom: rect.bottom, height: rect.height, clientHeight: node.clientHeight, scrollHeight: node.scrollHeight, scrollTop: node.scrollTop,
              overflowY: getComputedStyle(node).overflowY, viewportHeight: innerHeight, pageScrollY: scrollY };
          }));
          await page.screenshot({ path: path.join(output, `${kind}-${config.theme}-${config.width}-wheel-error.png`) });
          throw error;
        }
        const anchor = await firstVisible(rail);
        unlock(); releaseHeld = undefined;
        const expected = `${kind === 'payments' ? 'pay' : 'trip'}-done-${direction === 'next' ? 15 : 0}`;
        await until(async () => await rows.first().getAttribute('data-archive-record') === expected);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const position = await rail.locator(`[data-archive-record="${anchor.id}"]`).evaluate(node => node.getBoundingClientRect().top);
        assert(Math.abs(position - anchor.top) <= 2, `Scroll anchor moved ${position - anchor.top}px`);
        assert.equal(await rows.count(), 30);
      };
      await anchorCheck('next', 30); await anchorCheck('previous', 0);
      await root.getByRole('button', { name: /^Отменённые/ }).click();
      const cancelledSize = Math.min(15, counts(kind === 'payments' ? data.requests : data.tripRequests, kind).cancelled);
      await until(async () => await rows.count() === cancelledSize);
      assert((await rows.first().getAttribute('data-archive-record')).includes('cancel'));
      await nav('Задачи'); await nav(label); await root.getByRole('button', { name: /^Выполненные/ }).click();
      await until(async () => await rows.count() === 15);
      const bounds = await root.evaluate(node => ({ documentOverflow: document.documentElement.scrollWidth - innerWidth, overflow: node.scrollWidth - node.clientWidth }));
      if (bounds.documentOverflow > 1 || bounds.overflow > 1) {
        await page.screenshot({ path: path.join(output, `${kind}-${config.theme}-${config.width}-overflow.png`) });
        console.error('OVERFLOW', kind, await root.evaluate(node => {
          const right = node.getBoundingClientRect().right;
          return [...node.querySelectorAll('*')].filter(item => item.getBoundingClientRect().right > right + 1)
            .slice(0, 10).map(item => ({ tag: item.tagName, class: item.className, width: item.getBoundingClientRect().width, right: item.getBoundingClientRect().right, style: getComputedStyle(item).gridTemplateColumns }));
        }));
      }
      assert(bounds.documentOverflow <= 1 && bounds.overflow <= 1, `${kind} ${JSON.stringify(bounds)}`);
      assert(await page.evaluate(() => window.__archivePeakRows) <= 30);
      results.push({ kind, ...config, ...bounds, initial: 15, maximum: 30, anchors: true, reset: true, requests: requests.filter(item => item.kind === kind) });
    }
    assert.deepEqual(pageErrors, []);
    console.log('UNHANDLED', [...unhandled]);
    await context.close();
  } } finally { await browser.close(); }
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ phase: before ? 'before' : 'after', configurations: configurations.length, scenarios: results.length, output }));
})().catch(error => { console.error(error); process.exitCode = 1; });
