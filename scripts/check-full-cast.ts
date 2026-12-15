/**
 * Full-cast inspector + pinned characters: builder pin semantics, store pin lifecycle, and the paginated
 * AniList full-cast loader (mocked fetch). Run: npx tsx scripts/check-full-cast.ts
 */
import assert from 'node:assert/strict';
import { PRESET_ANIME } from '../src/data/presetAnime';
import { buildGraph } from '../src/engine/graphBuilder';
import { anilistDataSource, FULL_CAST_PAGES_PER_REQUEST } from '../src/services/anilistClient';
import { useGraphStore } from '../src/store/useGraphStore';
import { DEFAULT_GRAPH_OPTIONS, vaNodeId } from '../src/types/contract';
import type { AnimeRecord, AnimeSummary, CastEntry, GraphData, GraphOptions, PinnedCast, VoiceActorNode, VoiceActorRecord } from '../src/types/contract';

/* ------------------------------------------------------------------ */
/* Builder                                                              */
/* ------------------------------------------------------------------ */
const watched = PRESET_ANIME.slice(0, 4);
const [a, b] = watched as [AnimeRecord, AnimeRecord];
const anchor = a.id;
const vaNodes = (g: GraphData) => g.nodes.filter((n): n is VoiceActorNode => n.kind === 'VOICE_ACTOR');
const credited = (g: GraphData, animeId: number, characterId: number) =>
  vaNodes(g).filter(n => n.roles.some(r => r.animeId === animeId && r.character.id === characterId));
const build = (pins?: PinnedCast, options: GraphOptions = DEFAULT_GRAPH_OPTIONS, previous: GraphData | null = null) =>
  buildGraph(watched, anchor, previous, options, null, pins);

const base = build();
// Backward compatible: no pins ≡ empty pins ≡ the old 5-argument call.
assert.deepEqual(vaNodes(build({})).map(n => n.id), vaNodes(base).map(n => n.id));
assert.deepEqual(vaNodes(buildGraph(watched, anchor, null, DEFAULT_GRAPH_OPTIONS)).map(n => n.id), vaNodes(base).map(n => n.id));

// 1. A pool character the default (MAIN-anchored, quota-capped) selection leaves out.
const hidden = (a.fullCastPool ?? a.cast).find(e => e.voiceActor && e.role !== 'MAIN' && credited(base, a.id, e.character.id).length === 0);
assert(hidden, 'preset has an off-map supporting/background character');
for (const options of [DEFAULT_GRAPH_OPTIONS, { ...DEFAULT_GRAPH_OPTIONS, bridgesOnly: true }, { showSupportingRoles: false, includeSubVoiceActors: true, bridgesOnly: true }]) {
  const g = build({ [a.id]: [hidden] }, options);
  assert.equal(credited(g, a.id, hidden.character.id).length, 1, `pinned character drawn (${JSON.stringify(options)})`);
  const plain = build(undefined, options);
  const ids = new Set(vaNodes(g).map(n => n.id));
  assert(vaNodes(plain).every(n => ids.has(n.id)), 'pin never displaces existing nodes (no solo quota spent)');
}

// 2. A character outside fullCastPool (on-demand background cast) with a brand-new voice actor.
const newVa: VoiceActorRecord = { id: 990001, name: { full: 'Test Seiyuu', native: 'テスト声優' }, image: '' };
const outside: CastEntry = { character: { id: 990101, name: { full: 'Mob A', native: null }, image: '' }, role: 'BACKGROUND', voiceActor: newVa };
const withOutside = build({ [a.id]: [outside] }, { ...DEFAULT_GRAPH_OPTIONS, bridgesOnly: true });
const outsideNode = withOutside.nodes.find(n => n.id === vaNodeId(newVa.id)) as VoiceActorNode | undefined;
assert(outsideNode, 'out-of-pool pin becomes a node even with bridgesOnly');
assert.equal(outsideNode.degree, 1);

// 3. Bridge: pinning a character in A voiced by someone on the map for B merges into that node and lights the bridge.
const bOnly = vaNodes(base).find(n => n.roles.every(r => r.animeId === b.id) && !n.roles.some(r => r.sub));
assert(bOnly, 'a solo voice actor of B');
const bridgePin: CastEntry = { character: { id: 990102, name: { full: 'Cameo', native: null }, image: '' }, role: 'BACKGROUND',
  voiceActor: { ...bOnly.voiceActor, id: bOnly.voiceActor.id } };
const bridged = build({ [a.id]: [bridgePin] });
const merged = bridged.nodes.find(n => n.id === bOnly.id) as VoiceActorNode;
assert.equal(merged.degree, 2, 'same identity → one node across both anime');
assert(bridged.edges.filter(e => e.target === merged.id).every(e => e.isActiveBridge));
// Identity by name keys alone (different AniList id, same native name) also merges.
const alias = build({ [a.id]: [{ ...bridgePin, voiceActor: { ...bOnly.voiceActor, id: 990777 } }] });
if (bOnly.voiceActor.name.native && bOnly.voiceActor.name.native.length >= 3) {
  const node = credited(alias, a.id, bridgePin.character.id);
  assert.equal(node.length, 1); assert.equal(node[0]!.degree, 2);
  assert(node[0]!.roles.some(r => r.animeId === b.id), 'alias id merges into the same person');
}

// 4. Second character for a voice actor already on A's map: added to that node's roles, no duplicate edge.
const aVa = vaNodes(base).find(n => n.roles.some(r => r.animeId === a.id) && !n.roles.some(r => r.sub))!;
const second: CastEntry = { character: { id: 990103, name: { full: 'Second Role', native: null }, image: '' }, role: 'BACKGROUND', voiceActor: aVa.voiceActor };
const twoRoles = build({ [a.id]: [second] });
const again = twoRoles.nodes.find(n => n.id === aVa.id) as VoiceActorNode;
assert(again.roles.some(r => r.animeId === a.id && r.character.id === second.character.id));
assert.equal(twoRoles.edges.filter(e => e.target === aVa.id && e.animeId === a.id).length, 1);

// 5. No primary voice but a sub voice → rides the sub (badged); no voice at all → skipped, never throws.
const subOnly: CastEntry = { character: { id: 990104, name: { full: 'Kid', native: null }, image: '' }, role: 'SUPPORTING', voiceActor: null,
  subVoiceActors: [{ voiceActor: { id: 990002, name: { full: 'Child Voice', native: null }, image: '' }, kind: 'CHILDHOOD', roleNote: 'Child' }] };
const voiceless: CastEntry = { character: { id: 990105, name: { full: 'Silent', native: null }, image: '' }, role: 'BACKGROUND', voiceActor: null };
const promoted = build({ [a.id]: [subOnly, voiceless] });
const kid = credited(promoted, a.id, subOnly.character.id);
assert.equal(kid.length, 1); assert.equal(kid[0]!.roles.find(r => r.character.id === subOnly.character.id)!.sub?.kind, 'CHILDHOOD');
assert.equal(credited(promoted, a.id, voiceless.character.id).length, 0);
// Pins of anime not in the list are ignored.
assert.deepEqual(vaNodes(build({ 123456789: [outside] })).map(n => n.id), vaNodes(base).map(n => n.id));

// 6. Carry: an extend rebuild keeps positions and adds only the pinned node.
for (const n of base.nodes) { n.x = 1; n.y = 2; n.vx = 0; n.vy = 0; }
const extended = build({ [a.id]: [outside] }, DEFAULT_GRAPH_OPTIONS, base);
assert(extended.carry && base.nodes.every(n => extended.carry!.nodeIds.has(n.id)));
assert(!extended.carry.nodeIds.has(vaNodeId(newVa.id)));

/* ------------------------------------------------------------------ */
/* Store pin lifecycle                                                  */
/* ------------------------------------------------------------------ */
const store = useGraphStore.getState;
store().addAnime(a); store().addAnime(b);
store().pinCast(a.id, outside); store().pinCast(a.id, outside); store().pinCast(b.id, second);
assert.equal(store().pinnedCastByAnime[a.id]!.length, 1, 'pin is idempotent');
store().unpinCast(a.id, outside.character.id);
assert.equal(store().pinnedCastByAnime[a.id], undefined, 'last unpin drops the key');
store().pinCast(a.id, outside);
store().replaceAnimeRecord(a.id, { ...a, id: 990500 });
assert.equal(store().pinnedCastByAnime[990500]!.length, 1, 'canonical id change carries pins');
store().removeAnime(b.id);
assert.equal(store().pinnedCastByAnime[b.id], undefined, 'removing a title drops its pins');

/* ------------------------------------------------------------------ */
/* AniList full cast (mocked)                                           */
/* ------------------------------------------------------------------ */
const person = (id: number, full: string) => ({ id, name: { full, native: null }, image: { large: '' } });
/** media id → characters across pages (25 per page). */
const catalog = new Map<number, { id: number; role: string; va: number | null }[]>();
const roles = ['MAIN', 'SUPPORTING', 'BACKGROUND'];
catalog.set(970001, Array.from({ length: 60 }, (_, i) => ({ id: 980000 + i, role: roles[Math.min(2, Math.floor(i / 10))]!, va: i % 7 === 0 ? null : 960000 + i })));
// Season 2 repeats character 980015 (SUPPORTING in s1) as MAIN, plus 5 new ones.
catalog.set(970002, [{ id: 980015, role: 'MAIN', va: 960015 }, ...Array.from({ length: 5 }, (_, i) => ({ id: 981000 + i, role: 'BACKGROUND', va: 961000 + i }))]);
catalog.set(970003, Array.from({ length: 25 * 15 - 3 }, (_, i) => ({ id: 982000 + i, role: 'BACKGROUND', va: 962000 + i })));
let requests = 0, aliasMax = 0, failNext = false;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).includes('anilist')) return new Response('{}', { status: 500 }); // Wikidata name pass
  requests++;
  if (failNext) return new Response('', { status: 503 });
  const query = String(JSON.parse(String(init?.body)).query);
  const aliases = [...query.matchAll(/p(\d+): Media\(id:(\d+),type:ANIME\)\{characters\(page:(\d+)/g)];
  aliasMax = Math.max(aliasMax, aliases.length);
  const data = Object.fromEntries(aliases.map(([, i, id, page]) => {
    const all = catalog.get(Number(id))!, p = Number(page);
    const slice = all.slice((p - 1) * 25, p * 25);
    return [`p${i}`, { characters: { pageInfo: { hasNextPage: p * 25 < all.length }, edges: slice.map(c => ({
      role: c.role, node: { ...person(c.id, `Char ${c.id}`), favourites: 0 },
      voiceActorRoles: c.va ? [{ roleNotes: null, dubGroup: null, voiceActor: person(c.va, `Seiyuu ${c.va}`) }] : [] })) } }];
  }));
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const summary = (id: number, members?: number[]): AnimeSummary => ({ id, title: { romaji: `T${id}`, english: null, native: null }, coverImage: '', color: '#888888', seasonYear: 2020,
  ...(members ? { franchise: { rootId: id, members: members.map(m => ({ id: m, title: { romaji: `T${m}`, english: null, native: null }, format: 'TV' as const, seasonYear: 2020 })) } } : {}) });
try {
  const franchise = summary(970001, [970001, 970002]);
  const updates: number[] = [];
  const cast = await anilistDataSource.getAnimeFullCast!(franchise, undefined, list => updates.push(list.length));
  assert.equal(cast.length, 65, 'all pages of every member, deduped by character');
  assert.equal(requests, 1, `${FULL_CAST_PAGES_PER_REQUEST} pages fit one request for two members`);
  assert.equal(cast.find(c => c.character.id === 980015)!.role, 'MAIN', 'highest role wins across members');
  assert(cast.some(c => c.voiceActor === null), 'voiceless characters are listed');
  const order = { MAIN: 0, SUPPORTING: 1, BACKGROUND: 2 } as const;
  assert(cast.every((c, i) => i === 0 || order[cast[i - 1]!.role] <= order[c.role]), 'role order');
  assert.equal(anilistDataSource.peekAnimeFullCast!(970001), cast, 'cached');
  assert.equal(await anilistDataSource.getAnimeFullCast!(franchise), cast);
  assert.equal(requests, 1, 'cache hit: no request');
  // Long single member: 372 characters = 15 pages → two requests, progress reported in between.
  await new Promise(r => setTimeout(r, 50));
  assert.equal(updates.at(-1), 65, 'background Korean-name pass re-emits the complete list');
  requests = 0;
  const progress: number[] = [];
  const long = await anilistDataSource.getAnimeFullCast!(summary(970003), undefined, list => progress.push(list.length));
  assert.equal(long.length, 372); assert.equal(requests, 2); assert.equal(progress[0], 25 * FULL_CAST_PAGES_PER_REQUEST, 'first batch shown before the rest');
  assert(aliasMax <= FULL_CAST_PAGES_PER_REQUEST, 'complexity budget respected');
  // Abort + failure reject; nothing partial is cached.
  const controller = new AbortController(); controller.abort();
  await assert.rejects(anilistDataSource.getAnimeFullCast!(summary(970002), controller.signal), { name: 'AbortError' });
  failNext = true;
  await assert.rejects(anilistDataSource.getAnimeFullCast!(summary(970002)));
  assert.equal(anilistDataSource.peekAnimeFullCast!(970002), undefined);
  await new Promise(r => setTimeout(r, 50)); // let the background Korean-name pass settle against the mock
} finally { globalThis.fetch = originalFetch; }

console.log('PASS: pinned cast (pool/out-of-pool/bridgesOnly/bridge merge/second role/sub promotion/carry), store pins, paginated full cast.');
