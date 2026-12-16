/**
 * Shared state bus (owner: Opus 5.5). codex + agy: read-only.
 *
 * Rules:
 *  - UI calls ACTIONS only; actions update state and forward to the registered GraphEngineHandle.
 *  - Engine writes ONLY through the "engine reporting" actions, and only on discrete events
 *    (genesis step, replay) — NEVER from inside a requestAnimationFrame tick.
 *  - Per-frame readers (canvas loop) use `useGraphStore.getState()`, never hooks.
 */
import { create } from 'zustand';
import { franchiseMemberIds } from '../types/contract';
import type {
  AnimeRecord,
  AnimeSummary,
  CastEntry,
  PinnedCast,
  RestoreProgress,
  GraphOptions,
  DisplayLocale,
  GenesisSpeed,
  GenesisState,
  GraphData,
  GraphEngineHandle,
  RecommendationSet,
  SpotlightState,
  ViewMode,
  VoiceActorRecord,
} from '../types/contract';

const EMPTY: ReadonlySet<string> = new Set();
/**
 * Optimistic records (filmography / recommendation "+" before the full cast arrives). Never written to the cast
 * cache: a reload mid-hydration must re-fetch, not restore a one-character pool as if it were complete.
 */
export const provisionalRecords = new WeakSet<AnimeRecord>();
const EMPTY_IDS: ReadonlySet<number> = new Set();
/** Fewer than this → Generate is disabled (helper hint only, no counters). */
export const MIN_WATCHED = 2;
const RETRACT_MS = 320;

export interface GraphStore {
  /* curation */
  watchedAnime: AnimeRecord[];
  anchorAnimeId: number | null;
  addAnime: (anime: AnimeRecord) => void;
  removeAnime: (animeId: number) => void;
  setAnchor: (animeId: number) => void;
  /** Swap a record in place (list order and anchor preserved) — used when a restored summary gets its cast pool. */
  replaceAnimeRecord: (oldId: number, record: AnimeRecord) => void;
  /**
   * The graph on stage was restored from a saved session: build it instantly (no 1× build-up). One-shot — every
   * `setGraph` clears it, and it never touches the user-facing `genesisSpeed`.
   */
  instantGenesis: boolean;
  /** True while a restored session still waits for cast pools to hydrate (graph restore pending, Generate disabled). */
  restoring: boolean;
  /** Live progress of the full-screen restore (lib/session); null when no restore loader is showing. Display only. */
  restoreProgress: RestoreProgress | null;
  /** The last write to localStorage failed (quota / blocked site data). The drawer says so and points to the backup link. */
  saveFailed: boolean;
  /** "초기화" just cleared this many anime; one "되돌리기" (lib/session `undoReset`) brings them back. Null otherwise. */
  lastCleared: { count: number } | null;
  /** Characters added to the map by hand from the anime inspector (session-only). Flags only — `lib/rebuildGraph.pinCastEntry` also rebuilds. */
  pinnedCastByAnime: PinnedCast;
  pinCast: (animeId: number, entry: CastEntry) => void;
  unpinCast: (animeId: number, characterId: number) => void;

  /* graph */
  graph: GraphData | null;
  /** A graph with `carry` keeps the current selection + recommendation-free state; any other graph resets. */
  setGraph: (graph: GraphData | null) => void;
  /** When true, after the first draw, list additions/removals immediately extend/prune the graph in place. */
  liveUpdate: boolean;
  setLiveUpdate: (enabled: boolean) => void;

  /* in-flight "add to watched list" requests (search rows, preview modal, recommendation nodes) */
  additionNotice: { record: AnimeRecord; requestId: number } | null;
  addingAnimeIds: ReadonlySet<number>;
  addErrors: ReadonlyMap<number, string>;
  markAdding: (animeId: number, adding: boolean, error?: string) => void;

  /** HUD filters. Flags only — `lib/rebuildGraph.setGraphFilter` also rebuilds the graph (carrying positions). */
  showSupportingRoles: boolean;
  includeSubVoiceActors: boolean;
  bridgesOnly: boolean;
  setGraphFilterFlags: (patch: Partial<GraphOptions>) => void;
  /** Always-on name tags on graph nodes (default false so character nodes are not obscured). */
  showNameLabels: boolean;
  setShowNameLabels: (show: boolean) => void;

  /* anime preview modal (search rows + recommendation satellites) */
  animePreview: AnimeSummary | null;
  openAnimePreview: (anime: AnimeSummary) => void;
  closeAnimePreview: () => void;

  /* 성우 검색 → filmography picker */
  seiyuuPicker: VoiceActorRecord | null;
  openSeiyuuPicker: (va: VoiceActorRecord) => void;
  closeSeiyuuPicker: () => void;

  /** Opened from a `?s=` / `?b=` link: a sandbox that never writes the visitor's own saved map until they choose to. */
  isSharedView: boolean;
  /** What the sandbox shows: someone else's map (`?s=`) or the visitor's own backup link (`?b=`). */
  sharedSource: 'share' | 'backup' | 'demo';
  /** While the sandbox is open: how many anime the visitor's own saved list holds (0 = nothing saved yet). */
  ownSavedCount: number;
  /** A backup link was adopted automatically on this visit (no saved list to protect): how many anime it restored. */
  restoredFromBackup: number | null;
  dismissRestoredNotice: () => void;
  /** Share & summary-card modal. */
  shareOpen: boolean;
  setShareOpen: (open: boolean) => void;
  /** Tier-list modal (S…F · 안봄) over the watched list. State lives in lib/tierList. */
  tierListOpen: boolean;
  setTierListOpen: (open: boolean) => void;

  /* main-role recommendation expansion */
  recommendEnabled: boolean;
  setRecommendEnabled: (enabled: boolean) => void;
  recommendations: RecommendationSet | null;
  /** Forwards to the engine FIRST (so node x/y exist), then commits to state. */
  setRecommendations: (set: RecommendationSet | null) => void;
  /** Flags the set `retracting`, lets nodes animate out, then removes it (~320ms). */
  retractRecommendations: () => void;

  /**
   * Graph-node portraits are drawn small at most zoom levels: false → nodes request AniList's 100×150 `medium` file,
   * true → the 230×345 `large` one. Written by the stage only when the zoom settles or the view mode changes.
   */
  hiResImages: boolean;
  /** Below 640 px: App.tsx renders <PhoneShell> instead of the desktop drawers and HUD (D11). */
  isPhone: boolean;
  /** Pixels the phone chrome covers on each edge; the camera frames the map inside the rest. null = desktop defaults. */
  stageInsets: { left: number; top: number; right: number; bottom: number } | null;
  setStageInsets: (insets: { left: number; top: number; right: number; bottom: number } | null) => void;

  /* view */
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  locale: DisplayLocale;
  setLocale: (locale: DisplayLocale) => void;
  /** Bumped after local dev character-name overrides so memoized nodes/inspector repaint in place. */
  nameRevision: number;
  bumpNameRevision: () => void;
  leftDrawerOpen: boolean;
  setLeftDrawerOpen: (open: boolean) => void;

  /* interaction */
  hoveredNodeId: string | null;
  setHoveredNode: (nodeId: string | null) => void;
  selectedNodeId: string | null;
  selectNode: (nodeId: string | null) => void;

  /* playback / physics */
  physicsPaused: boolean;
  togglePhysics: () => void;
  genesisSpeed: GenesisSpeed;
  setGenesisSpeed: (speed: GenesisSpeed) => void;
  replayGenesis: () => void;
  fitView: () => void;
  focusNode: (nodeId: string) => void;

  /* engine reporting (engine-only writers) */
  engine: GraphEngineHandle | null;
  registerEngine: (handle: GraphEngineHandle | null) => void;
  genesis: GenesisState;
  setGenesisState: (patch: Partial<GenesisState>) => void;
  /** Nodes currently spawned on stage. NodeLayer renders exactly these. */
  revealedNodeIds: ReadonlySet<string>;
  /** VA nodes whose 2nd+ anime has spawned (bridge discovered). */
  activeBridgeIds: ReadonlySet<string>;
  revealNodes: (nodeIds: readonly string[], bridgeIds?: readonly string[]) => void;
  resetReveal: () => void;
}

const union = (a: ReadonlySet<string>, b: readonly string[] | undefined): ReadonlySet<string> =>
  !b || b.length === 0 ? a : new Set([...a, ...b]);

export const useGraphStore = create<GraphStore>()((set, get) => ({
  watchedAnime: [],
  anchorAnimeId: null,
  addAnime: (anime) =>
    set((s) => {
      // Franchise-aware dedupe: two canonical entries may never share a member id.
      const incoming = franchiseMemberIds(anime);
      const taken = s.watchedAnime.some((a) => franchiseMemberIds(a).some((id) => incoming.includes(id)));
      return taken
        ? s
        : { watchedAnime: [...s.watchedAnime, anime], anchorAnimeId: s.anchorAnimeId ?? anime.id, lastCleared: null };
    }),
  removeAnime: (animeId) =>
    set((s) => {
      const watchedAnime = s.watchedAnime.filter((a) => a.id !== animeId);
      const anchorAnimeId = s.anchorAnimeId === animeId ? (watchedAnime[0]?.id ?? null) : s.anchorAnimeId;
      const addingAnimeIds = new Set(s.addingAnimeIds);
      const addErrors = new Map(s.addErrors);
      addingAnimeIds.delete(animeId);
      addErrors.delete(animeId);
      const { [animeId]: _dropped, ...pinnedCastByAnime } = s.pinnedCastByAnime;
      return { watchedAnime, anchorAnimeId, addingAnimeIds, addErrors, pinnedCastByAnime,
        additionNotice: s.additionNotice?.record.id === animeId ? null : s.additionNotice };
    }),
  setAnchor: (animeId) => set({ anchorAnimeId: animeId }),
  replaceAnimeRecord: (oldId, record) =>
    set((s) => {
      const i = s.watchedAnime.findIndex((a) => a.id === oldId);
      if (i < 0) return s;
      const watchedAnime = s.watchedAnime.slice();
      watchedAnime[i] = record;
      // A canonical id change (shallow record → franchise root) carries that title's pins along.
      const { [oldId]: pins, ...rest } = s.pinnedCastByAnime;
      const pinnedCastByAnime = record.id !== oldId && pins ? { ...rest, [record.id]: pins } : s.pinnedCastByAnime;
      return { watchedAnime, pinnedCastByAnime, anchorAnimeId: s.anchorAnimeId === oldId ? record.id : s.anchorAnimeId };
    }),
  pinnedCastByAnime: {},
  pinCast: (animeId, entry) =>
    set((s) => {
      const list = s.pinnedCastByAnime[animeId] ?? [];
      if (list.some((e) => e.character.id === entry.character.id)) return s;
      return { pinnedCastByAnime: { ...s.pinnedCastByAnime, [animeId]: [...list, entry] } };
    }),
  unpinCast: (animeId, characterId) =>
    set((s) => {
      const list = s.pinnedCastByAnime[animeId];
      if (!list?.some((e) => e.character.id === characterId)) return s;
      const { [animeId]: _old, ...rest } = s.pinnedCastByAnime;
      const kept = list.filter((e) => e.character.id !== characterId);
      return { pinnedCastByAnime: kept.length ? { ...rest, [animeId]: kept } : rest };
    }),
  restoring: false,
  restoreProgress: null,
  saveFailed: false,
  lastCleared: null,
  instantGenesis: false,

  graph: null,
  liveUpdate: true,
  setLiveUpdate: (enabled) => set({ liveUpdate: enabled }),
  setGraph: (graph) =>
    set((s) => {
      const keep = graph?.carry && s.selectedNodeId && graph.neighbors.has(s.selectedNodeId);
      return {
        graph,
        hoveredNodeId: null,
        selectedNodeId: keep ? s.selectedNodeId : null,
        recommendations: null,
        instantGenesis: false,
        revealedNodeIds: EMPTY,
        activeBridgeIds: EMPTY,
        genesis: { status: 'idle', step: 0, totalSteps: 0 },
      };
    }),

  additionNotice: null,
  addingAnimeIds: EMPTY_IDS,
  addErrors: new Map(),
  markAdding: (animeId, adding, error) =>
    set((s) => {
      const addingAnimeIds = new Set(s.addingAnimeIds);
      if (adding) addingAnimeIds.add(animeId);
      else addingAnimeIds.delete(animeId);
      const addErrors = new Map(s.addErrors);
      if (error) addErrors.set(animeId, error);
      else addErrors.delete(animeId);
      return { addingAnimeIds, addErrors };
    }),

  showSupportingRoles: false,
  includeSubVoiceActors: false,
  bridgesOnly: false,
  setGraphFilterFlags: (patch) => set(patch),
  showNameLabels: false,
  setShowNameLabels: (show) => set({ showNameLabels: show }),

  animePreview: null,
  openAnimePreview: (anime) => set({ animePreview: anime }),
  closeAnimePreview: () => set({ animePreview: null }),

  seiyuuPicker: null,
  openSeiyuuPicker: (va) => set({ seiyuuPicker: va }),
  closeSeiyuuPicker: () => set({ seiyuuPicker: null }),

  isSharedView: false,
  sharedSource: 'share',
  ownSavedCount: 0,
  restoredFromBackup: null,
  dismissRestoredNotice: () => set({ restoredFromBackup: null }),
  shareOpen: false,
  setShareOpen: (open) => set({ shareOpen: open }),
  tierListOpen: false,
  setTierListOpen: (open) => set({ tierListOpen: open }),

  recommendEnabled: false,
  setRecommendEnabled: (enabled) => set({ recommendEnabled: enabled }),
  recommendations: null,
  setRecommendations: (next) => {
    get().engine?.syncRecommendations(next);
    set({ recommendations: next });
  },
  retractRecommendations: () => {
    const current = get().recommendations;
    if (!current || current.retracting) return;
    const retracting: RecommendationSet = { ...current, retracting: true };
    get().engine?.syncRecommendations(retracting);
    set({ recommendations: retracting });
    window.setTimeout(() => {
      if (get().recommendations !== retracting) return;
      get().engine?.syncRecommendations(null);
      set({ recommendations: null });
    }, RETRACT_MS);
  },

  hiResImages: false,
  isPhone: typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches, // no desktop flash on phones
  stageInsets: null,
  setStageInsets: (insets) => {
    const cur = get().stageInsets;
    if (cur && insets && cur.left === insets.left && cur.top === insets.top && cur.right === insets.right && cur.bottom === insets.bottom) return;
    set({ stageInsets: insets });
  },
  viewMode: 'MODE_CHARACTER',
  setViewMode: (mode) => {
    if (get().viewMode === mode) return;
    set({ viewMode: mode });
    get().engine?.setViewMode(mode);
  },
  locale: 'ko',
  setLocale: (locale) => set({ locale }),
  nameRevision: 0,
  bumpNameRevision: () => set((s) => ({ nameRevision: s.nameRevision + 1 })),
  leftDrawerOpen: true,
  setLeftDrawerOpen: (open) => set({ leftDrawerOpen: open }),

  hoveredNodeId: null,
  setHoveredNode: (nodeId) => {
    if (get().hoveredNodeId !== nodeId) set({ hoveredNodeId: nodeId });
  },
  selectedNodeId: null,
  selectNode: (nodeId) => set({ selectedNodeId: nodeId }),

  physicsPaused: false,
  togglePhysics: () => {
    const paused = !get().physicsPaused;
    set({ physicsPaused: paused });
    get().engine?.setPhysicsPaused(paused);
  },
  genesisSpeed: 1,
  setGenesisSpeed: (speed) => {
    set({ genesisSpeed: speed });
    get().engine?.setGenesisSpeed(speed);
  },
  replayGenesis: () => get().engine?.replayGenesis(),
  fitView: () => get().engine?.fitView(),
  focusNode: (nodeId) => get().engine?.focusNode(nodeId),

  engine: null,
  registerEngine: (handle) => set({ engine: handle }),
  genesis: { status: 'idle', step: 0, totalSteps: 0 },
  setGenesisState: (patch) => set((s) => ({ genesis: { ...s.genesis, ...patch } })),
  revealedNodeIds: EMPTY,
  activeBridgeIds: EMPTY,
  revealNodes: (nodeIds, bridgeIds) =>
    set((s) => ({
      revealedNodeIds: union(s.revealedNodeIds, nodeIds),
      activeBridgeIds: union(s.activeBridgeIds, bridgeIds),
    })),
  resetReveal: () => set({ revealedNodeIds: EMPTY, activeBridgeIds: EMPTY }),
}));

/* ------------------------------------------------------------------ */
/* Selectors                                                           */
/* ------------------------------------------------------------------ */

/** The node driving the spotlight: hover wins over selection. */
export const selectSpotlightSource = (s: GraphStore): string | null => s.hoveredNodeId ?? s.selectedNodeId;

const recommendationMembers = new WeakMap<RecommendationSet, ReadonlySet<string>>();
function members(rec: RecommendationSet): ReadonlySet<string> {
  let ids = recommendationMembers.get(rec);
  if (!ids) { ids = new Set(rec.nodes.map(n => n.id)); recommendationMembers.set(rec, ids); }
  return ids;
}
/** 1-hop link between two node ids: graph adjacency plus the recommendation overlay (VA ⇄ satellites). */
const isLinked = (s: GraphStore, a: string, b: string): boolean => {
  if (s.graph?.neighbors.get(a)?.has(b)) return true;
  const rec = s.recommendations;
  if (!rec || rec.status !== 'ready') return false;
  return (a === rec.viaNodeId && members(rec).has(b)) ||
    (b === rec.viaNodeId && members(rec).has(a));
};

/*
 * Two-hop anime focus: pointing at an anime lights its voice actors AND the other anime those actors lead to,
 * because "which anime does this one share actors with?" is what the map is for (SPEC §4: Anime ⇄ Voice Actor ⇄
 * Other Shared Anime). Voice-actor focus stays one hop.
 */
const partnerCache = new WeakMap<GraphData, Map<string, Map<string, number>>>();
/** anime node id → (partner anime node id → number of voice actors the two share). Computed once per graph. */
export function animePartners(graph: GraphData): Map<string, Map<string, number>> {
  let all = partnerCache.get(graph);
  if (!all) {
    all = new Map();
    for (const node of graph.nodes) {
      if (node.kind !== 'ANIME') continue;
      const partners = new Map<string, number>();
      for (const va of graph.neighbors.get(node.id) ?? []) for (const other of graph.neighbors.get(va) ?? []) {
        if (other !== node.id) partners.set(other, (partners.get(other) ?? 0) + 1);
      }
      all.set(node.id, partners);
    }
    partnerCache.set(graph, all);
  }
  return all;
}
const isAnimeId = (id: string) => id.startsWith('anime:');
/** Voice actors `nodeId` shares with the anime under the spotlight; 0 unless both are anime and linked through actors. */
export const selectSharedWithActive =
  (nodeId: string) =>
  (s: GraphStore): number => {
    const active = selectSpotlightSource(s);
    if (!active || !s.graph || active === nodeId || !isAnimeId(active)) return 0;
    return animePartners(s.graph).get(active)?.get(nodeId) ?? 0;
  };

/** Primitive result → a node re-renders only when ITS spotlight state changes. */
export const selectSpotlight =
  (nodeId: string) =>
  (s: GraphStore): SpotlightState => {
    const active = selectSpotlightSource(s);
    if (!active || !s.graph) return 'idle';
    if (active === nodeId) return 'focus';
    return isLinked(s, active, nodeId) ? 'linked' : 'dimmed';
  };

/** True when an edge touches the spotlight source. For per-frame canvas reads. */
export const isEdgeLit = (s: GraphStore, sourceId: string, targetId: string): boolean => {
  const active = selectSpotlightSource(s);
  return !active || active === sourceId || active === targetId;
};

export const selectCanGenerate = (s: GraphStore): boolean =>
  s.watchedAnime.length >= MIN_WATCHED && s.anchorAnimeId !== null && !s.restoring;

/** Every AniList id covered by the watched list (franchise members included) — recommendation exclusion set. */
export const watchedMemberIds = (watched: readonly AnimeRecord[]): Set<number> =>
  new Set(watched.flatMap(franchiseMemberIds));

/** Every AniList id covered by the last applied graph (franchise members included). */
export const graphMemberIds = (graph: GraphData | null): Set<number> =>
  graph ? new Set([...graph.animeById.values()].flatMap(franchiseMemberIds)) : new Set();

/**
 * True when a graph has been drawn and the current watched list's anime membership differs from the last applied graph
 * (ignoring order).
 */
export const selectHasPendingGraphChanges = (s: GraphStore): boolean => {
  if (!s.graph) return false;
  if (s.watchedAnime.length !== s.graph.animeById.size) return true;
  const applied = graphMemberIds(s.graph);
  return s.watchedAnime.some((a) => !s.graph!.animeById.has(a.id) && !franchiseMemberIds(a).some((id) => applied.has(id)));
};
