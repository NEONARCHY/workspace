const assert = require('node:assert/strict');
const path = require('node:path');

const lastName = 'Тестовый-36 Яков';

function extendFixture(efficiency) {
  const template = efficiency.employees[0];
  for (let index = 1; index <= 36; index += 1) {
    efficiency.employees.push({
      ...template,
      userId: `qa-efficiency-${index}`,
      name: `Яков Тестовый-${String(index).padStart(2, '0')}`,
      avatarVersion: null,
    });
  }
}

function measure(lastRow) {
  return lastRow.evaluate(row => {
    const bounds = row.getBoundingClientRect();
    let top = Math.max(0, bounds.top);
    let bottom = Math.min(innerHeight, bounds.bottom);
    const scrolls = {};
    for (let node = row.parentElement; node; node = node.parentElement) {
      const { overflowY } = getComputedStyle(node);
      if (['auto', 'scroll', 'hidden', 'clip'].includes(overflowY)) {
        const rect = node.getBoundingClientRect();
        top = Math.max(top, rect.top + node.clientTop);
        bottom = Math.min(bottom, rect.top + node.clientTop + node.clientHeight);
      }
      if (node.scrollHeight > node.clientHeight + 1) {
        scrolls[node.classList[0] || node.id || node.tagName] = {
          top: node.scrollTop, height: node.clientHeight, scrollHeight: node.scrollHeight, overflowY,
        };
      }
    }
    const surface = selector => {
      const node = document.querySelector(selector);
      const style = getComputedStyle(node);
      return {
        background: style.backgroundColor,
        image: style.backgroundImage,
        shadow: style.boxShadow,
        border: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
        radius: style.borderTopLeftRadius,
        padding: style.paddingTop,
        width: node.clientWidth, height: node.clientHeight,
      };
    };
    return {
      rowVisible: bottom - top >= 10,
      rowTop: Math.round(bounds.top),
      viewportOverflowX: document.documentElement.scrollWidth - innerWidth,
      scrolls,
      rail: surface('.eff-context-stack'),
      method: surface('.eff-method-card'),
      coverage: surface('.eff-coverage-card'),
    };
  });
}

async function wheel(page, dx, dy) {
  await page.mouse.wheel(dx, dy);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function check(page, { phase, width, theme, output }) {
  const capture = state => page.screenshot({ path: path.join(output, `${phase}-${theme}-${width}-${state}.png`) });
  await capture('initial');
  const rows = page.locator('.eff-table tbody tr');
  const lastRow = rows.last();
  await lastRow.waitFor({ state: 'attached' });
  const lastRowName = await lastRow.getAttribute('aria-label');
  assert.equal(lastRowName, `Открыть сводку: ${lastName}`, 'the fixture ends beyond the original employee list');
  const rowCount = await rows.count();
  const initial = await measure(lastRow);
  assert.equal(initial.rowVisible, false, 'fixture must extend beyond the viewport');

  const size = page.viewportSize();
  const view = await page.locator('.efficiency-view').boundingBox();
  assert.ok(view, 'efficiency view must have a pointer target');
  await page.mouse.move(Math.round(view.x + 6), Math.round(Math.min(size.height - 60, view.y + 130)));
  let afterWheel = initial;
  for (let index = 0; index < 7; index += 1) {
    await wheel(page, 0, 680);
    afterWheel = await measure(lastRow);
    const outer = afterWheel.scrolls['app-content'];
    if (afterWheel.rowVisible || (outer && outer.top + outer.height + 1 >= outer.scrollHeight) || (!outer && index >= 2)) break;
  }

  const table = page.locator('.eff-table-scroll');
  const tableBounds = await table.boundingBox();
  const tableTop = Math.max(tableBounds.y, 0);
  const tableBottom = Math.min(tableBounds.y + tableBounds.height, size.height);
  if (phase === 'after' && tableBottom - tableTop > 12) {
    await page.mouse.move(Math.round(tableBounds.x + tableBounds.width / 2), Math.round((tableTop + tableBottom) / 2));
    for (let index = 0; index < 8 && !afterWheel.rowVisible; index += 1) {
      await wheel(page, 0, 680);
      afterWheel = await measure(lastRow);
    }
  }
  await capture('after-wheel');
  if (phase === 'before') return { initial, afterWheel, lastRowName, rowCount };

  const detail = JSON.stringify({ initial, afterWheel });
  assert.ok(afterWheel.rowVisible, `real wheel can reach the last employee: ${detail}`);
  assert.ok(afterWheel.scrolls['app-content']?.top > (initial.scrolls['app-content']?.top ?? 0), detail);
  assert.ok(afterWheel.scrolls['eff-table-scroll']?.top > 0, detail);
  assert.ok(initial.viewportOverflowX <= 1 && afterWheel.viewportOverflowX <= 1, detail);
  assert.notEqual(initial.rail.background, 'rgba(0, 0, 0, 0)', detail);
  assert.equal(initial.rail.image, 'none', detail);
  assert.ok(parseFloat(initial.rail.radius) > 0 && parseFloat(initial.rail.padding) > 0, detail);
  if (theme === 'light') assert.equal(initial.rail.background, 'rgb(255, 255, 255)', detail);
  for (const panel of [initial.rail, initial.method, initial.coverage]) assert.deepEqual(panel.border, ['0px', '0px', '0px', '0px'], detail);
  for (const child of [initial.method, initial.coverage]) {
    assert.equal(child.background, 'rgba(0, 0, 0, 0)', detail);
    assert.equal(child.image, 'none', detail);
    assert.equal(child.shadow, 'none', detail);
  }

  const tableOverflow = await table.evaluate(node => node.scrollWidth - node.clientWidth);
  let tableScrollLeft = 0;
  if (tableOverflow > 1) {
    await wheel(page, 530, 0);
    tableScrollLeft = await table.evaluate(node => node.scrollLeft);
    assert.ok(tableScrollLeft > 0, 'horizontal wheel scrolls the table and stays inside the work area');
    await wheel(page, -530, 0);
  }
  await lastRow.press('Enter');
  await page.locator('.eff-table tbody tr:last-child.selected').waitFor();
  await page.getByRole('article', { name: `Сводка сотрудника: ${lastName}`, exact: true }).waitFor();
  await page.getByRole('button', { name: 'Открыть правила расчёта', exact: true }).click();
  const help = page.getByRole('dialog', { name: 'Как считается показатель', exact: true });
  await help.waitFor();
  await page.keyboard.press('Escape');
  await help.waitFor({ state: 'hidden' });
  return { initial, afterWheel, lastRowName, rowCount, tableOverflow, tableScrollLeft, lastEmployeeSelected: true, helpClosedWithEscape: true };
}

module.exports = { check, extendFixture };
