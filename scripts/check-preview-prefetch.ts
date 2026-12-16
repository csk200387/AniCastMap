import assert from 'node:assert/strict';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { cancelHotPrefetch, hoverIntent, prefetchAnimePreview } from '../src/lib/prefetch';
import { anilistDataSource, refreshFullCastCharacter } from '../src/services/anilistClient';
import { setCharacterKoreanOverride } from '../src/services/localize';
import type { AnimeDataSource, AnimeRecord } from '../src/types/contract';

const ds = anilistDataSource;
const previewId = 990001;
const clickId = 990002;
const staffId = 990003;
const characterId = 990004;
const restoredPeekId = 990005;
const restoredGetId = 990006;

const storage = new Map<string, string>();
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
});

const calls: { id: number; query: string }[] = [];
const backgroundController = new AbortController();
let notifyHoverStarted!: (signal: AbortSignal) => void;
const hoverStarted = new Promise<AbortSignal>((resolve) => { notifyHoverStarted = resolve; });
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), 'https://graphql.anilist.co', 'no Wikidata or other network calls');
  const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: { id?: number } };
  if (query.includes('Staff(id:$id)')) {
    calls.push({ id: variables.id!, query });
    return Response.json({ data: { Staff: { p1: { edges: [] }, p2: { edges: [] } } } });
  }

  const id = Number(query.match(/^\{Media\(id:(\d+),type:ANIME\)/)?.[1]);
  assert(Number.isSafeInteger(id), 'no traversal or multi-media query');
  assert.match(query, /c1: characters\(page:1,perPage:12,sort:\[ROLE,FAVOURITES_DESC,RELEVANCE\]\)/);
  assert.match(query, /voiceActorRoles\(language:JAPANESE,sort:\[RELEVANCE,ID\]\)/);
  assert.doesNotMatch(query, /relations|c2:|page:2/);
  const firstHover = id === clickId && !calls.some((call) => call.id === id);
  calls.push({ id, query });
  if (firstHover) {
    const signal = init?.signal;
    assert(signal && !signal.aborted);
    notifyHoverStarted(signal);
    await new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  }

  return Response.json({ data: { Media: {
    id, type: 'ANIME', format: 'TV', status: 'FINISHED', popularity: 100, seasonYear: 2025,
    title: { romaji: 'Preview Fixture', english: null, native: null },
    c1: { edges: Array.from({ length: 12 }, (_, index) => ({
      role: 'MAIN',
      node: { id: characterId + index, name: { full: 'Test Character', native: 'テスト' }, favourites: 12 - index },
      voiceActorRoles: [{ roleNotes: null, dubGroup: null, voiceActor: { id: 990100, name: { full: 'Test Voice', native: null } } }],
    })) },
  } } });
};

try {
  const preview = await ds.getAnimePreview!(previewId);
  assert.equal(preview.fullCastPool?.length, 12);
  assert(preview.cast[0]?.character.name.ko);
  assert(preview.cast[0]?.voiceActor?.name.ko);
  assert.strictEqual(ds.peekAnime!(previewId), preview);
  assert.strictEqual(await ds.getAnimePreview!(previewId), preview);
  const preset = ds.presets[0]!;
  assert.strictEqual(await ds.getAnimePreview!(preset.id), preset);
  prefetchAnimePreview(ds, previewId);
  assert.deepEqual(calls.map((call) => call.id), [previewId]);

  // sessionStorage serializes the cast and pool separately, with potentially stale labels in both.
  for (const id of [restoredPeekId, restoredGetId]) {
    storage.set(`anicast:v1:preview:${id}`, JSON.stringify({
      expires: Date.now() + 60000,
      value: { ...preview, id },
    }));
  }
  setCharacterKoreanOverride(characterId, '프리뷰 테스트');
  refreshFullCastCharacter(characterId);
  for (const r of [preview, ds.peekAnime!(restoredPeekId), await ds.getAnimePreview!(restoredGetId)]) {
    assert.equal(r?.cast[0]?.character.name.ko, '프리뷰 테스트');
    assert.strictEqual(r?.cast[0], r?.fullCastPool?.[0]);
  }
  assert.equal(calls.length, 1, 'restoring and refreshing previews is local');

  // Start a hover fetch, then queue a background request before opening the same anime.
  prefetchAnimePreview(ds, clickId);
  const transport = await hoverStarted;
  const background = ds.getVoiceActorFilmography(staffId, backgroundController.signal);
  void background.catch(() => undefined);
  await setImmediate();
  cancelHotPrefetch();
  assert(transport.aborted, 'cancelling the hover synchronously aborts its underlying transport');
  const clicked = await ds.getAnimePreview!(clickId, undefined, { urgent: true });
  await background;
  assert.equal(clicked.id, clickId);
  assert.deepEqual(calls.map((call) => call.id), [previewId, clickId, clickId, staffId]);
  assert.equal(calls[1]?.query, calls[2]?.query, 'the urgent click uses a fresh transport for the same query');

  const signals = new Map<number, AbortSignal>();
  const stub: AnimeDataSource = {
    ...ds,
    peekAnime: (id) => id === previewId ? preview : undefined,
    getAnime: async () => assert.fail('hover should use the preview method'),
    getAnimePreview: (id, signal) => {
      assert(signal);
      signals.set(id, signal);
      return new Promise<AnimeRecord>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  };
  prefetchAnimePreview(stub, previewId);
  assert.equal(signals.size, 0, 'cached previews skip scheduling');

  prefetchAnimePreview(stub, 1);
  prefetchAnimePreview(stub, 2);
  assert.equal(signals.get(1)?.aborted, true, 'scheduling a second hot job immediately aborts the first');
  const nextRow = hoverIntent(() => prefetchAnimePreview(stub, 3), 0);
  nextRow.onPointerEnter();
  assert.equal(signals.get(2)?.aborted, true, 'moving rows aborts even before the new hover timer fires');
  await setTimeout(0);
  assert.equal(signals.get(3)?.aborted, false);
  cancelHotPrefetch();
  assert.equal(signals.get(3)?.aborted, true, 'click cancellation is synchronous');

  hoverIntent(() => prefetchAnimePreview(stub, 4), 0).onPointerEnter();
  cancelHotPrefetch();
  await setTimeout(0);
  assert.equal(signals.has(4), false, 'click cancellation also clears a pending hover timer');
} finally {
  cancelHotPrefetch();
  backgroundController.abort();
  setCharacterKoreanOverride(characterId, null);
  globalThis.fetch = originalFetch;
  if (originalStorage) Object.defineProperty(globalThis, 'sessionStorage', originalStorage);
  else Reflect.deleteProperty(globalThis, 'sessionStorage');
}

console.log('PASS: one-request previews, Korean name cache refresh, urgent same-query restart, and immediate hover cancellation.');
