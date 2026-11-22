// Chrome layout regression for the map shell (demo + empty state), phone and desktop, ko/ja/en.
// Run against a dev server: TEST_BASE_URL=http://127.0.0.1:5291 node scripts/check-cast-atlas-chrome.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5291').origin;
const failures = [];

/** Runs in the page: measures every rule this check enforces. */
function audit() {
  const box = (el) => el.getBoundingClientRect();
  const visible = (el) => el.checkVisibility() && box(el).width > 0 && box(el).height > 0;
  const overlaps = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
  const inViewport = (r) => r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
  /** Visual lines of an element's text → characters per line (whitespace ignored). */
  const lines = (el) => {
    const counts = new Map();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (let i = 0; i < node.length; i++) {
        if (!node.data[i].trim()) continue;
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const rect = range.getClientRects()[0];
        if (!rect) continue;
        const key = Math.round(rect.top / 4);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return [...counts.values()];
  };

  const blurred = [...document.querySelectorAll('body *')].filter((el) => visible(el) && getComputedStyle(el).backdropFilter !== 'none').length;
  const banner = document.querySelector('[data-shared-banner]');
  const bannerAction = banner?.querySelector('a, button');
  const bannerTextLines = banner ? [...banner.querySelectorAll('span, p')].filter((el) => !el.querySelector('span, p') && el.textContent.trim()).map(lines) : [];
  const shell = document.querySelector('[data-phone-shell]');
  const entry = shell?.querySelector('button');
  const dock = shell?.querySelector('[role="toolbar"]');
  const dockButtons = dock ? [...dock.querySelectorAll('button')] : [];
  const topBar = !shell ? document.querySelector('[role="toolbar"]') : null;
  // Label text that is cut off, or that spills outside its own button.
  const clipped = (el) => {
    const outer = box(el);
    return [el, ...el.querySelectorAll('*')].some((child) => {
      if (child.childElementCount !== 0 || !child.textContent.trim()) return false;
      if (child.scrollWidth > child.clientWidth + 1 && getComputedStyle(child).overflow !== 'visible') return true;
      const range = document.createRange();
      range.selectNodeContents(child);
      return [...range.getClientRects()].some((r) => r.left < outer.left - 1 || r.right > outer.right + 1 || r.top < outer.top - 1 || r.bottom > outer.bottom + 1);
    });
  };

  return {
    lang: document.documentElement.lang,
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
    blurred,
    bannerActionLines: bannerAction ? lines(bannerAction).length : null,
    bannerActionHeight: bannerAction ? Math.round(box(bannerAction).height) : null,
    bannerOneCharTail: bannerTextLines.some((counts) => counts.length > 1 && counts.some((n) => n <= 1)),
    bannerInViewport: banner ? inViewport(box(banner)) : null,
    bannerOverlapsEntry: banner && entry ? overlaps(box(banner), box(entry)) : banner && topBar ? overlaps(box(banner), box(topBar)) : null,
    entryInViewport: entry ? inViewport(box(entry)) : null,
    entryHeight: entry ? Math.round(box(entry).height) : null,
    dockButtons: dockButtons.length,
    dockSmall: dockButtons.filter((b) => box(b).width < 44 || box(b).height < 44).length,
    dockUnlabeled: dockButtons.filter((b) => !(b.getAttribute('aria-label') || b.textContent).trim()).length,
    dockClipped: dockButtons.filter(clipped).length,
    dockOutside: dockButtons.filter((b) => !inViewport(box(b))).length,
    dockOverlap: dockButtons.some((b, i) => dockButtons.slice(i + 1).some((o) => overlaps(box(b), box(o)))),
  };
}

const browser = await chromium.launch();
try {
  const phoneCases = [[320, 640, 'ko'], [390, 844, 'ko'], [412, 915, 'ko'], [320, 640, 'en'], [320, 640, 'ja'], [390, 844, 'en']];
  for (const [width, height, locale] of phoneCases) {
    const label = `phone ${width}×${height} ${locale}`;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    try {
      page.setDefaultTimeout(15000);
      await page.goto(`${base}/?demo=1`);
      await page.locator('.sc-node[data-kind="ANIME"]').first().waitFor();
      await page.evaluate(async (locale) => {
        const { useGraphStore } = await import('/src/store/useGraphStore.ts');
        useGraphStore.getState().setLocale(locale);
      }, locale);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      const m = await page.evaluate(audit);
      console.log(label, JSON.stringify(m));
      assert.deepEqual(
        { ...m, dockButtons: m.dockButtons >= 4 },
        {
          // <html lang> follows the display locale (Korean keep-all line breaking hangs off it).
          lang: locale, horizontalOverflow: false, blurred: 0,
          bannerActionLines: 1, bannerActionHeight: Math.max(44, m.bannerActionHeight), bannerOneCharTail: false,
          bannerInViewport: true, bannerOverlapsEntry: false,
          entryInViewport: true, entryHeight: Math.max(44, m.entryHeight),
          dockButtons: true, dockSmall: 0, dockUnlabeled: 0, dockClipped: 0, dockOutside: 0, dockOverlap: false,
        },
      );
    } catch (error) {
      failures.push(new Error(`${label}: ${error.message}`, { cause: error }));
    } finally {
      await page.close();
    }
  }

  // Empty first visit (fresh context → empty personal list): actions reachable, no overflow, no resting blur.
  for (const [width, height] of [[320, 640], [390, 844], [1440, 900]]) {
    const label = `empty ${width}×${height}`;
    const phone = width <= 640;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, reducedMotion: 'reduce' });
    try {
      await page.goto(base);
      const demo = page.getByRole('link', { name: '예시 지도 둘러보기' }).first();
      await demo.waitFor();
      const start = page.getByRole('button', { name: '내 성우 지도 만들기' });
      const m = await page.evaluate(audit);
      const actions = await Promise.all([start, demo].map((l) => l.boundingBox()));
      console.log(label, JSON.stringify({ blurred: m.blurred, horizontalOverflow: m.horizontalOverflow, actions }));
      assert.equal(m.horizontalOverflow, false, 'no horizontal overflow');
      assert.equal(m.blurred, 0, 'no resting backdrop-filter');
      for (const a of actions) assert.ok(a && a.height >= 44 && a.x >= 0 && a.x + a.width <= width && a.y + a.height <= height, 'actions ≥44px and on screen');
    } catch (error) {
      failures.push(new Error(`${label}: ${error.message}`, { cause: error }));
    } finally {
      await page.close();
    }
  }

  // Desktop demo: no resting blur, banner separate from toolbar, keyboard mode switch + visible focus, inspector opens.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    try {
      await page.goto(`${base}/?demo=1`);
      await page.locator('.sc-node[data-kind="ANIME"]').first().waitFor();
      await page.waitForTimeout(400);
      const m = await page.evaluate(audit);
      console.log('desktop', JSON.stringify(m));
      assert.equal(m.horizontalOverflow, false, 'no horizontal overflow');
      assert.equal(m.blurred, 0, 'no resting backdrop-filter');
      assert.equal(m.bannerActionLines, 1, 'banner action on one line');
      assert.equal(m.bannerOverlapsEntry, false, 'banner clear of the toolbar');
      await page.keyboard.press('2');
      assert.equal(await page.evaluate(async () => (await import('/src/store/useGraphStore.ts')).useGraphStore.getState().viewMode), 'MODE_VA', 'hotkey 2');
      await page.keyboard.press('1');
      await page.keyboard.press('Tab');
      const focusRing = await page.evaluate(() => {
        const s = getComputedStyle(document.activeElement);
        return document.activeElement !== document.body && (s.outlineStyle !== 'none' || s.boxShadow !== 'none');
      });
      assert.ok(focusRing, 'keyboard focus is visible');
      await page.evaluate(async () => {
        const { useGraphStore } = await import('/src/store/useGraphStore.ts');
        const s = useGraphStore.getState();
        s.selectNode(s.graph.nodes.find((n) => n.kind === 'ANIME').id);
      });
      const aside = page.locator('aside').last();
      await aside.waitFor();
      await page.waitForTimeout(500);
      const rows = await aside.locator('button').count();
      assert.ok(rows > 3, 'inspector lists cast rows');
    } catch (error) {
      failures.push(new Error(`desktop: ${error.message}`, { cause: error }));
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length) {
  for (const f of failures) console.error('FAIL', f.message);
  process.exit(1);
}
console.log('PASS: chrome layout, banner line-breaking, dock targets, no resting blur, keyboard + inspector');
