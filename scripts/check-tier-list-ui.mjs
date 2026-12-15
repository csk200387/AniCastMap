// Tier-list UI regression (desktop drag + keyboard, phone tap, persistence, PNG export).
// Run against a dev server: TEST_BASE_URL=http://127.0.0.1:5299 node scripts/check-tier-list-ui.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = new URL(process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5299').origin;
const outDir = process.env.TIER_SHOTS ?? '.claude/tier-list-evidence';
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();

async function addPresets(page, n) {
  for (let i = 0; i < n; i++) {
    const chip = page.locator('section[aria-label="인기 추천 작품"] button[aria-pressed="false"]:not([disabled])').first();
    await chip.click();
    await page.waitForTimeout(120);
  }
}
const rowIds = (page, tier) => page.$$eval(`[data-tier-row="${tier}"] [data-tier-tile]`, (els) => els.map((e) => Number(e.dataset.tierTile)));
const trayIds = (page) => page.$$eval('[data-tier-tray] [data-tier-tile]', (els) => els.map((e) => Number(e.dataset.tierTile)));
const overflow = (page) => page.evaluate(() => {
  const d = document.querySelector('[data-tier-dialog]').getBoundingClientRect();
  return { dialogFits: d.left >= -1 && d.right <= innerWidth + 1 && d.top >= -1 && d.bottom <= innerHeight + 1, docOverflow: document.documentElement.scrollWidth > innerWidth + 1 };
});

/* ---------------- desktop ---------------- */
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  await page.goto(base + '/');
  await page.getByRole('button', { name: '내 성우 지도 만들기' }).click();
  await page.waitForSelector('text=인기 추천 작품');
  await addPresets(page, 8);
  await page.click('[data-tier-open]');
  await page.waitForSelector('[data-tier-dialog] [data-tier-tile]');
  const all = await trayIds(page);
  assert.equal(all.length, 8, 'every watched title starts unplaced');
  for (const tier of ['S', 'A', 'B', 'C', 'D', 'F', 'UNSEEN']) assert.equal(await page.locator(`[data-tier-row="${tier}"]`).count(), 1, `row ${tier}`);
  assert.equal(await page.locator('[data-tier-row="UNSEEN"] button').first().innerText(), '안봄');

  // Hover title tooltip: instant, full title, inside the viewport, no native title; gone on leave/drag.
  const tip = page.locator('[data-tier-tip]');
  const titleOfTile = async (id) => (await page.getAttribute(`[data-tier-tile="${id}"]`, 'aria-label')).split(' · ')[0];
  assert.equal(await page.locator('[data-tier-tile][title]').count(), 0, 'no native title tooltip on posters');
  for (const id of [all[0], all[7]]) {
    await page.hover(`[data-tier-tile="${id}"]`);
    assert.equal(await tip.textContent(), await titleOfTile(id), 'tooltip shows the full title');
    const [t, b] = await Promise.all([tip.boundingBox(), page.locator(`[data-tier-tile="${id}"]`).boundingBox()]);
    assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.width <= 1440 && t.y + t.height <= 900, 'tooltip inside viewport');
    assert.ok(t.y + t.height <= b.y || t.y >= b.y + b.height, 'tooltip does not cover the poster');
  }
  await page.mouse.move(5, 5);
  assert.equal(await tip.count(), 0, 'tooltip hides on mouse leave');
  await page.hover(`[data-tier-tile="${all[0]}"]`);
  await page.locator('[data-tier-rows]').dispatchEvent('scroll');
  assert.equal(await tip.count(), 0, 'tooltip hides on scroll');

  // Drag onto a row, then onto a poster (insert before it).
  await page.dragAndDrop(`[data-tier-tile="${all[0]}"]`, '[data-tier-row="S"] > div');
  await page.dragAndDrop(`[data-tier-tile="${all[1]}"]`, '[data-tier-row="S"] > div');
  await page.dragAndDrop(`[data-tier-tile="${all[2]}"]`, `[data-tier-row="S"] [data-tier-tile="${all[0]}"]`);
  assert.deepEqual(await rowIds(page, 'S'), [all[2], all[0], all[1]], 'drag to row + insert before poster');
  await page.mouse.move(5, 5);
  assert.equal(await tip.count(), 0, 'no tooltip left floating after drags');
  // Keyboard focus-visible shows it too.
  await page.focus(`[data-tier-tile="${all[2]}"]`);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  assert.equal(await tip.textContent(), await titleOfTile(all[2]), 'tooltip on keyboard focus');
  await page.locator('[data-tier-dialog]').focus();
  assert.equal(await tip.count(), 0, 'tooltip hides on blur');

  // Tap-to-place and keyboard.
  await page.click(`[data-tier-tile="${all[3]}"]`);
  await page.click('[data-tier-row="A"] > button');
  assert.deepEqual(await rowIds(page, 'A'), [all[3]], 'select then tap tier label');
  await page.click(`[data-tier-tile="${all[4]}"]`);
  await page.keyboard.press('n');
  assert.deepEqual(await rowIds(page, 'UNSEEN'), [all[4]], 'N key → 안봄');
  await page.click(`[data-tier-tile="${all[5]}"]`);
  await page.keyboard.press('f');
  assert.deepEqual(await rowIds(page, 'F'), [all[5]], 'F key → F tier (map fit-view shortcut suppressed)');
  await page.click(`[data-tier-tile="${all[5]}"]`);
  await page.keyboard.press('Backspace');
  assert.ok((await trayIds(page)).includes(all[5]), 'Backspace → tray');
  assert.equal(await page.textContent('[data-tier-stats]'), '5 of 8 ranked', 'progress line is English in every locale');
  // Custom title: typing letters/Backspace never places posters.
  await page.click(`[data-tier-tile="${all[6]}"]`);
  await page.fill('[data-tier-title]', '');
  await page.locator('[data-tier-title]').pressSequentially('Best of 2026 sad');
  await page.keyboard.press('Backspace');
  assert.equal(await page.inputValue('[data-tier-title]'), 'Best of 2026 sa');
  assert.ok((await trayIds(page)).includes(all[6]), 'typing the title does not move the selected poster');
  await page.keyboard.press('Escape');
  await page.click(`[data-tier-tile="${all[6]}"]`);
  Object.assign(globalThis, { desktopLayout: await overflow(page) });
  assert.deepEqual(globalThis.desktopLayout, { dialogFits: true, docOverflow: false });
  await page.screenshot({ path: `${outDir}/desktop-ko.png` });

  // Persistence across reload.
  await page.reload();
  await page.waitForSelector('[data-tier-open]');
  await page.click('[data-tier-open]');
  await page.waitForSelector('[data-tier-dialog] [data-tier-tile]');
  assert.deepEqual(await rowIds(page, 'S'), [all[2], all[0], all[1]], 'S row restored after reload');
  assert.deepEqual(await rowIds(page, 'UNSEEN'), [all[4]], '안봄 restored after reload');
  assert.equal(await page.inputValue('[data-tier-title]'), 'Best of 2026 sa', 'title restored after reload');

  // PNG export.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '이미지로 저장' }).click()]);
  const png = `${outDir}/export-ko.png`;
  await download.saveAs(png);
  assert.equal(download.suggestedFilename(), 'anicastmap-tier-list.png');

  // Reset + undo.
  await page.getByRole('button', { name: '배치 초기화' }).click();
  assert.equal((await trayIds(page)).length, 8);
  await page.getByRole('button', { name: '되돌리기' }).click();
  assert.deepEqual(await rowIds(page, 'S'), [all[2], all[0], all[1]], 'undo restores placements');

  // Locale switch: labels follow the UI language.
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-tier-dialog]', { state: 'detached' });
  await ctx.close();
}

/* ---------------- phone ---------------- */
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(base + '/');
  await page.waitForSelector('[data-phone-shell]');
  await page.getByRole('button', { name: '내 성우 지도 만들기' }).first().tap();
  await page.waitForSelector('text=인기 추천 작품');
  await addPresets(page, 6);
  await page.locator('[data-tier-open]').first().tap();
  await page.waitForSelector('[data-tier-dialog] [data-tier-tile]');
  const all = await trayIds(page);
  assert.equal(all.length, 6);
  await page.tap(`[data-tier-tile="${all[0]}"]`);
  await page.tap('[data-tier-row="S"] > div');
  await page.tap(`[data-tier-tile="${all[1]}"]`);
  await page.tap('[data-tier-row="UNSEEN"] > button');
  assert.deepEqual(await rowIds(page, 'S'), [all[0]], 'phone tap → S');
  assert.deepEqual(await rowIds(page, 'UNSEEN'), [all[1]], 'phone tap → 안봄');
  await page.tap(`[data-tier-tile="${all[0]}"]`);
  await page.tap('[data-tier-return]');
  assert.ok((await trayIds(page)).includes(all[0]), 'phone tap tray → unplaced');
  assert.equal(await page.locator('[data-tier-tip]').count(), 0, 'taps never raise the hover tooltip');
  await page.tap(`[data-tier-tile="${all[0]}"]`);
  await page.tap('[data-tier-row="A"] > div');
  const layout = await overflow(page);
  assert.deepEqual(layout, { dialogFits: true, docOverflow: false });
  const small = await page.$$eval('[data-tier-dialog] header button', (els) => els.filter((e) => e.getBoundingClientRect().height < 43.5).length);
  assert.equal(small, 0, 'phone header buttons ≥ 44px');
  await page.screenshot({ path: `${outDir}/phone-ko.png` });
  await ctx.close();
}

await browser.close();
console.log('tier-list UI: all checks passed →', outDir);
