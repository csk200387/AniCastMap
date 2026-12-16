import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, ArrowUpRight, Check, Crown, Flag, Loader2, Pencil, Plus, RotateCw, Search, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  animeNodeId,
  franchiseMemberIds,
  pickName,
  pickTitle,
  vaIdentityKeys,
  type AnimeDataSource,
  type AnimeNode,
  type AnimeRecord,
  type AnimeSummary,
  type CastEntry,
  type CharacterRecord,
  type CharacterRole,
  type DisplayLocale,
  type FilmographyEntry,
  type GraphData,
  type InspectorDrawerProps,
  type RoleRef,
  type VoiceActorNode,
  type VoiceActorRecord,
} from '../../types/contract';
import { useGraphStore, watchedMemberIds } from '../../store/useGraphStore';
import { addAnimeToWatched, removeWatchedAnime } from '../../lib/addAnime';
import { pinCastEntry, unpinCastEntry } from '../../lib/rebuildGraph';
import { cancelHotPrefetch, hoverIntent, prefetchAnimePreview } from '../../lib/prefetch';
import { animeMeta, roleLabel, useT } from '../../i18n/ui';
import { hasCharacterKoreanOverride } from '../../services/localize';
import { RecommendToggle } from '../hud/RecommendToggle';
import { Avatar } from '../nodes/Avatar';
import { SubBadge } from '../nodes/SubBadge';
import { animeColor, cx, distinctAnimeIds, type AnimeLookup } from '../nodes/nodeTheme';
import {
  CharacterNameReportModal,
  DevCharacterNameEditor,
  type CharacterNameReportTarget,
} from './CharacterNameModals';

const DRAWER_SPRING = { type: 'spring', stiffness: 340, damping: 32 } as const;
const MAX_FILMOGRAPHY = 24;
const ROLE_ORDER: Record<CharacterRole, number> = { MAIN: 0, SUPPORTING: 1, BACKGROUND: 2 };
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50';
const sectionTitle = 'text-[11.5px] font-semibold tracking-[-0.01em] text-zinc-400';

const isAbortError = (err: unknown): boolean => err instanceof DOMException && err.name === 'AbortError';
const bestRole = (a: CharacterRole, b: CharacterRole): CharacterRole => (ROLE_ORDER[a] <= ROLE_ORDER[b] ? a : b);

/** One anime, every character this VA voices there ("Alluka Zoldyck / Nanika"). */
export interface AnimeRoles {
  anime: AnimeSummary | undefined;
  animeId: number;
  characters: CharacterRecord[];
  role: CharacterRole;
  /** Set when EVERY credit here is a childhood / alternate (sub) voice. */
  sub?: RoleRef['sub'];
}

function groupRoles(roles: readonly RoleRef[], animeById: AnimeLookup): AnimeRoles[] {
  const out = new Map<number, AnimeRoles>();
  for (const r of roles) {
    const g = out.get(r.animeId);
    if (!g) out.set(r.animeId, { anime: animeById?.get(r.animeId), animeId: r.animeId, characters: [r.character], role: r.role, sub: r.sub });
    else {
      if (!g.characters.some((c) => c.id === r.character.id)) g.characters.push(r.character);
      g.role = bestRole(g.role, r.role);
      if (!r.sub) g.sub = undefined;
    }
  }
  return [...out.values()];
}

function rolesFromWatched(
  va: VoiceActorRecord,
  watched: readonly AnimeRecord[],
  fallbackRoles: readonly RoleRef[],
  filmography: readonly FilmographyEntry[],
  animeById: AnimeLookup,
): AnimeRoles[] {
  const keys = new Set(vaIdentityKeys(va));
  const sameVa = (other: VoiceActorRecord | null | undefined) => !!other && vaIdentityKeys(other).some((k) => keys.has(k));
  const byAnime = new Map<number, RoleRef[]>();
  for (const r of fallbackRoles) {
    const list = byAnime.get(r.animeId) ?? [];
    list.push(r);
    byAnime.set(r.animeId, list);
  }
  const refs: RoleRef[] = [];
  for (const anime of watched) {
    const fromGraph = byAnime.get(anime.id);
    if (fromGraph?.length) {
      refs.push(...fromGraph);
      continue;
    }
    const pool = anime.fullCastPool ?? anime.cast;
    let matched = false;
    for (const c of pool) {
      if (sameVa(c.voiceActor)) {
        refs.push({ animeId: anime.id, character: c.character, role: c.role });
        matched = true;
      } else {
        const sub = c.subVoiceActors?.find((s) => sameVa(s.voiceActor));
        if (sub) {
          refs.push({ animeId: anime.id, character: c.character, role: c.role, sub: { kind: sub.kind, roleNote: sub.roleNote } });
          matched = true;
        }
      }
    }
    if (!matched) {
      const members = new Set(franchiseMemberIds(anime));
      for (const e of filmography) {
        if (franchiseMemberIds(e.anime).some((id) => members.has(id))) {
          refs.push({ animeId: anime.id, character: e.character, role: e.role });
        }
      }
    }
  }
  const lookup = new Map<number, AnimeSummary>(animeById ?? []);
  for (const a of watched) if (!lookup.has(a.id)) lookup.set(a.id, a);
  return groupRoles(refs, lookup);
}

/** One row per anime (best role first, then AniList popularity order). `exclude`: anime ids to leave out. */
export function groupFilmography(entries: readonly FilmographyEntry[], exclude: ReadonlySet<number> = new Set(), limit = Infinity): AnimeRoles[] {
  const out = new Map<number, AnimeRoles>();
  for (const e of entries) {
    // Already shown under "Roles in your list" → never repeat it in the broader filmography.
    if (franchiseMemberIds(e.anime).some((id) => exclude.has(id))) continue;
    const g = out.get(e.anime.id);
    if (!g) out.set(e.anime.id, { anime: e.anime, animeId: e.anime.id, characters: [e.character], role: e.role });
    else {
      if (!g.characters.some((c) => c.id === e.character.id)) g.characters.push(e.character);
      g.role = bestRole(g.role, e.role);
    }
  }
  return [...out.values()].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]).slice(0, limit);
}

const joinNames = (chars: readonly CharacterRecord[], locale: DisplayLocale) =>
  chars.map((c) => pickName(c.name, locale)).join(' / ');

function CloseButton({ onClose, isPhone = false }: { onClose: () => void; isPhone?: boolean }) {
  const t = useT();
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      onClick={onClose}
      aria-label={t.close}
      title={t.close}
      className={cx(
        'flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-zinc-400 transition-colors hover:border-white/25 hover:text-white',
        isPhone ? 'h-11 w-11' : 'h-7 w-7',
        FOCUS_RING,
      )}
    >
      <X size={isPhone ? 16 : 14} aria-hidden="true" />
    </motion.button>
  );
}

export interface InspectorPanelProps {
  node: AnimeNode | VoiceActorNode;
  graph: GraphData;
  dataSource: AnimeDataSource;
  onClose?: () => void;
  onFocusAnime?: (animeId: number) => void;
  onFocusCluster?: () => void;
  onSelectVA?: (vaNodeId: string) => void;
  variant?: 'desktop' | 'phone';
  /** Optional button in the inspector header (e.g. the phone sheet's collapse). */
  extraHeaderAction?: ReactNode;
}

export function InspectorPanel({
  node,
  graph,
  dataSource,
  onClose,
  onFocusAnime,
  onFocusCluster,
  onSelectVA,
  variant = 'desktop',
  extraHeaderAction,
}: InspectorPanelProps) {
  const locale = useGraphStore((s) => s.locale);
  const selectNode = useGraphStore((s) => s.selectNode);
  const focusNode = useGraphStore((s) => s.focusNode);

  if (node.kind === 'VOICE_ACTOR') {
    return (
      <VoiceActorInspector
        key={node.id}
        node={node}
        locale={locale}
        animeById={graph.animeById}
        dataSource={dataSource}
        variant={variant}
        onClose={onClose}
        onFocusAnime={(animeId) => (onFocusAnime ? onFocusAnime(animeId) : focusNode(animeNodeId(animeId)))}
        extraHeaderAction={extraHeaderAction}
      />
    );
  }

  return (
    <AnimeInspector
      key={node.id}
      node={node}
      locale={locale}
      neighbors={graph.neighbors.get(node.id)}
      allNodes={graph.nodes}
      dataSource={dataSource}
      variant={variant}
      onClose={onClose}
      onSelectVA={(id) => (onSelectVA ? onSelectVA(id) : selectNode(id))}
      onFocusCluster={() => (onFocusCluster ? onFocusCluster() : focusNode(node.id))}
      extraHeaderAction={extraHeaderAction}
    />
  );
}

export function InspectorDrawer({ dataSource }: InspectorDrawerProps) {
  const t = useT();
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const graph = useGraphStore((s) => s.graph);
  const selectNode = useGraphStore((s) => s.selectNode);
  const focusNode = useGraphStore((s) => s.focusNode);

  const selectedNode = useMemo(
    () => (selectedNodeId && graph ? graph.nodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [selectedNodeId, graph],
  );

  return (
    <div className="pointer-events-none fixed inset-0 z-30">
      <AnimatePresence>
        {selectedNode && graph && (
          <motion.aside
            key="inspector-drawer"
            initial={{ x: 380, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 380, opacity: 0 }}
            transition={DRAWER_SPRING}
            aria-label={selectedNode.kind === 'VOICE_ACTOR' ? t.seiyuu : t.castInGraph}
            className="sc-panel pointer-events-auto absolute inset-y-0 right-0 flex w-[380px] max-w-[calc(100vw-24px)] flex-col overflow-hidden border-l border-line"
          >
            <InspectorPanel
              node={selectedNode}
              graph={graph}
              dataSource={dataSource}
              onClose={() => selectNode(null)}
              onFocusAnime={(animeId) => focusNode(animeNodeId(animeId))}
              onSelectVA={(id) => selectNode(id)}
              onFocusCluster={() => focusNode(selectedNode.id)}
            />
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Voice actor deep-dive                                               */
/* ------------------------------------------------------------------ */

interface VoiceActorInspectorProps {
  node: VoiceActorNode;
  locale: DisplayLocale;
  animeById: AnimeLookup;
  dataSource: InspectorDrawerProps['dataSource'];
  variant?: 'desktop' | 'phone';
  onClose?: () => void;
  onFocusAnime: (animeId: number) => void;
  extraHeaderAction?: ReactNode;
}

function VoiceActorInspector({
  node,
  locale,
  animeById,
  dataSource,
  variant = 'desktop',
  onClose,
  onFocusAnime,
  extraHeaderAction,
}: VoiceActorInspectorProps) {
  const t = useT();
  const isPhone = variant === 'phone';
  const watched = useGraphStore(useShallow((s) => s.watchedAnime));
  const liveUpdate = useGraphStore((s) => s.liveUpdate);
  const openAnimePreview = useGraphStore((s) => s.openAnimePreview);
  const addingIds = useGraphStore((s) => s.addingAnimeIds);
  useGraphStore((s) => s.nameRevision);
  const [editingAnimeId, setEditingAnimeId] = useState<number | null>(null);
  const [reportTarget, setReportTarget] = useState<CharacterNameReportTarget | null>(null);
  const { voiceActor, roles, degree } = node;
  const primaryColor = animeColor(animeById, roles[0]?.animeId);
  const isBridge = degree >= 2;

  const primaryName = pickName(voiceActor.name, locale);
  // One subtle secondary line in the native script (or romaji when already reading Japanese).
  const secondary = locale === 'ja' ? voiceActor.name.full : voiceActor.name.native;

  // Warm (hover / idle prefetch) → rendered in the first frame, no skeleton.
  const [filmography, setFilmography] = useState<FilmographyEntry[]>(() => dataSource.peekVoiceActorFilmography?.(voiceActor.id) ?? []);
  const [loading, setLoading] = useState(() => !dataSource.peekVoiceActorFilmography?.(voiceActor.id));
  const [failed, setFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    if (!dataSource.peekVoiceActorFilmography?.(voiceActor.id)) setLoading(true);
    setFailed(false);
    dataSource
      .getVoiceActorFilmography(voiceActor.id, controller.signal)
      .then((entries) => {
        if (controller.signal.aborted) return;
        setFilmography(entries);
        setLoading(false);
        // Labels the local dictionary could only transliterate are patched in later; never blocks the list.
        dataSource.refineFilmographyNames?.(entries, controller.signal).then(
          (changed) => { if (changed && !controller.signal.aborted) setFilmography([...entries]); },
          () => undefined,
        );
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setFailed(true);
        setLoading(false);
      });
    return () => controller.abort();
  }, [voiceActor.id, dataSource, retryToken]);

  const watchedRoles = useMemo(
    () => rolesFromWatched(voiceActor, watched, roles, filmography, animeById),
    [voiceActor, watched, roles, filmography, animeById],
  );
  const broader = useMemo(() => groupFilmography(filmography, watchedMemberIds(watched), MAX_FILMOGRAPHY), [filmography, watched]);

  const roleCount = watchedRoles.reduce((sum, g) => sum + g.characters.length, 0);
  const effectiveDegree = watchedRoles.length;
  const meta = [t.metaWatched(effectiveDegree), t.metaRoles(roleCount), effectiveDegree >= 2 || isBridge ? t.bridgeVa : null].filter(Boolean).join(' · ');

  return (
    <>
      <header className="shrink-0 border-b border-white/8 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border border-white/20">
              <Avatar loading="lazy" src={voiceActor.image} name={voiceActor.name.full} color={primaryColor} alt={primaryName} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-[16px] font-semibold tracking-[-0.02em] text-white">{primaryName}</h2>
              {secondary && secondary !== primaryName && (
                <p className="mt-0.5 truncate text-[11.5px] text-zinc-500">{secondary}</p>
              )}
              <p className="mt-1.5 text-[11.5px] text-zinc-400">{meta}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {extraHeaderAction}
            {onClose && <CloseButton onClose={onClose} isPhone={isPhone} />}
          </div>
        </div>
        <div className="mt-3.5">
          <RecommendToggle variant="inspector" />
        </div>
      </header>

      <div className="sc-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
        <section aria-label={t.rolesInList}>
          <h3 className={cx(sectionTitle, 'mb-1.5')}>{t.rolesInList}</h3>
          <div className="flex flex-col">
            {watchedRoles.map((g) => {
              const color = g.anime?.color ?? animeColor(animeById, g.animeId);
              const animeTitle = g.anime ? pickTitle(g.anime.title, locale) : `#${g.animeId}`;
              const lead = g.characters[0];
              const inGraph = animeById?.has(g.animeId) ?? false;
              const isEditing = import.meta.env.DEV && editingAnimeId === g.animeId;
              const smallIconBtn = cx(
                'flex shrink-0 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-white/10 hover:text-white',
                isPhone ? 'h-11 w-11' : 'h-7 w-7',
                FOCUS_RING,
              );
              return (
                <div
                  key={g.animeId}
                  style={{ '--row-color': color } as React.CSSProperties}
                  className={cx('sc-row flex flex-col gap-1 rounded-md py-1.5 pl-3', isPhone && 'min-h-[60px]')}
                >
                  <div className="flex w-full items-center gap-1">
                    <button
                      type="button"
                      disabled={!inGraph}
                      onClick={() => inGraph && onFocusAnime(g.animeId)}
                      className={cx(
                        'flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-0.5 text-left',
                        inGraph ? 'cursor-pointer' : 'cursor-default',
                        FOCUS_RING,
                      )}
                    >
                      <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-white/12">
                        {lead && <Avatar loading="lazy" src={lead.image} name={lead.name.full} color={color} alt={pickName(lead.name, locale)} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium text-white">{joinNames(g.characters, locale)}</span>
                          <span className={cx('sc-role shrink-0', `sc-role--${g.role.toLowerCase()}`)}>{roleLabel(t, g.role)}</span>
                          {g.sub && <SubBadge sub={g.sub} className="shrink-0" />}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-zinc-500">{animeTitle}</div>
                      </div>
                    </button>
                    {locale === 'ko' && g.characters.length > 0 && (
                      <>
                        {import.meta.env.DEV && (
                          <button
                            type="button"
                            onClick={() => setEditingAnimeId((cur) => (cur === g.animeId ? null : g.animeId))}
                            aria-label={t.nameEdit}
                            title={t.nameEdit}
                            className={cx(smallIconBtn, isEditing && 'bg-white/10 text-[#7cf3ff]')}
                          >
                            <Pencil size={isPhone ? 14 : 12} aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setReportTarget({
                              characters: g.characters,
                              animeId: g.animeId,
                              animeTitle,
                              animeColor: color,
                            })
                          }
                          aria-label={t.nameReport}
                          title={t.nameReport}
                          className={smallIconBtn}
                        >
                          <Flag size={isPhone ? 14 : 12} aria-hidden="true" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => removeWatchedAnime(g.animeId)}
                      aria-label={`${animeTitle} · ${t.remove}`}
                      title={t.remove}
                      className={smallIconBtn}
                    >
                      <X size={isPhone ? 15 : 13} aria-hidden="true" />
                    </button>
                  </div>
                  {isEditing && (
                    <DevCharacterNameEditor
                      characters={g.characters}
                      isPhone={isPhone}
                      onClose={() => setEditingAnimeId(null)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section aria-label={t.filmography}>
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className={sectionTitle}>{t.filmography}</h3>
            {!loading && !failed && <span className="font-mono text-[10.5px] text-zinc-500">{broader.length}</span>}
          </div>

          {loading ? (
            <div className="flex flex-col">
              <p role="status" className="mb-1.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Loader2 size={12} className="animate-spin text-[#7cf3ff] motion-reduce:animate-none" aria-hidden="true" />
                {t.filmographyLoading}
              </p>
              <div className="sc-loading-strip mb-1 h-[2px] rounded-full" aria-hidden="true" />
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="sc-row flex items-center gap-2.5 py-2 pl-3" aria-hidden="true">
                  <div className="sc-skeleton h-12 w-9 shrink-0 rounded-md" />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <div className="sc-skeleton h-2.5 w-4/5 rounded" />
                    <div className="sc-skeleton h-2 w-3/5 rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : failed ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 p-3 text-[11.5px] text-zinc-300">
              <span className="flex items-center gap-1.5">
                <AlertCircle size={14} aria-hidden="true" />
                {t.loadFailed}
              </span>
              <button
                type="button"
                onClick={() => setRetryToken((n) => n + 1)}
                className={cx(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 px-2.5 text-[11px] font-medium whitespace-nowrap break-keep text-white hover:bg-white/10',
                  isPhone ? 'min-h-[44px] py-2' : 'py-1',
                  FOCUS_RING,
                )}
              >
                <RotateCw size={12} aria-hidden="true" />
                {t.retry}
              </button>
            </div>
          ) : broader.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-[11.5px] text-zinc-500">{t.filmographyEmpty}</p>
          ) : (
            <div className="flex flex-col">
              {broader.map((g) => {
                const anime = g.anime!;
                const title = pickTitle(anime.title, locale);
                const adding = addingIds.has(anime.id);
                const lead = filmography.find((e) => e.anime.id === g.animeId && e.role === g.role) ?? filmography.find((e) => e.anime.id === g.animeId);
                const onAdd = () => {
                  cancelHotPrefetch();
                  void addAnimeToWatched(dataSource, anime, {
                    seed: lead && { character: lead.character, role: lead.role, voiceActor },
                  });
                };
                return (
                  <div
                    key={g.animeId}
                    style={{ "--row-color": anime.color } as React.CSSProperties}
                    className={cx("sc-row flex items-center gap-2 rounded-md py-1.5 pr-1 pl-3", isPhone && "min-h-[64px]")}
                    {...(isPhone ? {} : hoverIntent(() => prefetchAnimePreview(dataSource, anime.id)))}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        cancelHotPrefetch();
                        openAnimePreview(anime);
                      }}
                      className={cx("flex min-h-[44px] min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md py-0.5 text-left", FOCUS_RING)}
                    >
                      <div className="relative h-12 w-9 shrink-0 overflow-hidden rounded-md border border-white/12">
                        <Avatar loading="lazy" src={anime.coverImage} name={anime.title.romaji} color={anime.color} alt={title} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-1 text-[12.5px] font-medium text-white">{title}</div>
                        <div className="mt-0.5 truncate text-[11px] text-zinc-400">{joinNames(g.characters, locale)}</div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-zinc-500">
                          {anime.seasonYear && <span className="font-mono">{anime.seasonYear}</span>}
                          <span>{roleLabel(t, g.role)}</span>
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={onAdd}
                      disabled={adding}
                      aria-label={`${liveUpdate ? t.recAddToGraph : t.addToWatched}: ${title}`}
                      title={liveUpdate ? t.recAddToGraph : t.addToWatched}
                      className={cx(
                        "flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/12 text-zinc-200 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white disabled:cursor-wait disabled:opacity-70",
                        isPhone ? "h-11 w-11" : "h-8 w-8",
                        FOCUS_RING,
                      )}
                    >
                      {adding ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={isPhone ? 16 : 14} strokeWidth={2.4} aria-hidden="true" />}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
      <CharacterNameReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Anime cluster inspector                                             */
/* ------------------------------------------------------------------ */

interface AnimeInspectorProps {
  node: AnimeNode;
  locale: DisplayLocale;
  neighbors: ReadonlySet<string> | undefined;
  allNodes: ReadonlyArray<AnimeNode | VoiceActorNode>;
  dataSource: AnimeDataSource;
  variant?: 'desktop' | 'phone';
  onClose?: () => void;
  onSelectVA: (vaNodeId: string) => void;
  onFocusCluster: () => void;
  extraHeaderAction?: ReactNode;
}

/** Rows rendered per "show more" step — long-runners list hundreds of background characters. */
const CAST_PAGE = 120;
type CastFilter = 'ALL' | CharacterRole;
const CAST_FILTERS: readonly CastFilter[] = ['ALL', 'MAIN', 'SUPPORTING', 'BACKGROUND'];
const searchKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const castHaystack = (e: CastEntry) =>
  searchKey(
    [e.character.name, e.voiceActor?.name, ...(e.subVoiceActors ?? []).map((s) => s.voiceActor.name)]
      .flatMap((n) => (n ? [n.full, n.native ?? '', n.ko ?? ''] : []))
      .join('|'),
  );

function AnimeInspector({
  node,
  locale,
  neighbors,
  allNodes,
  dataSource,
  variant = 'desktop',
  onClose,
  onSelectVA,
  onFocusCluster,
  extraHeaderAction,
}: AnimeInspectorProps) {
  const t = useT();
  const isPhone = variant === 'phone';
  const animeById = useGraphStore((s) => s.graph?.animeById);
  const record = useGraphStore((s) => s.watchedAnime.find((a) => a.id === node.anime.id));
  const pins = useGraphStore((s) => s.pinnedCastByAnime[node.anime.id]);
  const nameRevision = useGraphStore((s) => s.nameRevision);
  const [editingCharId, setEditingCharId] = useState<number | null>(null);
  const [reportTarget, setReportTarget] = useState<CharacterNameReportTarget | null>(null);
  const { anime, isAnchor } = node;
  const title = pickTitle(anime.title, locale);
  const secondary = locale === 'ja' ? (anime.title.english ?? anime.title.romaji) : anime.title.native;

  // The watched record's pool renders in the first frame; every page of the full cast streams in on top of it.
  const [fetched, setFetched] = useState<CastEntry[] | null>(() => dataSource.peekAnimeFullCast?.(anime.id) ?? null);
  const [status, setStatus] = useState<'loading' | 'done' | 'failed'>(() =>
    !dataSource.getAnimeFullCast || dataSource.peekAnimeFullCast?.(anime.id) ? 'done' : 'loading',
  );
  const [retryToken, setRetryToken] = useState(0);
  const [filter, setFilter] = useState<CastFilter>('ALL');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(CAST_PAGE);

  // Keyed by id: every graph rebuild (e.g. after a pin) hands a fresh summary object that must not restart paging.
  useEffect(() => {
    if (!dataSource.getAnimeFullCast) return;
    const controller = new AbortController();
    if (!dataSource.peekAnimeFullCast?.(anime.id)) setStatus('loading');
    dataSource
      .getAnimeFullCast(anime, controller.signal, (list) => { if (!controller.signal.aborted) setFetched(list); })
      .then((list) => {
        if (controller.signal.aborted) return;
        setFetched(list);
        setStatus('done');
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setStatus('failed'); // offline / rate limited: keep the record's pool + whatever pages arrived
      });
    return () => controller.abort();
  }, [anime.id, dataSource, retryToken]);

  /** Fetched entries win; the record's pool and the pins fill whatever the fetch has not (yet) delivered. */
  const cast = useMemo(() => {
    const byId = new Map<number, CastEntry>();
    for (const e of [...(fetched ?? []), ...(record?.fullCastPool ?? record?.cast ?? []), ...(pins ?? [])]) {
      if (!byId.has(e.character.id)) byId.set(e.character.id, e);
    }
    return [...byId.values()].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  }, [fetched, record, pins]);

  /** character id → the VA node drawing it for THIS anime (a primary credit beats a sub credit). */
  const onMap = useMemo(() => {
    const out = new Map<number, VoiceActorNode>();
    for (const n of allNodes) {
      if (n.kind !== 'VOICE_ACTOR') continue;
      for (const r of n.roles) if (r.animeId === anime.id && (!r.sub || !out.has(r.character.id))) out.set(r.character.id, n);
    }
    return out;
  }, [allNodes, anime.id]);
  const pinnedIds = useMemo(() => new Set(pins?.map((e) => e.character.id)), [pins]);

  const counts = useMemo(() => {
    const c: Record<CastFilter, number> = { ALL: cast.length, MAIN: 0, SUPPORTING: 0, BACKGROUND: 0 };
    for (const e of cast) c[e.role]++;
    return c;
  }, [cast]);
  const haystacks = useMemo(() => new Map(cast.map((e) => [e.character.id, castHaystack(e)])), [cast, nameRevision]);
  const needle = searchKey(query);
  const shown = useMemo(
    () => cast.filter((e) => (filter === 'ALL' || e.role === filter) && (!needle || haystacks.get(e.character.id)!.includes(needle))),
    [cast, filter, needle, haystacks],
  );

  const castVAs = useMemo(
    () =>
      allNodes.filter(
        (n): n is VoiceActorNode =>
          n.kind === 'VOICE_ACTOR' && (neighbors ? neighbors.has(n.id) : n.roles.some((r) => r.animeId === anime.id)),
      ),
    [allNodes, neighbors, anime.id],
  );
  const bridgeCount = castVAs.filter((v) => v.degree >= 2).length;
  const meta = [animeMeta(t, anime), t.metaCast(castVAs.length), bridgeCount ? t.metaBridges(bridgeCount) : null]
    .filter(Boolean)
    .join(' · ');

  const actions = (
    <div className="flex shrink-0 items-center gap-1.5">
      {extraHeaderAction}
      <motion.button
        type="button"
        whileTap={{ scale: 0.97 }}
        onClick={onFocusCluster}
        aria-label={t.focusCluster}
        title={t.focusCluster}
        className={cx(
          'flex cursor-pointer items-center justify-center rounded-lg border border-white/10 text-zinc-400 transition-colors hover:border-white/25 hover:text-white',
          isPhone ? 'h-11 w-11' : 'h-8 w-8',
          FOCUS_RING,
        )}
      >
        <ArrowUpRight size={isPhone ? 16 : 14} aria-hidden="true" />
      </motion.button>
      {onClose && <CloseButton onClose={onClose} isPhone={isPhone} />}
    </div>
  );

  const content = (
    <>
      <header className="shrink-0 border-b border-white/8 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-3.5">
            <div className="relative h-24 w-[68px] shrink-0 overflow-hidden rounded-lg border border-white/15">
              <Avatar loading="lazy" src={anime.coverImage} name={anime.title.romaji} color={anime.color} alt={title} />
              <span className="absolute inset-y-0 right-0 w-[2px]" style={{ background: anime.color }} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              {isAnchor && (
                <span className="sc-role sc-role--anchor mb-1.5">
                  <Crown size={9} className="fill-current" aria-hidden="true" />
                  {t.favorite}
                </span>
              )}
              <h2 className={cx('text-[15px] leading-snug font-semibold tracking-[-0.02em] text-white', isPhone ? 'wrap-anywhere' : 'line-clamp-2')}>
                {title}
              </h2>
              {secondary && secondary !== title && (
                <p className={cx('mt-0.5 text-[11.5px] text-zinc-500', isPhone ? 'wrap-anywhere' : 'truncate')}>{secondary}</p>
              )}
              <p className="mt-1.5 text-[11.5px] leading-[15px] text-zinc-400">{meta}</p>
            </div>
          </div>
          {!isPhone && actions}
        </div>
      </header>

      <div className={cx('flex flex-col p-4', !isPhone && 'sc-scroll min-h-0 flex-1 overflow-y-auto')}>
        <div className="sticky -top-4 z-10 -mx-4 -mt-4 flex flex-col gap-2 bg-panel px-4 pt-4 pb-2.5">
          <h3 className={cx(sectionTitle, 'flex items-baseline justify-between')}>
            {t.fullCast}
            <span className="font-mono text-[10.5px] font-normal text-zinc-500">{cast.length}</span>
          </h3>
          <label className="relative block">
            <span className="sr-only">{t.castSearch}</span>
            <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setLimit(CAST_PAGE); }}
              placeholder={t.castSearch}
              className={cx(
                'w-full rounded-lg border border-white/10 bg-white/[0.03] pr-2.5 pl-8 text-white placeholder:text-zinc-500 focus:border-white/30 focus:outline-none',
                isPhone ? 'h-11 text-[16px]' : 'h-8 text-[12px]',
              )}
            />
          </label>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.fullCast}>
            {CAST_FILTERS.filter((f) => f === 'ALL' || counts[f] > 0).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => { setFilter(f); setLimit(CAST_PAGE); }}
                className={cx(
                  'inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors',
                  isPhone ? 'min-h-[36px]' : 'py-1',
                  filter === f ? 'border-white/40 bg-white/10 text-white' : 'border-white/10 text-zinc-400 hover:border-white/25 hover:text-white',
                  FOCUS_RING,
                )}
              >
                {f === 'ALL' ? t.castAll : roleLabel(t, f)}
                <span className="font-mono text-[10px] text-zinc-500">{counts[f]}</span>
              </button>
            ))}
          </div>
          {status === 'loading' && (
            <div role="status" className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-zinc-400">
                <span className="flex items-center gap-1.5">
                  <Loader2 size={12} className="animate-spin text-[#7cf3ff] motion-reduce:animate-none" aria-hidden="true" />
                  {t.castLoading(cast.length)}
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  {CAST_FILTERS.filter((f) => f !== 'ALL').map((f) => `${roleLabel(t, f)} ${counts[f]}`).join(' · ')}
                </span>
              </div>
              <div className="sc-loading-strip h-[2px] rounded-full" aria-hidden="true" />
            </div>
          )}
          {status === 'failed' && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400" role="status">
              <span className="flex min-w-0 items-center gap-1.5">
                <AlertCircle size={12} className="shrink-0" aria-hidden="true" />
                {t.castLoadFailed}
              </span>
              <button
                type="button"
                onClick={() => setRetryToken((n) => n + 1)}
                className={cx(
                  'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-white/15 px-2 text-[11px] font-medium whitespace-nowrap text-white hover:bg-white/10',
                  isPhone ? 'min-h-[44px]' : 'py-0.5',
                  FOCUS_RING,
                )}
              >
                <RotateCw size={11} aria-hidden="true" />
                {t.retry}
              </button>
            </div>
          )}
        </div>

        {status === 'loading' && !cast.length ? (
          <div className="flex flex-col" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className={cx('sc-row flex items-center gap-2.5 py-2 pl-3', isPhone && 'min-h-[60px]')}>
                <div className="flex shrink-0 items-center">
                  <div className="sc-skeleton h-10 w-10 rounded-lg" />
                  <div className="sc-skeleton -ml-2.5 h-10 w-10 rounded-full border-2 border-panel" />
                </div>
                <div className="flex flex-1 flex-col gap-1.5">
                  <div className="sc-skeleton h-2.5 w-1/2 rounded" />
                  <div className="sc-skeleton h-2 w-1/3 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : shown.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-[11.5px] text-zinc-500">
            {t.castNoMatch}
          </p>
        ) : (
          shown.slice(0, limit).map((entry) => (
            <CastRow
              key={entry.character.id}
              entry={entry}
              anime={anime}
              va={onMap.get(entry.character.id)}
              pinned={pinnedIds.has(entry.character.id)}
              animeById={animeById}
              locale={locale}
              isPhone={isPhone}
              onSelectVA={onSelectVA}
              editing={import.meta.env.DEV && editingCharId === entry.character.id}
              onToggleEdit={
                import.meta.env.DEV
                  ? () => setEditingCharId((cur) => (cur === entry.character.id ? null : entry.character.id))
                  : undefined
              }
              onReport={() =>
                setReportTarget({
                  characters: [entry.character],
                  animeId: anime.id,
                  animeTitle: title,
                  animeColor: anime.color,
                })
              }
            />
          ))
        )}
        {shown.length > limit && (
          <button
            type="button"
            onClick={() => setLimit((n) => n + CAST_PAGE)}
            className={cx(
              'mt-2 cursor-pointer rounded-lg border border-white/10 px-3 text-[11.5px] font-medium text-zinc-300 hover:border-white/25 hover:text-white',
              isPhone ? 'min-h-[44px]' : 'py-2',
              FOCUS_RING,
            )}
          >
            {t.castShowMore(Math.min(CAST_PAGE, shown.length - limit))}
          </button>
        )}
      </div>
      <CharacterNameReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
    </>
  );

  if (!isPhone) return content;

  return (
    <>
      <div className="flex shrink-0 justify-end border-b border-white/8 px-4 py-2">
        {actions}
      </div>
      <div className="sc-scroll min-h-0 flex-1 overflow-y-auto">
        {content}
      </div>
    </>
  );
}

interface CastRowProps {
  entry: CastEntry;
  anime: AnimeSummary;
  /** The VA node drawing this character for `anime`; undefined → not on the map. */
  va: VoiceActorNode | undefined;
  pinned: boolean;
  animeById: AnimeLookup;
  locale: DisplayLocale;
  isPhone: boolean;
  onSelectVA: (vaNodeId: string) => void;
  editing?: boolean;
  onToggleEdit?: () => void;
  onReport?: () => void;
}

/** One character of the full cast: on the map → selects its VA node; off the map → "+" adds it. */
function CastRow({ entry, anime, va, pinned, animeById, locale, isPhone, onSelectVA, editing = false, onToggleEdit, onReport }: CastRowProps) {
  const t = useT();
  // Graph nodes are voice-actor based: a character without a primary JP voice can still ride its sub voice.
  const sub = entry.voiceActor ? undefined : entry.subVoiceActors?.[0];
  const voice = va?.voiceActor ?? entry.voiceActor ?? sub?.voiceActor ?? null;
  const charName = pickName(entry.character.name, locale);
  const vaName = voice ? pickName(voice.name, locale) : t.castNoVa;
  const isBridge = (va?.degree ?? 0) >= 2;
  const others = va ? distinctAnimeIds(va.roles).filter((id) => id !== anime.id) : [];
  const overridden = import.meta.env.DEV && locale === 'ko' && hasCharacterKoreanOverride(entry.character.id);
  const iconButton = cx(
    'flex shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors',
    isPhone ? 'h-11 w-11' : 'h-8 w-8',
    FOCUS_RING,
  );
  const subtleIconButton = cx(
    'flex shrink-0 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-white/10 hover:text-white',
    isPhone ? 'h-11 w-11' : 'h-7 w-7',
    FOCUS_RING,
  );
  return (
    <div
      style={va ? ({ '--row-color': anime.color } as React.CSSProperties) : undefined}
      className={cx('sc-row flex flex-col gap-1.5 rounded-md py-2 pr-1 pl-3', isPhone && 'min-h-[60px]')}
    >
      <div className="flex w-full items-center gap-1.5">
        <button
          type="button"
          disabled={!va}
          onClick={va ? () => onSelectVA(va.id) : undefined}
          className={cx('flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left', va ? 'cursor-pointer' : 'cursor-default', FOCUS_RING)}
        >
          <div className={cx('relative flex shrink-0 items-center', !va && 'opacity-75')}>
            <div className="relative h-10 w-10 overflow-hidden rounded-lg border border-white/15">
              <Avatar loading="lazy" src={entry.character.image} name={entry.character.name.full} color={anime.color} alt={charName} />
            </div>
            {/* Bridge actors keep the map's cyan bridge outline here too. */}
            <div className={cx('relative -ml-2.5 h-10 w-10 overflow-hidden rounded-full border-2 bg-[#090a0f]', isBridge ? 'border-[#7cf3ff]/75' : 'border-panel')}>
              {voice && <Avatar loading="lazy" src={voice.image} name={voice.name.full} color={anime.color} alt={vaName} />}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-semibold text-white">{charName}</span>
              {overridden && (
                <span className="shrink-0 rounded bg-[#7cf3ff]/15 px-1 py-0.5 text-[9.5px] font-medium text-[#7cf3ff]">
                  {t.nameOverridden}
                </span>
              )}
              <span className={cx('sc-role shrink-0', `sc-role--${entry.role.toLowerCase()}`)}>{roleLabel(t, entry.role)}</span>
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
              <span className={cx('truncate text-[11.5px]', voice ? 'text-zinc-400' : 'text-zinc-600')}>{vaName}</span>
              {sub && <SubBadge sub={sub} className="shrink-0" />}
            </div>
            {va && (
              <div className="mt-1 flex items-center gap-1 text-[10.5px] font-medium text-[#7cf3ff]/85">
                <Check size={11} strokeWidth={2.6} aria-hidden="true" />
                {pinned ? `${t.castOnMap} · ${t.castPinned}` : t.castOnMap}
              </div>
            )}
          </div>
        </button>
        {locale === 'ko' && (
          <div className="flex shrink-0 items-center gap-0.5">
            {import.meta.env.DEV && onToggleEdit && (
              <button
                type="button"
                onClick={onToggleEdit}
                aria-label={`${t.nameEdit}: ${charName}`}
                title={t.nameEdit}
                className={cx(subtleIconButton, editing && 'bg-white/10 text-[#7cf3ff]')}
              >
                <Pencil size={isPhone ? 14 : 12} aria-hidden="true" />
              </button>
            )}
            {onReport && (
              <button
                type="button"
                onClick={onReport}
                aria-label={`${t.nameReport}: ${charName}`}
                title={t.nameReport}
                className={subtleIconButton}
              >
                <Flag size={isPhone ? 14 : 12} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        {va
          ? pinned && (
              <button
                type="button"
                onClick={() => unpinCastEntry(anime.id, entry.character.id)}
                aria-label={`${t.castRemoveFromMap}: ${charName}`}
                title={t.castRemoveFromMap}
                className={cx(iconButton, 'border-transparent text-zinc-500 hover:bg-white/10 hover:text-white')}
              >
                <X size={isPhone ? 15 : 13} aria-hidden="true" />
              </button>
            )
          : voice && (
              <button
                type="button"
                onClick={() => pinCastEntry(anime.id, entry)}
                aria-label={`${t.castAddToMap}: ${charName}`}
                title={t.castAddToMap}
                className={cx(iconButton, 'border-white/12 text-zinc-200 hover:border-white/30 hover:bg-white/10 hover:text-white')}
              >
                <Plus size={isPhone ? 16 : 14} strokeWidth={2.4} aria-hidden="true" />
              </button>
            )}
      </div>

      {editing && onToggleEdit && (
        <DevCharacterNameEditor characters={[entry.character]} isPhone={isPhone} onClose={onToggleEdit} />
      )}

      {isBridge && others.length > 0 && (
        <div className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-1 pl-[82px]">
          <span className="text-[10.5px] font-medium text-zinc-500">{t.connectsTo}</span>
          {others.map((id) => {
            const other = animeById?.get(id);
            return (
              <span key={id} className="sc-ref" style={{ '--ref-color': other?.color ?? '#8b9cff' } as React.CSSProperties}>
                <span className="max-w-[160px] truncate">{other ? pickTitle(other.title, locale) : `#${id}`}</span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
