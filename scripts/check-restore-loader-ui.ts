// Restore loader UI (share link on a slow, mocked AniList): the loader fills in live, fits 1440×900 and 390×844,
// then hands over to the map; the boot splash is in the HTML and gone after mount.
// Run against a dev server: TEST_BASE_URL=http://127.0.0.1:5299 npx tsx scripts/check-restore-loader-ui.ts
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { PRESET_ANIME } from '../src/data/presetAnime';
import { encodeShare, toPayload } from '../src/services/shareCodec';

const base = new URL(process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5299').origin;
const outDir = process.env.RESTORE_SHOTS ?? '.claude/restore-loader-evidence';
mkdirSync(outDir, { recursive: true });

const customIds = Array.from({ length: 14 }, (_, i) => 8_800_001 + i);
const shareUrl = `${base}/?s=${encodeShare(toPayload({
  anchorAnimeId: PRESET_ANIME[0]!.id, watched: [PRESET_ANIME[0]!.id, PRESET_ANIME[1]!.id, ...customIds],
  viewMode: 'MODE_VA', showSupportingRoles: false, includeSubVoiceActors: false, locale: 'ko',
}))}`;
const COLORS = ['#e4a15d', '#5d9be4', '#a78bfa', '#4ade80', '#f472b6'];
const vaNode = (id: number, full: string, native: string) => ({ id, name: { full, native }, image: null });
const media = (id: number) => ({
  id, type: 'ANIME', format: 'TV', status: 'FINISHED', seasonYear: 2020, popularity: 1000,
  title: { romaji: `Mock Anime ${id - 8_800_000}`, english: null, native: null }, coverImage: { large: '', color: COLORS[id % COLORS.length] },
  c1: { edges: [0, 1, 2].map((i) => ({
    role: 'MAIN', node: { id: id * 10 + i, name: { full: `Hero ${id - 8_800_000}-${i}`, native: null }, image: null, favourites: 0 },
    voiceActorRoles: [{ roleNotes: null, dubGroup: null, voiceActor:
      i === 0 ? vaNode(95991, 'Kana Hanazawa', '花澤香菜') : i === 1 && id % 2 ? vaNode(95011, 'Hiroshi Kamiya', '神谷浩史') : vaNode(id * 10 + i, `Solo VA ${id}-${i}`, `単独声優${id}${i}`) }],
  })) },
  c2: { edges: [] },
});

async function mockSlowAniList(page: Page) {
  await page.route('https://graphql.anilist.co/**', async (route) => {
    const { query } = JSON.parse(route.request().postData() ?? '{}') as { query?: string };
    await new Promise((r) => setTimeout(r, 700));
    const data = Object.fromEntries([...(query ?? '').matchAll(/(k\d+): Media\(id:(\d+)/g)].map(([, alias, id]) => [alias, media(Number(id))]));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(Object.keys(data).length ? { data } : { errors: [{ message: 'mock' }] }) });
  });
}

const fits = (page: Page) => page.evaluate(() => {
  const card = document.querySelector('[data-restore-loader] section')!.getBoundingClientRect();
  // Every portrait stays inside its own slot (an unpositioned wrapper lets the absolute .sc-avatar escape).
  const contained = [...document.querySelectorAll('[data-restore-loader] .sc-avatar')].every((a) => {
    const r = a.getBoundingClientRect(), p = a.parentElement!.getBoundingClientRect();
    return r.left >= p.left - 1 && r.top >= p.top - 1 && r.right <= p.right + 1 && r.bottom <= p.bottom + 1 && r.width < 120;
  });
  return { inView: card.top >= 0 && card.left >= 0 && card.bottom <= innerHeight && card.right <= innerWidth, docOverflow: document.documentElement.scrollWidth > innerWidth + 1, contained };
});

const browser = await chromium.launch();
try {
  // Splash: shipped in the HTML, replaced by React.
  {
    const html = await (await fetch(base + '/')).text();
    assert(/<div id="root">\s*<div class="boot"/.test(html), 'boot splash inside #root');
  }

  for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
    const ctx = await browser.newContext({ viewport, isMobile: name === 'phone', hasTouch: name === 'phone' });
    const page = await ctx.newPage();
    await mockSlowAniList(page);
    await page.goto(shareUrl);
    await page.waitForSelector('[data-restore-loader]');
    assert.equal(await page.locator('.boot').count(), 0, `${name}: splash replaced on mount`);

    // Mid-load: some posters in, skeletons waiting, progress partially filled.
    await page.waitForFunction(() => document.querySelectorAll('[data-restore-loader] ul li[title]').length >= 4);
    const mid = await page.evaluate(() => ({
      now: Number(document.querySelector('[data-restore-loader] [role="progressbar"]')!.getAttribute('aria-valuenow')),
      max: Number(document.querySelector('[data-restore-loader] [role="progressbar"]')!.getAttribute('aria-valuemax')),
      skeletons: document.querySelectorAll('[data-restore-loader] .sc-skeleton').length,
    }));
    assert.equal(mid.max, 16); assert(mid.now > 0 && mid.now < 16, `${name}: partial progress (${mid.now}/16)`);
    assert(mid.skeletons > 0, `${name}: waiting slots shimmer`);
    const f = await fits(page);
    assert(f.inView && !f.docOverflow && f.contained, `${name}: loader fits the viewport ${JSON.stringify(f)}`);
    await page.screenshot({ path: `${outDir}/${name}-mid.png` });

    // Bridges show up live (Kana Hanazawa is in every mocked title).
    await page.waitForFunction(() => /花澤|Hanazawa|하나자와/.test(document.querySelector('[data-restore-loader]')?.textContent ?? ''), null, { timeout: 15_000 });
    const fb = await fits(page);
    assert(fb.inView && !fb.docOverflow && fb.contained, `${name}: loader with bridges fits, portraits contained`);
    await page.screenshot({ path: `${outDir}/${name}-bridges.png` });

    // Hand-over to the map.
    await page.waitForSelector('[data-restore-loader]', { state: 'detached', timeout: 30_000 });
    assert(await page.locator('canvas').count(), `${name}: map drawn after the loader`);
    await page.screenshot({ path: `${outDir}/${name}-done.png` });
    await ctx.close();
    console.log(`  ${name}: ok`);
  }
  console.log('restore-loader-ui: all checks passed');
} finally {
  await browser.close();
}
