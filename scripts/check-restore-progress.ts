// Restore loader checks (offline, Node): getAnimeShallow onBatch, live bridge detection, and the restoreProgress
// stream (loaded increments → 'connecting' → null) for a saved-map restore and a cold share link.
// Run: npx tsx scripts/check-restore-progress.ts
import assert from 'node:assert/strict';
import { PRESET_ANIME } from '../src/data/presetAnime';
import { getAnimeShallow, SHALLOW_BATCH } from '../src/services/anilistClient';
import { bootSession } from '../src/lib/session';
import { useGraphStore } from '../src/store/useGraphStore';
import { encodeShare, toPayload } from '../src/services/shareCodec';
import { serializeUserState, USER_STATE_KEY, type StorageLike } from '../src/services/userState';
import { findLiveBridges, type AnimeDataSource, type AnimeRecord, type CastEntry, type RestoreProgress, type VoiceActorRecord } from '../src/types/contract';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const store = useGraphStore;
class FakeStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}
const va = (id: number, full: string, native: string): VoiceActorRecord => ({ id, name: { full, native }, image: '' });
const SHARED = va(777, 'Yoshitsugu Matsuoka', '松岡禎丞');
function anime(id: number, extra: CastEntry['voiceActor'][] = []): AnimeRecord {
  const pool: CastEntry[] = [SHARED, ...extra, va(id * 10, `Solo ${id}`, `単独${id}`)].map((v, i) => ({
    character: { id: id * 100 + i, name: { full: `Char ${id}-${i}`, native: null }, image: '' }, role: 'MAIN', voiceActor: v,
  }));
  const title = { romaji: `Anime ${id}`, english: null, native: null };
  return { id, title, coverImage: '', color: '#aa5533', seasonYear: 2024, format: 'TV', cast: pool, fullCastPool: pool };
}

console.log('restore progress checks');

console.log('  findLiveBridges: identity keys, ≥2 titles, most-connected first');
{
  // 888 appears under a different AniList id in C but with the same native name → same person.
  const second = va(888, 'Kana Hanazawa', '花澤香菜'), secondDup = va(889, 'Hanazawa Kana', '花澤 香菜');
  const a = anime(1, [second]), b = anime(2), c = anime(3, [secondDup]);
  assert.deepEqual(findLiveBridges([a]), [], 'one title has no bridges');
  const bridges = findLiveBridges([a, b, c]);
  assert.equal(bridges.length, 2);
  assert.equal(bridges[0]!.voiceActor.id, 777, 'in all three titles → first');
  assert.deepEqual(bridges[0]!.credits.map((x) => x.anime.id), [1, 2, 3]);
  assert.deepEqual(bridges[1]!.credits.map((x) => [x.anime.id, x.character.id]), [[1, 101], [3, 301]], 'same person across ids, one credit per title');
}

console.log('  getAnimeShallow: onBatch fires for known records and once per arriving batch');
{
  const before = globalThis.fetch;
  const media = (id: number) => ({
    id, type: 'ANIME', format: 'TV', title: { romaji: `Live ${id}`, english: null, native: null }, coverImage: { large: '', color: '#3366ff' },
    c1: { edges: [{ role: 'MAIN', node: { id: id * 100, name: { full: `C ${id}`, native: null }, image: null, favourites: 0 },
      voiceActorRoles: [{ roleNotes: null, dubGroup: null, voiceActor: { id: 777, name: { full: 'Yoshitsugu Matsuoka', native: '松岡禎丞' }, image: null } }] }] },
    c2: { edges: [] },
  });
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const { query } = JSON.parse(String(init!.body)) as { query: string };
    const data = Object.fromEntries([...query.matchAll(/(k\d+): Media\(id:(\d+)/g)].map(([, alias, id]) => [alias, media(Number(id))]));
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const ids = Array.from({ length: SHALLOW_BATCH + 1 }, (_, i) => 7_700_001 + i);
    const batches: number[][] = [];
    const out = await getAnimeShallow([PRESET_ANIME[0]!.id, ...ids], undefined, { onBatch: (rs) => batches.push(rs.map((r) => r.id)) });
    assert.equal(out.size, ids.length + 1);
    assert.deepEqual(batches[0], [PRESET_ANIME[0]!.id], 'known (preset) records reported first');
    assert.deepEqual(batches.slice(1).map((b) => b.length).sort(), [1, SHALLOW_BATCH], 'one call per network batch');
    assert.deepEqual(batches.slice(1).flat().sort(), ids, 'every fetched id reported exactly once');
    assert.equal((await getAnimeShallow([7_700_999])).size, 1, 'no onBatch: unchanged behaviour');
  } finally {
    globalThis.fetch = before;
  }
}

/** Every distinct restoreProgress the store published, in order. */
function recordProgress() {
  const seen: RestoreProgress[] = [];
  const off = store.subscribe((s) => { if (s.restoreProgress && s.restoreProgress !== seen.at(-1)) seen.push(s.restoreProgress); });
  return { seen, off };
}
function makeDs(custom: AnimeRecord[], delay: number): AnimeDataSource {
  return {
    presets: PRESET_ANIME, searchAnime: async () => [], getVoiceActorFilmography: async () => [], getRecommendations: async () => [],
    async getAnime(id) {
      await sleep(delay * (custom.findIndex((c) => c.id === id) + 1)); // staggered arrivals
      const r = custom.find((c) => c.id === id);
      if (!r) throw new Error('offline');
      return r;
    },
  };
}

console.log('  saved map: preset counts up front, each hydrated title ticks, connecting, then null + graph');
{
  store.setState(store.getInitialState(), true);
  const customs = [anime(9001), anime(9002), anime(9003)];
  const summary = ({ cast: _c, fullCastPool: _p, ...s }: AnimeRecord) => s;
  const storage = new FakeStorage();
  storage.data.set(USER_STATE_KEY, serializeUserState({
    watched: [summary(PRESET_ANIME[0]!), ...customs.map(summary), { ...summary(anime(9999)) }], anchorAnimeId: PRESET_ANIME[0]!.id, locale: 'ko',
    viewMode: 'MODE_VA', showSupportingRoles: false, includeSubVoiceActors: false, bridgesOnly: false, hasGeneratedGraph: true,
  }));
  const { seen, off } = recordProgress();
  const h = bootSession(makeDs(customs, 10), storage, { persistDelay: 10 });
  for (let i = 0; i < 100 && store.getState().restoring; i++) await sleep(10);
  off(); h.stop();
  assert.equal(seen[0]!.source, 'saved'); assert.equal(seen[0]!.total, 5); assert.equal(seen[0]!.loaded, 1, 'preset counted immediately');
  assert.deepEqual(seen.map((p) => p.loaded), [1, 2, 3, 4, 5, 5], 'one tick per settled title (the failed one too), then connecting');
  assert.deepEqual(seen.map((p) => p.phase), ['fetching', 'fetching', 'fetching', 'fetching', 'fetching', 'connecting']);
  assert.equal(seen.at(-1)!.resolved.length, 4, 'the failed title has no cast to preview');
  // The preset may already credit 松岡禎丞 under his real AniList id: identity keys fold id 777 into that group.
  const matsuoka = findLiveBridges(seen.at(-1)!.resolved).find((b) => b.voiceActor.name.native === '松岡禎丞');
  assert(matsuoka && [9001, 9002, 9003].every((id) => matsuoka.credits.some((c) => c.anime.id === id)), 'live bridge found among the resolved casts');
  assert.equal(store.getState().restoreProgress, null, 'cleared once the map is drawn');
  assert(store.getState().graph, 'graph restored');
}

console.log('  share link: onBatch ticks before the shallow load returns, full loader fills the rest');
{
  store.setState(store.getInitialState(), true);
  const customs = [anime(9101), anime(9102), anime(9103)];
  const g = globalThis as { location?: unknown; history?: unknown };
  const before = { location: g.location, history: g.history };
  g.location = new URL(`https://anicastmap.test/?s=${encodeShare(toPayload({ anchorAnimeId: 9101, watched: [9101, 9102, 9103, PRESET_ANIME[1]!.id], viewMode: 'MODE_VA', showSupportingRoles: false, includeSubVoiceActors: false, locale: 'en' }))}`);
  g.history = { state: null, replaceState: () => {} };
  const ds = makeDs(customs, 5);
  ds.getAnimeShallow = async (ids, _signal, opts) => {
    // 9101 lands as its own batch first; 9103 is absent from the shallow result (the full loader must get it).
    opts?.onBatch?.([customs[0]!]);
    await sleep(20);
    assert.equal(store.getState().restoreProgress!.loaded, 2, 'batch reflected while the shallow load is still running');
    opts?.onBatch?.([customs[1]!]);
    return new Map(ids.filter((id) => id !== 9103).map((id) => [id, customs.find((c) => c.id === id)!]));
  };
  const { seen, off } = recordProgress();
  const h = bootSession(ds, new FakeStorage(), { persistDelay: 10 });
  for (let i = 0; i < 100 && !store.getState().graph; i++) await sleep(10);
  off(); h.stop(); Object.assign(g, before);
  assert.equal(seen[0]!.source, 'share'); assert.equal(seen[0]!.total, 4);
  assert.deepEqual(seen.map((p) => p.loaded), [1, 2, 3, 4, 4]);
  assert.equal(seen.at(-1)!.phase, 'connecting');
  assert.deepEqual(seen.at(-1)!.resolved.map((r) => r.id), [PRESET_ANIME[1]!.id, 9101, 9102, 9103], 'arrival order');
  assert.equal(store.getState().restoreProgress, null);
  assert.equal(store.getState().watchedAnime.length, 4);
}

console.log('restore progress: all checks passed');
