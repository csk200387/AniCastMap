/**
 * Session lifecycle: first visit vs returning visitor, restore, hydration and reset.
 *
 *  - First visit (no valid saved state): start with an empty list and offer a separate example map.
 *  - Returning visitor: restore EXACTLY the saved list / anchor / preferences (never the default presets), resolve
 *    every anime's cast pool without waiting for the network where possible (bundled preset → localStorage cast cache),
 *    and rebuild the graph instantly if one was on screen.
 */
import { startPersistence, type PersistenceHandle } from '../store/persistence';
import { provisionalRecords, useGraphStore } from '../store/useGraphStore';
import {
  browserStorage,
  isStale,
  loadUserState,
  readCastCache,
  recordFromPool,
  toSummary,
  USER_STATE_KEY,
  type CastCache,
  type PersistedState,
  type StorageLike,
} from '../services/userState';
import { backupParam, backupUrl, decodeShare, sharedParam, type SharedMap } from '../services/shareCodec';
import { franchiseMemberIds, type AnimeDataSource, type AnimeRecord, type PinnedCast, type RestoreProgress } from '../types/contract';
import { rebuildGraph } from './rebuildGraph';

const store = useGraphStore;
/** The visitor's own storage + parsed cast cache (the shared-view exits restore from these). */
const own: { storage: StorageLike | null; cache: CastCache } = { storage: null, cache: new Map() };
/** The running persistence (flushed right after an add, so a just-clicked anime is on disk before anything else). */
let persistence: PersistenceHandle | null = null;
export const flushSavedState = (): void => persistence?.flush();
/** What "초기화" last cleared, for one "되돌리기". */
let cleared: { watched: AnimeRecord[]; anchorAnimeId: number | null; hadGraph: boolean; pins: PinnedCast } | null = null;
let restoreRevision = 0;
const sameIds = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id) => b.includes(id));

/** How long the loader shows "connecting" before the (synchronous) graph build. Skipped without a frame clock (tests). */
const CONNECT_HOLD_MS = 320;

/**
 * Feeds `restoreProgress` for one restore. `initial`: request id → record already in hand (preset / cast cache).
 * `tick` marks a request id done (record, or null when it failed); updates stop once another restore/reset took over.
 */
function trackProgress(revision: number, source: RestoreProgress['source'], total: number, initial: Iterable<readonly [number, AnimeRecord]>) {
  const done = new Map<number, AnimeRecord | null>(initial);
  const publish = (phase: RestoreProgress['phase']) => {
    if (revision !== restoreRevision) return;
    const resolved = new Map<number, AnimeRecord>();
    for (const r of done.values()) if (r && !resolved.has(r.id)) resolved.set(r.id, r);
    store.setState({ restoreProgress: { source, total, loaded: Math.min(done.size, total), phase, resolved: [...resolved.values()] } });
  };
  publish('fetching');
  return {
    tick(id: number, record: AnimeRecord | null) {
      if (done.get(id)) return;
      done.set(id, record);
      publish('fetching');
    },
    /** Every cast is in: show "connecting", resolve once the loader had a chance to paint it. */
    connect(): Promise<void> {
      publish('connecting');
      return new Promise((resolve) => (typeof requestAnimationFrame === 'function' ? setTimeout(resolve, CONNECT_HOLD_MS) : resolve()));
    },
  };
}

/** Every franchise member id → its preset record. */
const presetIndex = (ds: AnimeDataSource) =>
  new Map(ds.presets.flatMap((p) => [p.id, ...(p.franchise?.members.map((m) => m.id) ?? [])].map((id) => [id, p] as const)));

/** Clear the personal list. The example is available only through its own URL. */
export function resetWatchedList(): void {
  const s = store.getState();
  if (!s.watchedAnime.length) return;
  s.closeAnimePreview();
  restoreRevision++;
  cleared = { watched: s.watchedAnime, anchorAnimeId: s.anchorAnimeId, hadGraph: s.graph !== null, pins: s.pinnedCastByAnime };
  store.setState({ watchedAnime: [], anchorAnimeId: null, pinnedCastByAnime: {}, restoring: false, restoreProgress: null, addingAnimeIds: new Set(), addErrors: new Map(), additionNotice: null, lastCleared: { count: s.watchedAnime.length } });
  s.setGraph(null);
}

/** "되돌리기": put back exactly what "초기화" cleared (records, favourite, and the map if one was on screen). */
export function undoReset(): void {
  if (!cleared || store.getState().watchedAnime.length > 0) return;
  const { watched, anchorAnimeId, hadGraph, pins } = cleared;
  cleared = null;
  store.setState({ watchedAnime: watched, anchorAnimeId, pinnedCastByAnime: pins, lastCleared: null });
  if (hadGraph && anchorAnimeId !== null) rebuildGraph();
}

/** Link that restores the current list in any browser (`?b=`, always on the production site in production builds). */
export function backupLink(): string {
  const s = store.getState();
  return backupUrl({ anchorAnimeId: s.anchorAnimeId ?? s.watchedAnime[0]?.id ?? 0, watched: s.watchedAnime.map((a) => a.id), viewMode: s.viewMode,
    showSupportingRoles: s.showSupportingRoles, includeSubVoiceActors: s.includeSubVoiceActors, locale: s.locale });
}

/** Rebuild the saved graph without the 1× build-up animation (the stage honours the one-shot `instantGenesis` flag). */
function restoreGraph(): void {
  try {
    rebuildGraph();
  } catch {
    store.setState({ restoring: false, restoreProgress: null });
    return;
  }
  store.setState({ instantGenesis: true, restoring: false, restoreProgress: null });
}

/** Swap in the full record once it arrives (no graph rebuild). A canonical-id collision drops the duplicate instead. */
export function applyRecord(oldId: number, record: AnimeRecord): void {
  const s = store.getState();
  if (record.id !== oldId && s.watchedAnime.some((a) => a.id === record.id)) s.removeAnime(oldId);
  else s.replaceAnimeRecord(oldId, record);
}

function restore(ds: AnimeDataSource, saved: PersistedState, cache: CastCache): void {
  const revision = ++restoreRevision;
  const presets = presetIndex(ds);
  const records: AnimeRecord[] = [];
  const idMap = new Map<number, number>();
  const seen = new Set<number>();
  const missing: AnimeRecord[] = [];
  const stale: AnimeRecord[] = [];
  for (const summary of saved.watched) {
    let record: AnimeRecord;
    const preset = presets.get(summary.id);
    const hit = preset ? undefined : cache.get(summary.id);
    if (preset) record = preset;
    else if (hit) {
      record = recordFromPool(summary, hit.pool);
      if (isStale(hit)) stale.push(record);
    } else {
      record = { ...summary, cast: [] }; // summary-only placeholder, hydrated below
      missing.push(record);
    }
    idMap.set(summary.id, record.id);
    if (!seen.has(record.id)) {
      seen.add(record.id);
      records.push(record);
    }
  }

  const anchor = records.length ? ((saved.anchorAnimeId !== null ? idMap.get(saved.anchorAnimeId) : undefined) ?? records[0]!.id) : null;
  store.setState({
    watchedAnime: records,
    addingAnimeIds: new Set(), addErrors: new Map(), additionNotice: null,
    anchorAnimeId: anchor,
    locale: saved.locale,
    viewMode: saved.viewMode,
    showSupportingRoles: saved.showSupportingRoles,
    includeSubVoiceActors: saved.includeSubVoiceActors,
    bridgesOnly: saved.bridgesOnly,
    showNameLabels: saved.showNameLabels ?? false,
    liveUpdate: saved.liveUpdate ?? true,
    restoring: saved.hasGeneratedGraph && missing.length > 0,
    restoreProgress: null,
  });
  // The loader only shows while a saved map waits for casts (same condition as `restoring`).
  const progress = store.getState().restoring
    ? trackProgress(revision, 'saved', records.length, records.filter((r) => !missing.includes(r)).map((r) => [r.id, r] as const))
    : null;

  const wantGraph = saved.hasGeneratedGraph && anchor !== null;
  async function hydrate(record: AnimeRecord, refresh: boolean) {
    const active = () => revision === restoreRevision && store.getState().watchedAnime.includes(record);
    if (!refresh) store.getState().markAdding(record.id, true);
    try {
      const full = await ds.getAnime(record.id);
      if (!active()) return;
      applyRecord(record.id, full);
      if (!refresh) {
        progress?.tick(record.id, full);
        store.getState().markAdding(record.id, false);
        if (store.getState().graph) rebuildGraph({ extend: true });
      }
    } catch (err) {
      if (!refresh && active()) {
        progress?.tick(record.id, null);
        store.getState().markAdding(record.id, false, String(err));
      }
    }
  }

  const finish = () => {
    if (revision !== restoreRevision) return;
    if (wantGraph && !store.getState().graph) restoreGraph();
    else store.setState({ restoring: false, restoreProgress: null });
  };
  if (missing.length) void Promise.all(missing.map((record) => hydrate(record, false))).then(() => (progress ? progress.connect().then(finish) : finish()));
  else finish();

  for (const record of stale) void hydrate(record, true);
}

/**
 * Call ONCE per page load, before the first render. Returns the persistence handle (flush/stop).
 * `storage` is injectable for tests; without usable storage the app simply runs unpersisted.
 */
export function bootSession(
  ds: AnimeDataSource,
  storage: StorageLike | null = browserStorage(),
  opts: { persistDelay?: number } = {},
): PersistenceHandle {
  const saved = loadUserState(storage);
  const cache = readCastCache(storage);
  Object.assign(own, { storage, cache });
  // A demo has its own document lifetime and no persistence subscriber or cross-tab adoption.
  const demoParam = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('demo') : null;
  if (demoParam === '1' || demoParam === '2') {
    store.setState({ isSharedView: true, sharedSource: 'demo', leftDrawerOpen: false, locale: saved?.locale ?? 'ko' });
    ds.presets.forEach(store.getState().addAnime);
    rebuildGraph();
    persistence = startPersistence(null, () => true);
    return persistence;
  }
  const backup = decodeShare(backupParam());
  let link = backup ?? decodeShare(sharedParam());
  // A link to exactly the list this browser already holds (my own share or backup link) is just my map, not a sandbox.
  if (link && saved && sameIds(link.watched, saved.watched.map((w) => w.id))) {
    link = null;
    clearShareParam();
  }
  if (link) bootShared(ds, link, saved, cache, backup ? 'backup' : 'share');
  else if (saved) restore(ds, saved, cache);
  else store.setState({ leftDrawerOpen: false });
  const presetIds = new Set(ds.presets.flatMap((p) => [p.id, ...(p.franchise?.members.map((m) => m.id) ?? [])]));
  const handle = startPersistence(storage, (id) => presetIds.has(id), { delay: opts.persistDelay, castCache: cache });
  persistence = handle;
  if (storage && typeof window !== 'undefined') window.addEventListener('storage', (e) => adoptOtherTab(ds, e.key, handle));
  return handle;
}

/**
 * Another tab of this site saved a different list: show it here instead of later overwriting it with this tab's stale
 * copy (the last writer used to win). Only the list and favourite are compared; a shared-map sandbox is left alone.
 */
export function adoptOtherTab(ds: AnimeDataSource, key: string | null, handle: Pick<PersistenceHandle, 'adopted'>): void {
  if (key !== USER_STATE_KEY || store.getState().isSharedView) return;
  const next = loadUserState(own.storage);
  const mine = store.getState();
  if (!next || (sameIds(next.watched.map((w) => w.id), mine.watchedAnime.map((a) => a.id)) && next.anchorAnimeId === mine.anchorAnimeId)) return;
  mine.closeAnimePreview();
  mine.setGraph(null);
  store.setState({ watchedAnime: [], anchorAnimeId: null, pinnedCastByAnime: {} });
  restore(ds, next, readCastCache(own.storage));
  handle.adopted();
}

/* ------------------------------------------------------------------ */
/* Shared map sandbox (`?s=`)                                          */
/* ------------------------------------------------------------------ */

/** Resolves once the current genesis is no longer playing (or there is no graph). */
function genesisSettled(): Promise<void> {
  return new Promise((resolve) => {
    const ok = () => { const s = store.getState(); return !s.graph || s.genesis.status === 'done'; };
    if (ok()) return resolve();
    const off = store.subscribe(() => { if (ok()) { off(); resolve(); } });
  });
}

/**
 * Sandbox boot: the sender's list, anchor, mode, filters and language — while the visitor's saved map stays
 * untouched (persistence is paused for `isSharedView`). Every shared id must resolve, cold cache included:
 *   1. presets and the visitor's own cast cache (instant),
 *   2. batched single-media records for the rest (getAnimeShallow),
 *   3. the full franchise loader for any id step 2 could not load.
 * Only then does the map start (BFS ripple from the sender's favourite), so it never renders a partial subset.
 * Franchise-merged records for the step-2 ids hydrate afterwards and land in one carry rebuild after the ripple.
 */
function bootShared(ds: AnimeDataSource, shared: SharedMap, saved: PersistedState | null, cache: CastCache, source: 'share' | 'backup' = 'share'): void {
  // My own backup link in a browser with nothing saved: nothing to protect, so it becomes my list once loaded.
  const adopt = source === 'backup' && !saved?.watched.length;
  const revision = ++restoreRevision;
  const presets = presetIndex(ds);
  const savedById = new Map(saved?.watched.map((s) => [s.id, s]) ?? []);
  /** requested id → record (a franchise-merged record may carry a different canonical id; lookups stay by request). */
  const loaded = new Map<number, AnimeRecord>();
  for (const id of shared.watched) {
    const preset = presets.get(id), summary = savedById.get(id), hit = cache.get(id);
    if (preset) loaded.set(id, preset);
    else if (summary && hit) loaded.set(id, recordFromPool(summary, hit.pool));
  }
  const missing = shared.watched.filter((id) => !loaded.has(id));
  store.setState({
    isSharedView: true,
    sharedSource: source,
    ownSavedCount: saved?.watched.length ?? 0,
    watchedAnime: [],
    anchorAnimeId: null,
    pinnedCastByAnime: {},
    locale: shared.locale,
    viewMode: shared.viewMode,
    showSupportingRoles: shared.showSupportingRoles,
    includeSubVoiceActors: shared.includeSubVoiceActors,
    restoring: missing.length > 0,
    restoreProgress: null,
  });
  const start = () => {
    // The sender's order. Distinct shared ids only collapse when they resolve to the very same canonical record.
    const list: AnimeRecord[] = [];
    for (const id of shared.watched) {
      const r = loaded.get(id);
      if (r && !list.some((x) => x.id === r.id)) list.push(r);
    }
    const anchor = list.find((r) => r.id === shared.anchorAnimeId || franchiseMemberIds(r).includes(shared.anchorAnimeId)) ?? list[0];
    store.setState({ watchedAnime: list, anchorAnimeId: anchor?.id ?? null, restoring: false, restoreProgress: null });
    if (anchor) rebuildGraph();
    if (adopt) {
      store.setState({ isSharedView: false, restoredFromBackup: list.length });
      clearShareParam();
    }
  };
  if (!missing.length) return start();

  const progress = trackProgress(revision, source, new Set(shared.watched).size, loaded);
  const pending = new Set(missing);
  void (async () => {
    const shallow = ds.getAnimeShallow
      ? await ds.getAnimeShallow(missing, undefined, { onBatch: (batch) => { for (const r of batch) if (pending.has(r.id)) progress.tick(r.id, r); } })
        .catch(() => new Map<number, AnimeRecord>())
      : new Map<number, AnimeRecord>();
    const partial: number[] = [];
    for (const [id, r] of shallow) {
      loaded.set(id, r);
      progress.tick(id, r); // ids onBatch could not attribute (a cached franchise record under a member id)
      if (ds.peekAnime?.(id) !== r) { provisionalRecords.add(r); partial.push(id); }
    }
    await Promise.allSettled(missing.filter((id) => !loaded.has(id)).map((id) => ds.getAnime(id).then(
      (r) => { loaded.set(id, r); progress.tick(id, r); },
      (err: unknown) => { progress.tick(id, null); throw err; },
    )));
    if (!store.getState().isSharedView) return; // the visitor left the sandbox meanwhile (an adopted backup stays below)
    await progress.connect();
    if (!store.getState().isSharedView) return;
    start();
    let changed = false;
    await Promise.allSettled(partial.map((id) => ds.getAnime(id).then((full) => {
      const current = loaded.get(id);
      if (!current || current === full || !(adopt || store.getState().isSharedView)) return;
      loaded.set(id, full);
      applyRecord(current.id, full);
      changed = true;
    })));
    await genesisSettled();
    if (changed && (adopt || store.getState().isSharedView) && store.getState().graph) rebuildGraph({ extend: true });
  })();
}

function clearShareParam(): void {
  if (typeof location === 'undefined') return;
  const url = new URL(location.href);
  url.searchParams.delete('s');
  url.searchParams.delete('b');
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

/** "내 지도로 덮어쓰기": the shared list becomes the visitor's saved map (persistence resumes and writes it). */
export function saveSharedAsMine(): void {
  store.setState({ isSharedView: false });
  clearShareParam();
}

/** "내 원래 지도로 돌아가기": drop the sandbox and restore exactly what the visitor had saved (or the first-visit defaults). */
export function returnToMyMap(ds: AnimeDataSource): void {
  const saved = loadUserState(own.storage);
  store.getState().closeAnimePreview();
  store.getState().setGraph(null);
  store.setState({ watchedAnime: [], anchorAnimeId: null, pinnedCastByAnime: {} });
  if (saved) restore(ds, saved, own.cache);
  else store.setState({ leftDrawerOpen: false });
  store.setState({ isSharedView: false });
  clearShareParam();
}

/** "내 목록에 병합": the visitor's saved map plus every shared anime it lacks (franchise-aware), kept as their own. */
export function mergeSharedIntoMine(ds: AnimeDataSource): void {
  const saved = loadUserState(own.storage);
  if (!saved) return saveSharedAsMine();
  const savedIds = new Set(saved.watched.flatMap(franchiseMemberIds));
  const presets = presetIndex(ds);
  const extras = store.getState().watchedAnime.filter((r) => !franchiseMemberIds(r).some((id) => savedIds.has(id)));
  // Hand the already-loaded casts to restore() through the cast cache, so the merge needs no network.
  for (const r of extras) {
    const pool = r.fullCastPool ?? r.cast;
    if (pool.length && !presets.has(r.id) && !provisionalRecords.has(r)) own.cache.set(r.id, { savedAt: Date.now(), pool });
  }
  store.getState().setGraph(null);
  store.setState({ watchedAnime: [], anchorAnimeId: null, pinnedCastByAnime: {} });
  restore(ds, { ...saved, watched: [...saved.watched, ...extras.map(toSummary)], hasGeneratedGraph: true }, own.cache);
  store.setState({ isSharedView: false });
  clearShareParam();
}
