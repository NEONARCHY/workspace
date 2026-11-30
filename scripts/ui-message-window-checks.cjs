const assert = require('node:assert/strict');
const path = require('node:path');
const wait = async (page, predicate, message) => {
  for (let attempt = 0; attempt < 80; attempt++) { if (await predicate()) return; await page.waitForTimeout(100); }
  assert.fail(typeof message === 'function' ? await message() : message);
};

async function scrollHistory(page, pane, direction, boundary, fixture, round) {
  const previous = await boundary();
  const older = direction === 'older';
  await pane.evaluate((node, atTop) => node.scrollTo({ top: atTop ? 0 : node.scrollHeight, behavior: 'instant' }), older);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // Some compact layouts land directly on the edge after anchor restoration.
  // A wheel gesture there expresses intent even when scrollTop cannot change.
  if (await boundary() === previous && await pane.getAttribute('aria-busy') !== 'true') {
    await pane.hover();
    await page.mouse.wheel(0, older ? -160 : 160);
  }
  await wait(page, async () => {
    const current = await boundary();
    return older ? current < previous : current > previous;
  }, async () => {
    const scroll = await pane.evaluate(node => ({ top: node.scrollTop, height: node.clientHeight, extent: node.scrollHeight, busy: node.getAttribute('aria-busy') }));
    return `Scroll loads ${direction} history, round ${round}: ${JSON.stringify({ previous, scroll, requests: fixture.requests.slice(-2) })}`;
  });
}

module.exports = async (page, { phase, width, theme, output, fixture }) => {
  page.setDefaultTimeout(30000);
  await page.locator('.chat-list .chat-row').filter({ hasText: 'Команда региональных программ' }).click();
  const pane = page.locator('.message-scroll:visible').first();
  await pane.waitFor();
  const rows = () => pane.locator('[data-message-id]').count();
  await wait(page, async () => await rows() > 0, 'initial messages appear');
  await page.screenshot({ path: path.join(output, phase, `messenger-${theme}-${width}.png`) });
  const initial = await rows();
  if (phase === 'before') { assert.equal(initial, 1000); return { initial, bootstrapMessages: 2000 }; }
  assert.equal(initial, 15, 'initial history has one page');
  const sizes = [initial];
  const oldest = () => pane.locator('[data-message-id]').first().getAttribute('data-message-id');
  const latest = () => pane.locator('[data-message-id]').last().getAttribute('data-message-id');
  for (let round = 0; round < 8; round++) {
    await scrollHistory(page, pane, 'older', oldest, fixture, round + 1);
    sizes.push(await rows());
  }
  const oldRange = [await oldest(), await latest()];
  for (let round = 0; round < 3; round++) {
    await scrollHistory(page, pane, 'newer', latest, fixture, round + 1);
    sizes.push(await rows());
  }
  await page.screenshot({ path: path.join(output, phase, `history-${theme}-${width}.png`) });
  fixture.failNext = true;
  const beforeError = await oldest();
  await pane.getByRole('button', { name: 'Загрузить более ранние сообщения', exact: true }).click({ force: true });
  await page.getByText('Не удалось загрузить сообщения', { exact: true }).waitFor();
  assert.equal(await oldest(), beforeError, 'failed fetch preserves history');
  const requestCount = fixture.requests.length;
  await page.waitForTimeout(400);
  assert.equal(fixture.requests.length, requestCount, 'a failed page does not retry in a loop');
  fixture.failNext = false;
  await page.getByRole('button', { name: 'Повторить загрузку', exact: true }).click();
  await wait(page, async () => await oldest() !== beforeError, 'explicit retry loads the page');
  sizes.push(await rows());

  await page.locator('.pinned-message-preview').click();
  await page.locator(`[data-message-id="${fixture.chatId}-0800"]`).waitFor();
  sizes.push(await rows());
  const pins = page.locator('.pinned-message-trigger');
  await pins.click();
  await page.locator('.pinned-history-header').waitFor();
  await wait(page, async () => await rows() === 3, 'pinned history is loaded separately');
  await pane.locator('[data-message-id]').first().click({ button: 'right' });
  await page.locator('.message-context-menu').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Вернуться к переписке', exact: true }).click();

  // The search control uses the same stable accessible name in all layouts.
  const search = page.getByRole('textbox', { name: 'Поиск в переписке', exact: true });
  if (!await search.isVisible()) {
    await page.getByRole('button', { name: 'Действия переписки', exact: true }).click();
    await page.getByRole('button', { name: 'Поиск в переписке', exact: true }).click();
  }
  await search.fill('Искомый старый результат');
  await wait(page, async () => await rows() === 1 && (await pane.innerText()).includes('Искомый старый результат'), 'search reaches older history without loading it all');
  await search.fill('');
  await wait(page, async () => await rows() === 15, 'clearing search resets to one page');

  const newestBeforeSend = await latest();
  for (let round = 1; round <= 2; round++) await scrollHistory(page, pane, 'older', oldest, fixture, round);
  assert((await latest()) < newestBeforeSend, 'sending starts from history with newer messages outside the window');
  await pane.getByRole('button', { name: 'Загрузить более новые сообщения', exact: true }).waitFor();
  sizes.push(await rows());
  const composer = page.getByRole('textbox', { name: 'Новое сообщение', exact: true });
  const sentText = 'Тестовое сообщение из старой части переписки';
  const previousRequests = fixture.requests.length;
  await composer.fill(sentText);
  await composer.press('Enter');
  await wait(page, () => fixture.sent.length === 1, 'text composer sends one synthetic message');
  const [sent] = fixture.sent;
  assert.equal(sent.body, sentText);
  await wait(page, () => fixture.requests.slice(previousRequests).some(request =>
    request.chatId === fixture.chatId && request.lastAcceptedMessageId === sent.id
    && !request.before && !request.after && !request.around && !request.query && !request.pinned && !request.own),
  'a successful send from old history requests the latest page');
  const sentMessage = pane.locator(`[data-message-id="${sent.id}"]`);
  await sentMessage.waitFor();
  assert.equal(await latest(), sent.id, 'the acknowledged message is last in the latest window');
  await wait(page, () => sentMessage.evaluate(node => {
    const message = node.getBoundingClientRect();
    const viewport = node.closest('.message-scroll').getBoundingClientRect();
    return message.top >= viewport.top && message.bottom <= viewport.bottom + 1;
  }), 'the acknowledged message is visible in the scroll pane');
  sizes.push(await rows());

  const maxRendered = Math.max(...sizes);
  const requestLimit = Math.max(...fixture.requests.map(request => request.limit));
  const unopenedRequests = fixture.requests.filter(request => request.chatId === fixture.unopenedId).length;
  assert(maxRendered <= 30, 'at most thirty message rows remain');
  assert(requestLimit <= 15, 'every request is capped at fifteen');
  assert.equal(unopenedRequests, 0, 'unopened chat history is never requested');
  assert(fixture.bootstrap.length && fixture.bootstrap.every(value => value === 'false'), 'App requests a history-free bootstrap');
  assert(await pane.evaluate(node => Number(node.dataset.messageWindowSize) <= 30), 'retained state is bounded');
  const home = page.getByRole('button', { name: 'Главная', exact: true });
  if (!await home.isVisible()) await page.getByRole('button', { name: 'Открыть меню', exact: true }).click();
  await home.click();
  await page.locator('.personal-home').waitFor();
  const retained = () => page.locator('[data-message-window-size]').evaluateAll(nodes => nodes.reduce((total, node) => total + Number(node.dataset.messageWindowSize), 0));
  await wait(page, async () => await retained() === 0, 'hidden messenger releases message history');
  return { initial, maxRendered, requests: fixture.requests.length, requestLimit, oldRange, unopenedRequests, ownSendJump: true,
    released: true, retainedAfterExit: await retained() };
};
