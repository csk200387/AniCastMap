import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, ArrowUpRight, Flag, Loader2, Pencil, Plus, RotateCw, Search, Star, X } from 'lucide-react';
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
import { editorialAccent } from '../../services/accent';
import { hasCharacterKoreanOverride } from '../../services/localize';
import { RecommendToggle } from '../hud/RecommendToggle';
import { Avatar } from '../nodes/Avatar';
import { SubBadge } from '../nodes/SubBadge';
import { animeColor, cx, distinctAnimeIds, withAlpha, type AnimeLookup } from '../nodes/nodeTheme';
import {
  CharacterNameReportModal,
  DevCharacterNameEditor,
  type CharacterNameReportTarget,
} from './CharacterNameModals';

const DRAWER_SPRING = { type: 'spring', stiffness: 340, damping: 32 } as const;
const MAX_FILMOGRAPHY = 24;
const ROLE_ORDER: Record<CharacterRole, number> = { MAIN: 0, SUPPORTING: 1, BACKGROUND: 2 };
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40';
const sectionTitle = 'text-[11px] font-medium tracking-[0.01em] text-[#71717a]';

const isAbortError = (err: unknown): boolean => err instanceof DOMException && err.name === 'AbortError';
const bestRole = (a: CharacterRole, b: CharacterRole): CharacterRole => (ROLE_ORDER[a] <= ROLE_ORDER[b] ? a : b);

/** Concise archival summary of shared anime titles without pipe clutter ("진격의 거인 외 2편"). */
function formatSharedSummary(titles: readonly string[], locale: DisplayLocale): string {
  if (titles.length === 0) return '';
  if (titles.length === 1) return titles[0]!;
  const rest = titles.length - 1;
  if (locale === 'ko') return `${titles[0]} 외 ${rest}편`;
  if (locale === 'ja') return `${titles[0]} ほか${rest}作品`;
  return `${titles[0]} +${rest}`;
}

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
      whileTap={{ scale: 0.96 }}
      onClick={onClose}
      aria-label={t.close}
      title={t.close}
      className={cx(
        'flex shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#71717a] transition-colors hover:bg-white/[0.06] hover:text-[#f4f4f5]',
        isPhone ? 'h-11 w-11' : 'h-7 w-7',
        FOCUS_RING,
      )}
    >
      <X size={isPhone ? 16 : 15} strokeWidth={1.8} aria-hidden="true" />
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
  const primaryColor = editorialAccent(animeColor(animeById, roles[0]?.animeId));
  const isBridge = degree >= 2;

  const primaryName = pickName(voiceActor.name, locale);
  const secondary = locale === 'ja' ? voiceActor.name.full : voiceActor.name.native;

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
      <header
        className="shrink-0 border-b border-line px-5 pt-5 pb-4"
        style={{ backgroundImage: `linear-gradient(180deg, ${withAlpha(primaryColor, 0.08)} 0%, transparent 100%)` }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-4">
            <div className="relative h-[68px] w-[68px] shrink-0 overflow-hidden rounded-full shadow-lg">
              <Avatar loading="lazy" src={voiceActor.image} name={voiceActor.name.full} color={primaryColor} alt={primaryName} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-[18px] leading-[1.25] font-semibold tracking-[-0.025em] text-[#f4f4f5]">{primaryName}</h2>
              {secondary && secondary !== primaryName && (
                <p className="mt-0.5 truncate text-[12px] text-[#71717a]">{secondary}</p>
              )}
              <p className="mt-2 text-[11.5px] text-[#a1a1aa]">{meta}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {extraHeaderAction}
            {onClose && <CloseButton onClose={onClose} isPhone={isPhone} />}
          </div>
        </div>
        <div className="mt-4 border-t border-line pt-3">
          <RecommendToggle variant="inspector" />
        </div>
      </header>

      <div className="sc-scroll flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-4">
        <section aria-label={t.rolesInList}>
          <h3 className={cx(sectionTitle, 'mb-2')}>{t.rolesInList}</h3>
          <div className="-mx-2 flex flex-col gap-0.5">
            {watchedRoles.map((g) => {
              const color = editorialAccent(g.anime?.color ?? animeColor(animeById, g.animeId));
              const animeTitle = g.anime ? pickTitle(g.anime.title, locale) : `#${g.animeId}`;
              const lead = g.characters[0];
              const inGraph = animeById?.has(g.animeId) ?? false;
              const isEditing = import.meta.env.DEV && editingAnimeId === g.animeId;
              const smallIconBtn = cx(
                'flex shrink-0 cursor-pointer items-center justify-center rounded-md text-[#52525b] transition-all hover:bg-white/[0.06] hover:text-[#f4f4f5]',
                isPhone ? 'h-11 w-11' : 'h-7 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                FOCUS_RING,
              );
              return (
                <div
                  key={g.animeId}
                  className={cx('sc-row group flex flex-col gap-1 px-2 py-1.5', isPhone && 'min-h-[60px]')}
                >
                  <div className="flex w-full items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!inGraph}
                      onClick={() => inGraph && onFocusAnime(g.animeId)}
                      className={cx(
                        'flex min-w-0 flex-1 items-center gap-3 rounded-md py-0.5 text-left',
                        inGraph ? 'cursor-pointer' : 'cursor-default',
                        FOCUS_RING,
                      )}
                    >
                      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-full bg-white/[0.04]">
                        {lead && <Avatar loading="lazy" src={lead.image} name={lead.name.full} color={color} alt={pickName(lead.name, locale)} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-medium text-[#f4f4f5]">{joinNames(g.characters, locale)}</span>
                          <span className={cx('sc-role shrink-0', `sc-role--${g.role.toLowerCase()}`)}>{roleLabel(t, g.role)}</span>
                          {g.sub && <SubBadge sub={g.sub} className="shrink-0" />}
                        </div>
                        <div className="mt-0.5 truncate text-[11.5px] text-[#71717a]">{animeTitle}</div>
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
                            className={cx(smallIconBtn, isEditing && 'opacity-100 bg-white/[0.08] text-[var(--accent)]')}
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
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className={sectionTitle}>{t.filmography}</h3>
            {!loading && !failed && <span className="font-mono text-[10.5px] text-[#52525b] tabular-nums">{broader.length}</span>}
          </div>

          {loading ? (
            <div className="flex flex-col">
              <p role="status" className="mb-2 flex items-center gap-1.5 text-[11px] text-[#a1a1aa]">
                <Loader2 size={12} className="animate-spin text-[var(--accent)] motion-reduce:animate-none" aria-hidden="true" />
                {t.filmographyLoading}
              </p>
              <div className="sc-loading-strip mb-2 h-[1.5px] rounded-full" aria-hidden="true" />
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 py-2" aria-hidden="true">
                  <div className="sc-skeleton h-12 w-8 shrink-0 rounded-[5px]" />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <div className="sc-skeleton h-2.5 w-4/5 rounded" />
                    <div className="sc-skeleton h-2 w-3/5 rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : failed ? (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] p-3 text-[11.5px] text-[#a1a1aa]">
              <span className="flex items-center gap-1.5">
                <AlertCircle size={14} aria-hidden="true" />
                {t.loadFailed}
              </span>
              <button
                type="button"
                onClick={() => setRetryToken((n) => n + 1)}
                className={cx(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-white/[0.07] px-2.5 text-[11px] font-medium whitespace-nowrap break-keep text-[#f4f4f5] hover:bg-white/[0.12]',
                  isPhone ? 'min-h-[44px] py-2' : 'py-1',
                  FOCUS_RING,
                )}
              >
                <RotateCw size={12} aria-hidden="true" />
                {t.retry}
              </button>
            </div>
          ) : broader.length === 0 ? (
            <p className="py-5 text-center text-[11.5px] text-[#71717a]">{t.filmographyEmpty}</p>
          ) : (
            <div className="-mx-2 flex flex-col gap-0.5">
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
                    className={cx('sc-row flex items-center gap-2 px-2 py-1.5', isPhone && 'min-h-[64px]')}
                    {...(isPhone ? {} : hoverIntent(() => prefetchAnimePreview(dataSource, anime.id)))}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        cancelHotPrefetch();
                        openAnimePreview(anime);
                      }}
                      className={cx('flex min-h-[44px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md py-0.5 text-left', FOCUS_RING)}
                    >
                      <div className="relative h-12 w-8 shrink-0 overflow-hidden rounded-[5px] bg-white/[0.04]">
                        <Avatar loading="lazy" src={anime.coverImage} name={anime.title.romaji} color={anime.color} alt={title} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-1 text-[12.5px] font-medium text-[#f4f4f5]">{title}</div>
                        <div className="mt-0.5 truncate text-[11px] text-[#a1a1aa]">{joinNames(g.characters, locale)}</div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-[#71717a]">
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
                        'flex shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/[0.05] text-[#a1a1aa] transition-colors hover:bg-white/[0.11] hover:text-[#f4f4f5] disabled:cursor-wait disabled:opacity-60',
                        isPhone ? 'h-11 w-11' : 'h-7 w-7',
                        FOCUS_RING,
                      )}
                    >
                      {adding ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Plus size={isPhone ? 15 : 13} strokeWidth={2.2} aria-hidden="true" />}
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
  const mutedPosterColor = editorialAccent(anime.color);
  const title = pickTitle(anime.title, locale);
  const secondary = locale === 'ja' ? (anime.title.english ?? anime.title.romaji) : anime.title.native;

  const [fetched, setFetched] = useState<CastEntry[] | null>(() => dataSource.peekAnimeFullCast?.(anime.id) ?? null);
  const [status, setStatus] = useState<'loading' | 'done' | 'failed'>(() =>
    !dataSource.getAnimeFullCast || dataSource.peekAnimeFullCast?.(anime.id) ? 'done' : 'loading',
  );
  const [retryToken, setRetryToken] = useState(0);
  const [filter, setFilter] = useState<CastFilter>('ALL');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(CAST_PAGE);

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
        setStatus('failed');
      });
    return () => controller.abort();
  }, [anime.id, dataSource, retryToken]);

  const cast = useMemo(() => {
    const byId = new Map<number, CastEntry>();
    for (const e of [...(fetched ?? []), ...(record?.fullCastPool ?? record?.cast ?? []), ...(pins ?? [])]) {
      if (!byId.has(e.character.id)) byId.set(e.character.id, e);
    }
    return [...byId.values()].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  }, [fetched, record, pins]);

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
    <div className="flex shrink-0 items-center gap-1">
      {extraHeaderAction}
      <motion.button
        type="button"
        whileTap={{ scale: 0.96 }}
        onClick={onFocusCluster}
        aria-label={t.focusCluster}
        title={t.focusCluster}
        className={cx(
          'flex cursor-pointer items-center justify-center rounded-lg text-[#71717a] transition-colors hover:bg-white/[0.06] hover:text-[#f4f4f5]',
          isPhone ? 'h-11 w-11' : 'h-7 w-7',
          FOCUS_RING,
        )}
      >
        <ArrowUpRight size={isPhone ? 16 : 15} strokeWidth={1.8} aria-hidden="true" />
      </motion.button>
      {onClose && <CloseButton onClose={onClose} isPhone={isPhone} />}
    </div>
  );

  const content = (
    <>
      {/* Editorial archive header with generous poster & typographic contrast */}
      <header
        className="shrink-0 border-b border-line px-5 pt-5 pb-4"
        style={{ backgroundImage: `linear-gradient(180deg, ${withAlpha(mutedPosterColor, 0.09)} 0%, transparent 100%)` }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-4">
            <div className="relative h-[112px] w-[78px] shrink-0 overflow-hidden rounded-[7px] bg-white/[0.04] shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
              <Avatar loading="lazy" src={anime.coverImage} name={anime.title.romaji} color={mutedPosterColor} alt={title} />
            </div>
            <div className="min-w-0 pt-0.5">
              {isAnchor && (
                <div className="mb-1 inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--fav)]">
                  <Star size={10} className="fill-current" aria-hidden="true" />
                  <span>{t.favorite}</span>
                </div>
              )}
              <h2 className={cx('text-[18px] leading-[1.26] font-semibold tracking-[-0.025em] text-[#f4f4f5]', isPhone ? 'wrap-anywhere' : 'line-clamp-2')}>
                {title}
              </h2>
              {secondary && secondary !== title && (
                <p className={cx('mt-1 text-[11.5px] text-[#71717a]', isPhone ? 'wrap-anywhere' : 'truncate')}>{secondary}</p>
              )}
              <p className="mt-2.5 text-[11.5px] leading-[16px] text-[#a1a1aa]">{meta}</p>
            </div>
          </div>
          {!isPhone && actions}
        </div>
      </header>

      <div className={cx('flex flex-col px-5 py-4', !isPhone && 'sc-scroll min-h-0 flex-1 overflow-y-auto')}>
        <div className="sticky -top-4 z-10 -mx-5 -mt-4 flex flex-col gap-3 bg-panel px-5 pt-4 pb-2.5">
          <div className="flex items-baseline justify-between">
            <h3 className={sectionTitle}>{t.fullCast}</h3>
            <span className="font-mono text-[10.5px] text-[#52525b] tabular-nums">{cast.length}</span>
          </div>

          <label className="relative block">
            <span className="sr-only">{t.castSearch}</span>
            <Search size={13} strokeWidth={1.9} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#71717a]" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setLimit(CAST_PAGE); }}
              placeholder={t.castSearch}
              className={cx(
                'w-full rounded-lg bg-white/[0.04] pr-3 pl-8.5 text-[#f4f4f5] placeholder:text-[#71717a] transition-colors hover:bg-white/[0.055] focus:bg-white/[0.07] focus:ring-1 focus:ring-white/[0.12] focus:outline-none',
                isPhone ? 'h-11 text-[16px]' : 'h-8 text-[12px]',
              )}
            />
          </label>

          {/* Editorial borderless role tabs */}
          <div className="flex flex-wrap items-center gap-4 border-b border-line" role="group" aria-label={t.fullCast}>
            {CAST_FILTERS.filter((f) => f === 'ALL' || counts[f] > 0).map((f) => {
              const active = filter === f;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setFilter(f); setLimit(CAST_PAGE); }}
                  className={cx(
                    'relative inline-flex cursor-pointer items-baseline gap-1 pb-2 text-[11.5px] font-medium whitespace-nowrap transition-colors',
                    isPhone && 'min-h-[40px] items-center',
                    active ? 'text-[#f4f4f5]' : 'text-[#71717a] hover:text-[#d4d4d8]',
                    FOCUS_RING,
                  )}
                >
                  <span>{f === 'ALL' ? t.castAll : roleLabel(t, f)}</span>
                  <span className={cx('font-mono text-[10px] tabular-nums', active ? 'text-[#a1a1aa]' : 'text-[#52525b]')}>{counts[f]}</span>
                  {active && (
                    <span aria-hidden="true" className="absolute inset-x-0 -bottom-px h-[1.5px] rounded-full bg-[var(--accent)]" />
                  )}
                </button>
              );
            })}
          </div>

          {status === 'loading' && (
            <div role="status" className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-[#a1a1aa]">
                <span className="flex items-center gap-1.5">
                  <Loader2 size={12} className="animate-spin text-[var(--accent)] motion-reduce:animate-none" aria-hidden="true" />
                  {t.castLoading(cast.length)}
                </span>
                <span className="font-mono text-[10px] text-[#71717a]">
                  {CAST_FILTERS.filter((f) => f !== 'ALL').map((f) => `${roleLabel(t, f)} ${counts[f]}`).join(' · ')}
                </span>
              </div>
              <div className="sc-loading-strip h-[1.5px] rounded-full" aria-hidden="true" />
            </div>
          )}
          {status === 'failed' && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#a1a1aa]" role="status">
              <span className="flex min-w-0 items-center gap-1.5">
                <AlertCircle size={12} className="shrink-0" aria-hidden="true" />
                {t.castLoadFailed}
              </span>
              <button
                type="button"
                onClick={() => setRetryToken((n) => n + 1)}
                className={cx(
                  'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-white/[0.07] px-2 text-[11px] font-medium whitespace-nowrap text-[#f4f4f5] hover:bg-white/[0.12]',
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
              <div key={i} className={cx('flex items-center gap-3 py-2', isPhone && 'min-h-[60px]')}>
                <div className="flex shrink-0 items-center">
                  <div className="sc-skeleton h-10 w-10 rounded-full" />
                  <div className="sc-skeleton -ml-2.5 h-10 w-10 rounded-full ring-2 ring-panel" />
                </div>
                <div className="flex flex-1 flex-col gap-1.5">
                  <div className="sc-skeleton h-2.5 w-1/2 rounded" />
                  <div className="sc-skeleton h-2 w-1/3 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : shown.length === 0 ? (
          <p className="py-6 text-center text-[11.5px] text-[#71717a]">
            {t.castNoMatch}
          </p>
        ) : (
          <div className="-mx-2 flex flex-col gap-0.5">
            {shown.slice(0, limit).map((entry) => (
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
                    animeColor: mutedPosterColor,
                  })
                }
              />
            ))}
          </div>
        )}
        {shown.length > limit && (
          <button
            type="button"
            onClick={() => setLimit((n) => n + CAST_PAGE)}
            className={cx(
              'mt-3 cursor-pointer rounded-lg bg-white/[0.04] px-3 text-[11.5px] font-medium text-[#a1a1aa] transition-colors hover:bg-white/[0.08] hover:text-[#f4f4f5]',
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
      <div className="flex shrink-0 justify-end border-b border-line px-4 py-2">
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

/**
 * One character of the full cast:
 * - Preserves the signature circular overlapping Character + Voice Actor avatar pair.
 * - Replaces repeated "✓ 지도에 표시 중" copy with a tiny quiet status dot; shows "+" only when off-map.
 * - Replaces "| Title | Title" pipes with concise summary text ("진격의 거인 외 2편").
 */
function CastRow({ entry, anime, va, pinned, animeById, locale, isPhone, onSelectVA, editing = false, onToggleEdit, onReport }: CastRowProps) {
  const t = useT();
  const sub = entry.voiceActor ? undefined : entry.subVoiceActors?.[0];
  const voice = va?.voiceActor ?? entry.voiceActor ?? sub?.voiceActor ?? null;
  const charName = pickName(entry.character.name, locale);
  const vaName = voice ? pickName(voice.name, locale) : t.castNoVa;
  const isBridge = (va?.degree ?? 0) >= 2;
  const others = va ? distinctAnimeIds(va.roles).filter((id) => id !== anime.id) : [];
  const otherTitles = useMemo(
    () =>
      others.map((id) => {
        const other = animeById?.get(id);
        return other ? pickTitle(other.title, locale) : `#${id}`;
      }),
    [others, animeById, locale],
  );
  const sharedSummary = formatSharedSummary(otherTitles, locale);
  const mutedColor = editorialAccent(anime.color);
  const overridden = import.meta.env.DEV && locale === 'ko' && hasCharacterKoreanOverride(entry.character.id);

  const subtleIconButton = cx(
    'flex shrink-0 cursor-pointer items-center justify-center rounded-md text-[#52525b] transition-all hover:bg-white/[0.06] hover:text-[#f4f4f5]',
    isPhone ? 'h-11 w-11' : 'h-7 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
    FOCUS_RING,
  );

  return (
    <div className={cx('sc-row group flex flex-col gap-1 px-2 py-2', isPhone && 'min-h-[60px]')}>
      <div className="flex w-full items-center gap-2">
        <button
          type="button"
          disabled={!va}
          onClick={va ? () => onSelectVA(va.id) : undefined}
          className={cx('flex min-w-0 flex-1 items-center gap-3 rounded-md text-left', va ? 'cursor-pointer' : 'cursor-default', FOCUS_RING)}
        >
          {/* Overlapping circular Character + Voice Actor avatar pair */}
          <div className={cx('relative flex shrink-0 items-center', !va && 'opacity-65')}>
            <div className="relative h-10 w-10 overflow-hidden rounded-full bg-white/[0.04]">
              <Avatar loading="lazy" src={entry.character.image} name={entry.character.name.full} color={mutedColor} alt={charName} />
            </div>
            <div
              className={cx(
                'relative -ml-2.5 h-10 w-10 overflow-hidden rounded-full bg-[#121214] ring-2 ring-[#121214]',
                isBridge && 'outline outline-1 outline-[var(--accent)]/60 outline-offset-1',
              )}
            >
              {voice && <Avatar loading="lazy" src={voice.image} name={voice.name.full} color={mutedColor} alt={vaName} />}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-[13px] font-medium text-[#f4f4f5]">{charName}</span>
              {overridden && (
                <span className="shrink-0 text-[10px] font-medium text-[var(--accent)]">{t.nameOverridden}</span>
              )}
              <span className={cx('sc-role shrink-0', `sc-role--${entry.role.toLowerCase()}`)}>{roleLabel(t, entry.role)}</span>
            </div>

            <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
              <span className={cx('truncate text-[11.5px]', voice ? 'text-[#a1a1aa]' : 'text-[#52525b]')}>{vaName}</span>
              {sub && <SubBadge sub={sub} className="shrink-0" />}
            </div>

            {isBridge && sharedSummary && (
              <div
                className="mt-0.5 truncate text-[11px] text-[#71717a]"
                title={`${t.connectsTo}: ${otherTitles.join(', ')}`}
              >
                {sharedSummary}
              </div>
            )}
          </div>
        </button>

        {/* Quiet inline tools + minimal on-map dot or off-map "+" action */}
        <div className="flex shrink-0 items-center gap-1">
          {locale === 'ko' && (
            <>
              {import.meta.env.DEV && onToggleEdit && (
                <button
                  type="button"
                  onClick={onToggleEdit}
                  aria-label={`${t.nameEdit}: ${charName}`}
                  title={t.nameEdit}
                  className={cx(subtleIconButton, editing && 'opacity-100 bg-white/[0.08] text-[var(--accent)]')}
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
            </>
          )}

          {va ? (
            pinned ? (
              <button
                type="button"
                onClick={() => unpinCastEntry(anime.id, entry.character.id)}
                aria-label={`${t.castRemoveFromMap}: ${charName}`}
                title={`${t.castOnMap} · ${t.castPinned} (${t.castRemoveFromMap})`}
                className={cx(
                  'flex shrink-0 cursor-pointer items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-white/[0.07] hover:text-[#f4f4f5]',
                  isPhone ? 'h-11 w-11' : 'h-7 w-7',
                  FOCUS_RING,
                )}
              >
                <X size={isPhone ? 15 : 13} aria-hidden="true" />
              </button>
            ) : (
              <span
                className="flex h-7 w-5 items-center justify-center"
                title={t.castOnMap}
                aria-label={t.castOnMap}
              >
                <span className="h-1 w-1 rounded-full bg-[#52525b]" aria-hidden="true" />
              </span>
            )
          ) : (
            voice && (
              <button
                type="button"
                onClick={() => pinCastEntry(anime.id, entry)}
                aria-label={`${t.castAddToMap}: ${charName}`}
                title={t.castAddToMap}
                className={cx(
                  'flex shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/[0.05] text-[#a1a1aa] transition-colors hover:bg-white/[0.11] hover:text-[#f4f4f5]',
                  isPhone ? 'h-11 w-11' : 'h-7 w-7',
                  FOCUS_RING,
                )}
              >
                <Plus size={isPhone ? 15 : 13} strokeWidth={2.2} aria-hidden="true" />
              </button>
            )
          )}
        </div>
      </div>

      {editing && onToggleEdit && (
        <DevCharacterNameEditor characters={[entry.character]} isPhone={isPhone} onClose={onToggleEdit} />
      )}
    </div>
  );
}
