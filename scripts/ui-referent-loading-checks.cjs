const assert = require('node:assert/strict');
const path = require('node:path');

function createRegistryGate() {
  let next;
  return {
    hold(participation) {
      assert(!next, 'only one registry request can be armed');
      let notify, release;
      let observed = false;
      const started = new Promise(resolve => { notify = resolve; });
      const pending = new Promise(resolve => { release = resolve; });
      next = { participation, notify: () => { observed = true; notify(); }, pending };
      return { started, release, observed: () => observed };
    },
    async intercept(participation) {
      if (next?.participation !== participation) return undefined;
      const request = next;
      next = undefined;
      request.notify();
      return request.pending;
    },
  };
}

async function check(page, { phase, width, theme, output, registryGate }) {
  const root = page.locator('.ai-referent-outgoing-page');
  const group = root.getByRole('group', { name: 'Участие в исходящих письмах' });
  const skeleton = root.locator('.ws-loading-skeleton[aria-label="Загружаем письма"]');
  const rows = root.locator('button.ai-referent-row');
  const count = root.locator('.ai-referent-list-count');
  const empty = root.locator('.ai-referent-empty');
  const error = root.getByRole('alert');
  const pending = [];
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await group.getByRole('button', { name: 'Мои', exact: true }).getAttribute('aria-pressed'), 'true');

  const screenshot = suffix => page.screenshot({ path: path.join(output, phase, `${suffix}-${theme}-${width}.png`) });
  const measure = () => skeleton.evaluate(node => {
    const layout = node.querySelector('.ws-skeleton-layout');
    const viewport = node.matches('.ai-referent-list') ? node : node.querySelector('.ai-referent-list');
    const row = layout.querySelector('.ai-referent-row');
    const range = viewport.getBoundingClientRect();
    const visibleRows = [...layout.querySelectorAll('.ai-referent-row')].filter(item => {
      const box = item.getBoundingClientRect();
      return Math.min(box.bottom, range.bottom) - Math.max(box.top, range.top) > Math.min(32, box.height / 2);
    }).length;
    const shine = getComputedStyle(layout.querySelector('.ws-skeleton-block'), '::after');
    return { height: viewport.clientHeight, scrollHeight: viewport.scrollHeight, rowHeight: row.clientHeight, visibleRows,
      visible: getComputedStyle(layout).visibility === 'visible', deferred: node.hasAttribute('data-skeleton-deferred'),
      animation: shine.animationName, shimmerDisplay: shine.display };
  });

  const change = async (participation, outcome, reduced = false) => {
    const name = participation === 'all' ? 'Все' : 'Мои';
    const control = group.getByRole('button', { name, exact: true });
    const read = registryGate.hold(participation);
    let immediate;
    if (phase === 'before') {
      await control.click();
      await skeleton.waitFor();
      immediate = await measure();
    } else {
      // Freeze the browser timer so the placeholder can be checked before the 250ms request debounce.
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
      await control.dispatchEvent('click');
      await page.clock.runFor(16);
      await skeleton.waitFor();
      immediate = await measure();
      assert(!read.observed(), 'request debounce is still pending when the placeholder is painted');
      assert(!immediate.deferred && immediate.visible, 'the placeholder is shown without a 250ms visual delay');
      assert.match(await count.innerText(), /загружаем письма/i, 'pending count is a loading label');
      assert.equal(await rows.count(), 0, 'previous scope rows are cleared immediately');
      assert.equal(await empty.count(), 0, 'pending is not an empty result');
      assert.equal(await error.count(), 0, 'the previous error is cleared before the next read');
      await page.clock.runFor(250);
      await page.clock.resume();
    }
    await read.started;
    if (phase === 'before') await page.waitForTimeout(300);
    const measured = await measure();
    if (phase === 'before') assert(measured.height <= 15 && measured.visibleRows === 0, 'the old nested viewport clips every row');
    else {
      assert(measured.height > 150 && measured.visibleRows >= 1, 'the pending viewport shows full-height content: ' + JSON.stringify(measured));
      assert.equal(measured.animation, reduced ? 'none' : 'ws-skeleton-shimmer');
      if (reduced) assert.equal(measured.shimmerDisplay, 'none');
    }
    pending.push({ participation, outcome, reduced, immediate, measured });
    await screenshot(`pending-${participation}${reduced ? '-reduced' : ''}`);
    read.release(outcome);
    await skeleton.waitFor({ state: 'detached' });
    assert.equal(await control.getAttribute('aria-pressed'), 'true');
    if (outcome === 'loaded') {
      await rows.first().waitFor();
      assert.match(await count.innerText(), /найдено 18/i);
    } else if (outcome === 'empty') {
      await empty.waitFor();
      assert.match(await count.innerText(), /найдено 0/i);
      assert.equal(await rows.count(), 0);
    } else {
      await error.waitFor();
      assert.equal((await count.innerText()).trim(), '—');
      assert.equal(await empty.count(), 0);
      assert.equal(await rows.count(), 0);
    }
  };

  await change('all', 'loaded');
  if (phase === 'after') {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await change('mine', 'empty', true);
    await change('all', 'error', true);
    await change('mine', 'loaded', true);
  } else await change('mine', 'loaded');
  return { pending };
}

module.exports = { createRegistryGate, check };
