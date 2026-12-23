const assert = require('node:assert/strict');

const closeTo = (actual, expected, message) => assert(Math.abs(actual - expected) <= 1,
  `${message}: ${actual} vs ${expected}`);
const bottom = box => box.y + box.height;
const centerY = box => box.y + box.height / 2;

function assertSingleRow(boxes, message) {
  assert(boxes.length > 1 && boxes.every(Boolean), `${message}: all controls rendered`);
  for (const [index, box] of boxes.entries()) {
    closeTo(box.y, boxes[0].y, `${message}: same top`);
    closeTo(box.height, boxes[0].height, `${message}: same height`);
    if (index > 0) assert(box.x >= boxes[index - 1].x + boxes[index - 1].width - 1, `${message}: controls do not overlap`);
  }
}

module.exports = async (page, section, { width, geometry }) => {
  const root = page.locator(section.root).first();
  assert(geometry.pageOverflow <= 1, 'calendar fits the page');
  const surfaces = await root.locator('.calendar-day:not(.selected)').first().evaluate(node => {
    const s = getComputedStyle(node), board = getComputedStyle(node.closest('.calendar-board'));
    return { fill: s.backgroundColor, board: board.backgroundColor, radius: parseFloat(s.borderRadius), border: s.borderTopWidth };
  });
  assert.notEqual(surfaces.fill, surfaces.board, 'days have separate surfaces');
  assert.notEqual(surfaces.fill, 'rgba(0, 0, 0, 0)', 'day surface is visible');
  assert(surfaces.radius >= 8, 'day corners are rounded');
  assert.equal(surfaces.border, '0px', 'day uses a fill rather than a decorative frame');
  if (section.id === 'tasks') {
    const hero = await root.locator('.ws-section-header').boundingBox();
    const calendar = await root.locator('.task-calendar-embedded').boundingBox();
    assert(calendar.y - hero.y - hero.height >= 8, 'space below the task header');
    const board = await root.locator('.calendar-board').boundingBox();
    const side = await root.locator('.calendar-side').boundingBox();
    assert((side.x >= board.x + board.width ? side.x - board.x - board.width : side.y - board.y - board.height) >= 11.5, 'calendar and agenda have a twelve-pixel gap: ' + JSON.stringify({ width, board, side }));
    if (width <= 900) assert(board.height <= 561, 'compact month stays bounded');
    const tabs = page.locator('.task-domain-tabs .fui-Tab');
    assertSingleRow(await Promise.all((await tabs.all()).map(tab => tab.boundingBox())), 'task and letter tabs');
    const monthControls = root.locator('.task-view-navigation .calendar-month-navigation');
    const months = await Promise.all((await monthControls.getByRole('button').all()).map(button => button.boundingBox()));
    assertSingleRow(months, 'task calendar month controls');
    const actions = await root.locator('.ws-section-header .task-toolbar-actions').boundingBox();
    assert(actions && months[0].y >= bottom(actions) - 1, 'calendar controls stay below the primary actions');
    if (width >= 1024) {
      const modes = await root.locator('.task-view-navigation .view-switch').boundingBox();
      const navigation = await monthControls.boundingBox();
      assert(modes && navigation && navigation.x >= modes.x + modes.width - 1, 'desktop modes and month controls share the lower row');
      closeTo(centerY(modes), centerY(navigation), 'desktop calendar navigation aligns with view modes');
    }
    await tabs.first().focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    const focus = await tabs.first().evaluate(node => {
      const style = getComputedStyle(node);
      return { width: parseFloat(style.outlineWidth), style: style.outlineStyle, color: style.outlineColor,
        link: style.getPropertyValue('--ws-link').trim(), focusVisible: node.matches(':focus-visible'),
        focused: node === document.activeElement, tabMode: document.documentElement.hasAttribute('data-workspace-tab-focus') };
    });
    assert(focus.focused && focus.tabMode && focus.width >= 2 && focus.style !== 'none' && focus.color !== 'rgba(0, 0, 0, 0)',
      'task tabs retain a visible keyboard focus indicator: ' + JSON.stringify(focus));
  } else if (!await root.locator('.calendar-agenda-stream').isVisible()) {
    await root.locator('.calendar-day.selected').click();
  }
  const stream = page.locator('.calendar-agenda-stream:visible');
  const heading = page.locator('.calendar-side-heading:visible').first();
  assert.equal(await heading.evaluate(node => getComputedStyle(node).borderBottomWidth), '0px', 'no divider above the first agenda event');
  const cards = stream.locator('.calendar-agenda-card');
  await page.waitForFunction(() => document.querySelector('.calendar-agenda-stream')?.querySelectorAll('.calendar-agenda-card').length === 10);
  assert.equal(await cards.count(), 10, 'first batch contains ten records');
  await stream.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await page.waitForFunction(() => document.querySelector('.calendar-agenda-stream')?.querySelectorAll('.calendar-agenda-card').length === 20);
  assert.equal(await cards.count(), 20, 'scroll reveals the next ten records');
  await page.keyboard.press('Tab'); await stream.focus();
  assert.equal(await stream.evaluate(node => getComputedStyle(node).outlineWidth), '2px', 'keyboard scroll rail remains visible');
  if (section.id === 'calendar' && width <= 720) {
    await page.getByRole('button', { name: 'Закрыть расписание', exact: true }).click();
    await page.getByRole('dialog', { name: 'Расписание выбранного дня' }).waitFor({ state: 'hidden' });
    await root.locator('.calendar-day.selected').click();
    await page.waitForFunction(() => document.querySelector('.calendar-agenda-stream')?.querySelectorAll('.calendar-agenda-card').length === 10);
  }
  await page.emulateMedia({ forcedColors: 'active' });
  assert.equal(await root.locator('.calendar-day.selected').evaluate(node => getComputedStyle(node).outlineWidth), '2px', 'high contrast selection remains visible');
  await page.emulateMedia({ forcedColors: 'none' });
};

module.exports.checkTaskHeaderLayout = async (page, { width, captureLetters }) => {
  const workspace = page.locator('.task-domain-workspace');
  const tabList = workspace.getByRole('tablist', { name: 'Разделы задач', exact: true });
  const taskTab = tabList.getByRole('tab', { name: 'Задачи', exact: true });
  const letterTab = tabList.getByRole('tab', { name: /^Мои письма/ });
  const root = workspace.locator('.tasks-view:visible');
  const header = root.locator('.ws-section-header');
  const tabListNode = await tabList.elementHandle();
  assert(tabListNode, 'task tabs are available');
  try {
    const nav = await tabList.boundingBox(), hero = await header.boundingBox();
    assert(nav && hero && bottom(nav) <= hero.y + 1, 'domain tabs sit above the task header');
    const structure = await tabList.evaluate(node => ({
      first: node.parentElement.matches('.task-domain-workspace') && node.parentElement.firstElementChild === node,
      background: getComputedStyle(node).backgroundColor,
    }));
    assert(structure.first, 'domain tabs are a permanent outer sibling of the content panels');
    assert.equal(structure.background, 'rgba(0, 0, 0, 0)', 'outer tabs use the incoming registry surface');
    const tabBoxes = await Promise.all([taskTab, letterTab].map(tab => tab.boundingBox()));
    assertSingleRow(tabBoxes, 'domain tabs');
    assert.equal(await taskTab.getAttribute('aria-selected'), 'true');

    const actionRow = header.locator('.task-toolbar-actions');
    const actionNames = ['Запросы', 'Импорт запросов', 'Новая задача'];
    const actions = await Promise.all(actionNames.map(name => actionRow.getByRole('button', { name, exact: true }).boundingBox()));
    assertSingleRow(actions, 'task header actions');
    const mobileMode = header.getByRole('combobox', { name: 'Вид задач', exact: true });
    const mobile = await mobileMode.isVisible();
    if (width <= 390) assert(mobile, 'phone uses a compact view selector');
    const compactTargets = await page.evaluate(() => matchMedia('(max-width: 1023px), (max-width: 1366px) and (any-pointer: coarse)').matches);
    closeTo(actions[0].height, compactTargets ? 44 : 36, 'task action target height');
    if (mobile) {
      assert(tabBoxes.every(box => box.height >= 43), 'phone domain tabs retain 44px targets');
      const mode = await mobileMode.boundingBox();
      assert(mode && mode.x + mode.width <= actions[0].x + 1, 'phone view selector is to the left of actions');
      closeTo(centerY(mode), centerY(actions[0]), 'phone view selector and actions share a row');
    } else {
      const title = await header.getByRole('heading', { name: 'Задачи', exact: true }).boundingBox();
      assert(title && title.x + title.width <= actions[0].x + 1, 'title precedes desktop actions');
      closeTo(centerY(title), centerY(actions[0]), 'title and desktop actions align vertically');
      const modes = header.locator('.task-view-navigation .view-switch');
      const modeBoxes = await Promise.all((await modes.getByRole('button').all()).map(button => button.boundingBox()));
      assertSingleRow(modeBoxes, 'desktop view modes');
      assert(modeBoxes[0].y >= bottom(actions[0]) - 1, 'desktop view modes use the second row');
    }
    assert(await header.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'task header fits without horizontal overflow');
    assert(actions.at(-1).x + actions.at(-1).width <= hero.x + hero.width + 1, 'last action fits inside the header');

    await page.keyboard.press('Tab');
    await taskTab.focus();
    const personal = page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname.endsWith('/incoming-documents') && url.searchParams.get('personal') === 'true';
    });
    await page.keyboard.press('ArrowRight');
    assert(await letterTab.evaluate(node => node === document.activeElement), 'ArrowRight focuses the letters tab');
    await page.keyboard.press('Enter');
    await personal;
    const letters = workspace.locator('.incoming-documents:visible');
    await letters.getByRole('heading', { name: 'Мои письма', exact: true }).waitFor();
    assert.equal(await letterTab.getAttribute('aria-selected'), 'true');
    assert(await tabListNode.evaluate(node => node.isConnected && node === document.querySelector('.task-domain-tabs')), 'switching to letters keeps the same tab list');
    const row = letters.locator('.incoming-document-row').first();
    await row.click();
    await letters.locator('.incoming-document-card').waitFor();
    await captureLetters();

    await letterTab.focus();
    await page.keyboard.press('ArrowLeft');
    assert(await taskTab.evaluate(node => node === document.activeElement), 'ArrowLeft focuses tasks');
    await page.keyboard.press('Enter');
    await root.locator('.task-records').waitFor();
    assert.equal(await taskTab.getAttribute('aria-selected'), 'true');
    assert(await taskTab.evaluate(node => node === document.activeElement), 'returning to tasks restores tab focus');
    assert(await tabListNode.evaluate(node => node.isConnected && node === document.querySelector('.task-domain-tabs')), 'returning retains the same tab list');
    return { mobile, tabBoxes, actions, letterOpened: true, returnedToTaskList: true };
  } finally {
    await tabListNode.dispose();
  }
};
