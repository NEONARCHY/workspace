// Node 24 QA only. All API traffic is intercepted; no live Workspace is contacted.
const {chromium} = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const {projectPortfolioFixture} = require('../apps/desktop/src/renderer/test-fixtures/project-portfolio.ts');

async function main() {
  const output = path.resolve('tmp/project-overview-smoke');
  await fs.mkdir(output, {recursive: true});
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  const errors = [], checks = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = () => {
    const data = projectPortfolioFixture(Date.now());
    return {...data, items: [...data.items, ...Array.from({length: 7}, (_, index) => ({...data.items[0],
      id: `overdue-extra-${index}`, title: `Просроченная работа ${index + 2}`, dueAt: new Date(Date.now() - (index + 2) * 86400000).toISOString(),
    }))]};
  };
  let hub = fixture();
  let failRead = false;
  let budgetWrites = 0;
  const budget = project => ({projectId: project.id, articles: [], actualByCurrency: [], remainingProjectAmount: String(project.budget),
    plan: {budget: project.budget, currency: project.currency}, canEditPlan: project.managerUserId === 'portfolio-person-0', changes: []});
  await page.route('**/api/v1/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === '/api/v1/project-hub' && request.method() === 'GET') {
      if (failRead) return route.fulfill({status: 503, json: {detail: 'Синтетическая ошибка обновления'}});
      return route.fulfill({json: hub});
    }
    const match = url.pathname.match(/^\/api\/v1\/project-hub\/projects\/([^/]+)\/budget$/);
    const project = match ? hub.projects.find(row => row.id === match[1]) : undefined;
    if (project && request.method() === 'GET') return route.fulfill({json: budget(project)});
    if (project && request.method() === 'PATCH') {
      const payload = request.postDataJSON();
      assert.equal(project.managerUserId, 'portfolio-person-0');
      assert.deepEqual(payload.expected, {budget: project.budget, currency: project.currency});
      hub = {...hub, projects: hub.projects.map(row => row.id === project.id ? {...row, budget: payload.budget, currency: payload.currency} : row)};
      budgetWrites += 1;
      return route.fulfill({json: budget(hub.projects.find(row => row.id === project.id))});
    }
    assert.equal(request.method(), 'GET', `Unexpected mutation: ${request.method()} ${url.pathname}`);
    return route.fulfill({status: 404, json: {detail: 'No synthetic route'}});
  });
  async function audit(root = '.project-portfolio') {
    const result = await page.evaluate(async selector => axe.run(document.querySelector(selector), {runOnly: {type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']}}), root);
    assert.deepEqual(result.violations.map(issue => ({id: issue.id, targets: issue.nodes.map(node => node.target)})), []);
  }
  async function openOverview() {
    const button = page.getByRole('button', {name: 'Обзор проектов', exact: true});
    await button.click();
    await page.getByRole('heading', {name: 'Вся картина. Следующий шаг.'}).waitFor();
  }
  try {
    for (const theme of ['light', 'dark']) {
      for (const [width, height] of [[1440, 1000], [1024, 768], [640, 480], [512, 384]]) {
        hub = fixture();
        await page.setViewportSize({width, height});
        await page.goto(`http://127.0.0.1:5181/qa/project-overview/?theme=${theme}`, {waitUntil: 'networkidle'});
        await openOverview();
        await page.addScriptTag({path: require.resolve('axe-core/axe.min.js')});
        await audit();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Page must not overflow horizontally');
        assert(await page.locator('.project-portfolio-metric, .project-portfolio-panel, .project-portfolio-budget, .project-portfolio-project').evaluateAll(elements => elements.every(element => {
          const css = getComputedStyle(element); return css.borderTopWidth === '0px' && !css.boxShadow.includes('inset');
        })), 'Overview surfaces must be borderless');
        await page.screenshot({path: path.join(output, `overview-${theme}-${width}.png`)});
        const active = page.getByRole('button', {name: /^Активные/});
        await active.focus(); await page.keyboard.press('Enter');
        const register = page.getByRole('region', {name: 'Проекты портфеля'});
        assert.equal(await register.getByRole('article').count(), 4);
        const search = page.getByRole('searchbox', {name: 'Поиск в обзоре проектов'});
        await search.fill('WS-2');
        assert.equal(await register.getByRole('article').count(), 1);
        await register.screenshot({path: path.join(output, `register-${theme}-${width}.png`)});
        await audit();
        await register.getByRole('button', {name: 'Открыть проект: Молодёжное лидерство'}).click();
        await page.getByRole('heading', {name: 'Молодёжное лидерство', exact: true}).waitFor();
        await openOverview();
        assert.equal(await search.inputValue(), 'WS-2');
        await page.getByRole('button', {name: 'Сбросить фильтры'}).click();
        const overdueProject = register.getByRole('article').filter({has: page.getByRole('button', {name: 'Открыть проект: Развитие региональных инициатив'})});
        const overdueSummary = overdueProject.locator('summary').filter({hasText: 'Просрочено работ: 8'});
        await overdueSummary.focus(); await page.keyboard.press('Enter');
        const overdueWork = overdueProject.getByRole('button', {name: 'Открыть работу: Согласовать региональный план'});
        await overdueWork.waitFor();
        const overdueList = overdueProject.getByRole('list', {name: 'Просрочено работ: Развитие региональных инициатив'});
        assert.equal(await overdueList.getByRole('listitem').count(), 8);
        await overdueWork.focus();
        assert(await overdueList.evaluate(element => element.scrollHeight > element.clientHeight && element.scrollTop > 0), 'Long overdue lists scroll internally to the focused work');
        assert((await overdueProject.textContent()).includes('Тестовый Умид'));
        await overdueProject.screenshot({path: path.join(output, `overdue-${theme}-${width}.png`)});
        await audit();
        await overdueWork.click();
        const detail = page.getByRole('complementary', {name: 'Карточка проектной работы'});
        await detail.getByRole('heading', {name: 'Согласовать региональный план', exact: true}).waitFor();
        assert(await detail.evaluate(element => document.activeElement === element), 'Work detail must receive keyboard focus');
        await openOverview();
        await page.getByRole('button', {name: 'Бюджет проекта: Развитие региональных инициатив'}).click();
        const dialog = page.getByRole('dialog', {name: 'Бюджет и расходы · Развитие региональных инициатив'});
        await dialog.getByRole('button', {name: 'Изменить бюджет', exact: true}).click();
        await dialog.getByRole('textbox', {name: 'Новая сумма бюджета'}).fill('260000000');
        const save = dialog.getByRole('button', {name: 'Сохранить бюджет', exact: true});
        await save.scrollIntoViewIfNeeded();
        assert(await save.isVisible(), 'Budget save must be reachable');
        await save.evaluate(async element => { await Promise.all(element.getAnimations({subtree: true}).map(animation => animation.finished.catch(() => undefined))); });
        await audit('[role="dialog"]');
        await save.click();
        await dialog.getByRole('button', {name: 'Изменить бюджет', exact: true}).waitFor();
        await dialog.getByRole('button', {name: 'Закрыть', exact: true}).click();
        await dialog.waitFor({state: 'hidden'});
        await register.getByText(/^260\s000\s000 UZS$/).waitFor();
        await page.getByRole('button', {name: 'Руководит проектами: Тестовый Бехруз'}).click();
        assert.equal(await register.getByRole('article').count(), 2);
        checks.push(`${theme} ${width}x${height}: axe AA, keyboard, filters, preserved context, work focus, budget save and immediate totals, no overflow or decorative borders`);
      }
    }
    // Loading/empty/error/retry remain useful after the overview is already open.
    failRead = true;
    await page.getByRole('button', {name: 'Обновить', exact: true}).click();
    await page.getByRole('alert').filter({hasText: 'Синтетическая ошибка обновления'}).waitFor();
    failRead = false; hub = {projects: [], workstreams: [], items: [], requests: []};
    await page.getByRole('button', {name: 'Обновить', exact: true}).click();
    await page.getByText('Проектов пока нет. Создайте первый проект — он появится в обзоре.', {exact: true}).waitFor();
    await page.screenshot({path: path.join(output, 'empty.png')});
    assert.deepEqual(errors, []);
    assert.equal(budgetWrites, 8);
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({checks, budgetWrites, errors}, null, 2));
    console.log(JSON.stringify({checks, budgetWrites, output}));
  } catch (error) { await page.screenshot({path: path.join(output, 'failure.png')}); console.error(errors, await page.locator('.project-portfolio-project-facts dd').allTextContents()); throw error; }
  finally {await browser.close();}
}
main().catch(error => {console.error(error); process.exitCode = 1;});
