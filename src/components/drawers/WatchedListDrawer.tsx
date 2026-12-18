import { anilistDataSource, instantAnimeSearch, localSeiyuuSearch } from '../../services/anilistClient';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronLeft, ChevronRight, Link2, ListOrdered, Loader2, PanelLeftOpen, Plus, RotateCcw, Search, Share2, Star, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  animeNodeId,
  franchiseMemberIds,
  pickName,
  pickTitle,
  type AnimeSummary,
  type VoiceActorRecord,
  type WatchedListDrawerProps,
} from '../../types/contract';
import { MIN_WATCHED, selectCanGenerate, selectHasPendingGraphChanges, useGraphStore } from '../../store/useGraphStore';
import { applyPendingGraphChanges, rebuildGraph, setLiveUpdateMode } from '../../lib/rebuildGraph';
import { addAnimeToWatched, removeWatchedAnime } from '../../lib/addAnime';
import { cancelHotPrefetch, hoverIntent, prefetchAnimePreview, prefetchFilmography } from '../../lib/prefetch';
import { backupLink, resetWatchedList, undoReset } from '../../lib/session';
import { animeMeta, useT } from '../../i18n/ui';
import { Switch } from '../hud/Switch';
import { Avatar } from '../nodes/Avatar';
import { cx } from '../nodes/nodeTheme';

const DRAWER_SPRING = { type: 'spring', stiffness: 340, damping: 32 } as const;
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40';

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

const sectionTitle = 'text-[11px] font-medium tracking-[0.01em] text-[#71717a]';

export interface WatchedListPanelProps extends WatchedListDrawerProps {
  variant?: 'desktop' | 'phone';
  showHeader?: boolean;
  showFooter?: boolean;
  /** Compact peek: only search input + "N편 · 성우 지도 만들기" bar. */
  peekMode?: boolean;
  onCollapse?: () => void;
  onSearchFocus?: () => void;
  onFocusAnimeNode?: (nodeId: string) => void;
  headerActions?: ReactNode;
}

export function WatchedListPanel({
  dataSource,
  onGenerate,
  variant = 'desktop',
  showHeader = true,
  showFooter = true,
  peekMode = false,
  onCollapse,
  onSearchFocus,
  onFocusAnimeNode,
  headerActions,
}: WatchedListPanelProps) {
  const t = useT();
  const isPhone = variant === 'phone';
  const watchedAnime = useGraphStore(useShallow((s) => s.watchedAnime));
  const anchorAnimeId = useGraphStore((s) => s.anchorAnimeId);
  const locale = useGraphStore((s) => s.locale);
  const canGenerate = useGraphStore(selectCanGenerate);
  const hasPendingChanges = useGraphStore(selectHasPendingGraphChanges);
  const liveUpdate = useGraphStore((s) => s.liveUpdate);
  const shared = useGraphStore((s) => s.isSharedView);
  const animeById = useGraphStore((s) => s.graph?.animeById);
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const addingIds = useGraphStore((s) => s.addingAnimeIds);
  const addErrors = useGraphStore((s) => s.addErrors);
  const saveFailed = useGraphStore((s) => s.saveFailed);
  const lastCleared = useGraphStore((s) => s.lastCleared);
  const restoredFromBackup = useGraphStore((s) => s.restoredFromBackup);
  const dismissRestoredNotice = useGraphStore((s) => s.dismissRestoredNotice);

  const setAnchor = useGraphStore((s) => s.setAnchor);
  const focusNode = useGraphStore((s) => s.focusNode);
  const openAnimePreview = useGraphStore((s) => s.openAnimePreview);
  const openSeiyuuPicker = useGraphStore((s) => s.openSeiyuuPicker);

  const [mode, setMode] = useState<'anime' | 'va'>('anime');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AnimeSummary[]>([]);
  const [vaResults, setVaResults] = useState<VoiceActorRecord[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [searchRetry, setSearchRetry] = useState(0);
  const [backupCopied, setBackupCopied] = useState(false);
  const [backupFallbackUrl, setBackupFallbackUrl] = useState<string | null>(null);
  const backupInputId = useId();
  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setBackupFallbackUrl(null);
  }, [watchedAnime]);

  useEffect(() => {
    if (restoredFromBackup === null) return;
    const timer = window.setTimeout(() => {
      dismissRestoredNotice();
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [restoredFromBackup, dismissRestoredNotice]);

  const handleCopyBackup = () => {
    const url = backupLink();
    const fail = () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setBackupCopied(false);
      setBackupFallbackUrl(url);
    };
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      fail();
      return;
    }
    try {
      navigator.clipboard.writeText(url).then(
        () => {
          if (!mountedRef.current) return;
          setBackupFallbackUrl(null);
          setBackupCopied(true);
          if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
          copyTimerRef.current = window.setTimeout(() => {
            copyTimerRef.current = null;
            setBackupCopied(false);
          }, 1800);
        },
        () => {
          if (!mountedRef.current) return;
          fail();
        },
      );
    } catch {
      fail();
    }
  };

  // Franchise-aware: searching any season of a watched series shows it as added.
  const watchedIds = useMemo(() => new Set(watchedAnime.flatMap(franchiseMemberIds)), [watchedAnime]);

  const actionLabel = animeById && liveUpdate ? t.recAddToGraph : t.addToWatched;
  const handleAdd = (item: AnimeSummary) => {
    cancelHotPrefetch();
    void addAnimeToWatched(dataSource, item);
  };

  // Debounced (120ms) live search; a newer keystroke aborts the stale request (and frees its pacing slot).
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setVaResults([]);
      setSearching(false);
      setSearchFailed(false);
      return;
    }
    // Local layer renders this frame (instant index or the seiyuu dictionary); live results follow.
    if (dataSource === anilistDataSource) {
      if (mode === 'anime') setResults(instantAnimeSearch(trimmed));
      else setVaResults(localSeiyuuSearch(trimmed));
    }
    const controller = new AbortController();
    setSearching(true);
    setSearchFailed(false);
    const timer = window.setTimeout(async () => {
      try {
        if (mode === 'va') {
          const list = (await dataSource.searchVoiceActors?.(trimmed, controller.signal)) ?? [];
          if (!controller.signal.aborted) {
            setVaResults(list);
            setSearching(false);
          }
          return;
        }
        const list = await dataSource.searchAnime(trimmed, controller.signal, (rows) => {
          if (!controller.signal.aborted) setResults(rows);
        });
        if (!controller.signal.aborted) {
          setResults(list);
          setSearching(false);
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        setSearchFailed(true);
        setSearching(false);
      }
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, dataSource, mode, searchRetry]);
  const shown = mode === 'anime' ? results.length : vaResults.length;

  const restoring = useGraphStore((s) => s.restoring);
  const hint = restoring
    ? t.restoring
    : !canGenerate
      ? watchedAnime.length < MIN_WATCHED
        ? t.generateNeedMore
        : t.generateNeedFavorite
      : null;

  const handleFocusAnime = (id: number) => {
    const nodeId = animeNodeId(id);
    if (onFocusAnimeNode) onFocusAnimeNode(nodeId);
    else focusNode(nodeId);
  };

  return (
    <>
      {showHeader && (
        <header className="flex shrink-0 items-center justify-between px-5 pt-4 pb-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.025em] text-[#f4f4f5]">{t.appTitle}</h2>
            <p className="mt-0.5 text-[11.5px] text-[#71717a]">{t.drawerHint}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
            {onCollapse && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={onCollapse}
                aria-label={t.collapseDrawer}
                title={t.collapseDrawer}
                className={cx(
                  'flex shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#71717a] transition-colors hover:bg-white/[0.06] hover:text-[#f4f4f5]',
                  isPhone ? 'h-11 w-11' : 'h-7 w-7',
                  FOCUS_RING,
                )}
              >
                <ChevronLeft size={16} strokeWidth={1.8} aria-hidden="true" />
              </motion.button>
            )}
          </div>
        </header>
      )}

      <div
        className={cx(
          'sc-scroll flex min-h-0 flex-1 flex-col px-5',
          peekMode ? 'gap-2.5 overflow-hidden py-1.5' : 'gap-6 overflow-y-auto pt-1 pb-5',
        )}
      >
        {/* Search: quiet editorial underline tabs + borderless recessed input */}
        <section aria-label={t.searchPlaceholder}>
          {!peekMode && (
            <div className="mb-3 flex items-center gap-5 border-b border-line" role="group" aria-label={t.searchModeGroup}>
              {(['anime', 'va'] as const).map((m) => {
                const active = mode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setMode(m)}
                    className={cx(
                      'relative cursor-pointer pb-2 text-[12px] font-medium whitespace-nowrap break-keep transition-colors',
                      isPhone && 'min-h-[44px] py-2 text-[13px]',
                      FOCUS_RING,
                      active ? 'text-[#f4f4f5]' : 'text-[#71717a] hover:text-[#d4d4d8]',
                    )}
                  >
                    {m === 'anime' ? t.searchModeAnime : t.searchModeVa}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 -bottom-px h-[1.5px] rounded-full bg-[var(--accent)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div key="search-box" className="relative">
            <Search size={14} strokeWidth={1.9} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#71717a]" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onFocus={onSearchFocus}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={mode === 'anime' ? t.searchPlaceholder : t.searchVaPlaceholder}
              aria-label={mode === 'anime' ? t.searchPlaceholder : t.searchVaPlaceholder}
              className={cx(
                'w-full rounded-lg bg-white/[0.04] pl-9 text-[#f4f4f5] placeholder:text-[#71717a] transition-colors hover:bg-white/[0.055] focus:bg-white/[0.07] focus:ring-1 focus:ring-white/[0.12] focus:outline-none',
                isPhone ? 'min-h-[44px] py-2.5 pr-11 text-[14px]' : 'py-2 pr-8 text-[12.5px]',
              )}
            />
            {searching ? (
              <Loader2 size={14} className="absolute top-1/2 right-3 -translate-y-1/2 animate-spin text-[#a1a1aa]" aria-hidden="true" />
            ) : (
              query.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={t.searchClear}
                  className={cx(
                    'absolute top-1/2 -translate-y-1/2 flex cursor-pointer items-center justify-center rounded-md text-[#71717a] hover:bg-white/[0.08] hover:text-[#f4f4f5]',
                    isPhone ? 'right-0 h-11 w-11' : 'right-2 h-6 w-6',
                    FOCUS_RING,
                  )}
                >
                  <X size={isPhone ? 15 : 12} aria-hidden="true" />
                </button>
              )
            )}
          </div>

          {!peekMode && searchFailed && (
            <p className="mt-2 flex items-center gap-2 px-1 text-[11.5px] text-rose-300/90">
              <span>{t.searchFailed}</span>
              {mode === 'anime' && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchFailed(false);
                    setSearchRetry((n) => n + 1);
                  }}
                  className={cx('cursor-pointer rounded font-medium underline-offset-2 hover:underline', isPhone && 'min-h-[44px] px-2', FOCUS_RING)}
                >
                  {t.retry}
                </button>
              )}
            </p>
          )}
          {!peekMode && query.trim().length > 0 && !searching && !searchFailed && shown === 0 && (
            <p className="mt-2.5 px-1 text-[11.5px] text-[#71717a]">{t.noResults}</p>
          )}

          {!peekMode && mode === 'va' && vaResults.length > 0 && (
            <ul className="sc-scroll mt-2 flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-xl bg-[#161619] p-1">
              {vaResults.map((va) => {
                const name = pickName(va.name, locale);
                const secondary = locale === 'ja' ? va.name.full : va.name.native;
                return (
                  <li key={va.id}>
                    <button
                      type="button"
                      onClick={() => openSeiyuuPicker(va)}
                      {...hoverIntent(() => prefetchFilmography(dataSource, va.id), 60)}
                      className={cx(
                        'flex w-full cursor-pointer items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-white/[0.05]',
                        isPhone && 'min-h-[48px]',
                        FOCUS_RING,
                      )}
                    >
                      <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full">
                        <Avatar loading="lazy" src={va.image} name={va.name.full} color="#71717a" alt={name} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12.5px] font-medium text-[#f4f4f5]">{name}</div>
                        {secondary && secondary !== name && <div className="mt-0.5 truncate text-[10.5px] text-[#71717a]">{secondary}</div>}
                      </div>
                      <ChevronRight size={14} className="shrink-0 text-[#52525b]" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {!peekMode && mode === 'anime' && results.length > 0 && (
            <ul className="sc-scroll mt-2 flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-xl bg-[#161619] p-1">
              {results.map((item) => {
                const title = pickTitle(item.title, locale);
                const isAdded = franchiseMemberIds(item).some((id) => watchedIds.has(id));
                const isAdding = addingIds.has(item.id);
                const rowError = addErrors.get(item.id);
                return (
                  <li
                    key={item.id}
                    className="flex items-center gap-1 rounded-lg transition-colors hover:bg-white/[0.05]"
                    {...hoverIntent(() => prefetchAnimePreview(dataSource, item.id))}
                  >
                    {/* Row body → preview modal */}
                    <button
                      type="button"
                      onClick={() => {
                        cancelHotPrefetch();
                        openAnimePreview(item);
                      }}
                      title={title}
                      className={cx(
                        'flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg p-1.5 text-left',
                        isPhone && 'min-h-[48px]',
                        FOCUS_RING,
                      )}
                    >
                      <div className="relative h-11 w-8 shrink-0 overflow-hidden rounded-[5px]">
                        <Avatar loading="lazy" src={item.coverImage} name={item.title.romaji} color={item.color} alt={title} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-[12px] leading-[15px] font-medium text-[#f4f4f5]">{title}</div>
                        <div className="mt-0.5 truncate text-[10.5px] text-[#71717a]">
                          {[item.seasonYear, item.format === 'MOVIE' ? t.movie : item.format].filter(Boolean).join(' · ')}
                        </div>
                        {rowError && <div className="mt-0.5 text-[10.5px] text-rose-300/90">{t.loadFailed}</div>}
                      </div>
                    </button>
                    {/* Quick add — borderless */}
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.94 }}
                      disabled={isAdded || isAdding}
                      onClick={() => handleAdd(item)}
                      aria-label={isAdded ? `${title} · ${t.added}` : `${title} · ${actionLabel}`}
                      title={isAdded ? t.added : actionLabel}
                      className={cx(
                        'mr-1 flex shrink-0 items-center justify-center rounded-lg transition-colors',
                        isPhone ? 'h-11 w-11' : 'h-8 w-8',
                        FOCUS_RING,
                        isAdded
                          ? 'cursor-default text-[#52525b]'
                          : 'cursor-pointer text-[#a1a1aa] hover:bg-white/[0.08] hover:text-[#f4f4f5] disabled:cursor-wait',
                      )}
                    >
                      {isAdding ? (
                        <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                      ) : isAdded ? (
                        <Check size={14} aria-hidden="true" />
                      ) : (
                        <Plus size={14} aria-hidden="true" />
                      )}
                    </motion.button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {peekMode ? (
          <div className="flex items-center gap-2">
            <motion.button
              type="button"
              whileTap={canGenerate ? { scale: 0.98 } : undefined}
              disabled={!canGenerate}
              onClick={onGenerate}
              title={hint ?? undefined}
              className={cx(
                'flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-medium whitespace-nowrap break-keep transition-all',
                FOCUS_RING,
                canGenerate
                  ? 'cursor-pointer bg-[var(--accent)] text-[#0b0b0c] hover:brightness-105'
                  : 'cursor-not-allowed bg-white/[0.04] text-[#71717a]',
              )}
            >
              <span className="font-mono font-semibold tabular-nums">{t.titleCount(watchedAnime.length)}</span>
              <span aria-hidden="true">·</span>
              <span>{t.generate}</span>
            </motion.button>
          </div>
        ) : (
          <>
            {/* Popular presets: airy borderless text tags; active items marked with a tiny subtle dot + whisper tint */}
            <section aria-label={t.popular}>
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h3 className={sectionTitle}>{t.popular}</h3>
                {!shared && (
                  <a
                    href="?demo=1"
                    className={cx(
                      'inline-flex items-center rounded text-[11px] text-[#71717a] transition-colors hover:text-[#d4d4d8] hover:underline underline-offset-4',
                      isPhone && 'min-h-11',
                      FOCUS_RING,
                    )}
                  >
                    {t.demo}
                  </a>
                )}
              </div>
              <div className={cx('flex flex-wrap', isPhone ? 'gap-x-2 gap-y-1.5' : 'gap-x-1.5 gap-y-1')}>
                {dataSource.presets.map((preset) => {
                  const active = watchedIds.has(preset.id);
                  const title = pickTitle(preset.title, locale);
                  return (
                    <motion.button
                      key={preset.id}
                      type="button"
                      whileTap={{ scale: 0.97 }}
                      aria-pressed={active}
                      disabled={active}
                      aria-label={`${title} · ${active ? t.added : actionLabel}`}
                      onClick={() => handleAdd(preset)}
                      className={cx(
                        // Identical box for both states (no dot, same weight) so wrapping rows keep one rhythm.
                        'inline-flex max-w-full items-center rounded-md font-medium transition-colors',
                        isPhone ? 'min-h-[40px] px-2.5 text-[12.5px]' : 'h-7 px-2.5 text-[12px]',
                        FOCUS_RING,
                        active
                          ? 'cursor-default bg-white/[0.08] text-[#f4f4f5]'
                          : 'cursor-pointer bg-transparent text-[#71717a] hover:text-[#d4d4d8]',
                      )}
                    >
                      <span className="truncate">{title}</span>
                    </motion.button>
                  );
                })}
              </div>
            </section>

            {/* Watched list: borderless archival rows with hover surface elevation and minimal favorite icon */}
            <section aria-label={t.watchedList} className="flex flex-col">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <div className="flex items-baseline gap-1.5">
                  <h3 className={cx(sectionTitle, 'whitespace-nowrap')}>{t.watchedList}</h3>
                  <span className="font-mono text-[10.5px] text-[#52525b] tabular-nums">{watchedAnime.length}</span>
                </div>
                <div className={cx('flex flex-wrap items-center justify-end gap-y-1', isPhone ? 'gap-x-2' : 'gap-x-2.5')}>
                  {watchedAnime.length > 0 && (
                    <button
                      type="button"
                      onClick={() => useGraphStore.getState().setTierListOpen(true)}
                      title={t.tierListTip}
                      data-tier-open=""
                      className={cx(
                        'inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded text-[11px] text-[#71717a] transition-colors hover:text-[#e4e4e7]',
                        isPhone && 'min-h-[44px] px-2',
                        FOCUS_RING,
                      )}
                    >
                      <ListOrdered size={11} aria-hidden="true" />
                      {t.tierList}
                    </button>
                  )}
                  {watchedAnime.length > 0 && (
                    <button
                      type="button"
                      onClick={handleCopyBackup}
                      title={t.backupLinkTip}
                      className={cx(
                        'inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded text-[11px] text-[#71717a] transition-colors hover:text-[#e4e4e7]',
                        isPhone && 'min-h-[44px] px-2',
                        FOCUS_RING,
                      )}
                    >
                      <Link2 size={11} aria-hidden="true" />
                      {backupCopied ? t.backupCopied : t.backupLink}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!watchedAnime.length}
                    onClick={resetWatchedList}
                    title={t.resetListTip}
                    className={cx(
                      'inline-flex cursor-pointer items-center gap-1 rounded text-[11px] whitespace-nowrap break-keep text-[#71717a] transition-colors hover:text-[#e4e4e7] disabled:cursor-default disabled:opacity-40',
                      isPhone && 'min-h-[44px] px-2',
                      FOCUS_RING,
                    )}
                  >
                    <RotateCcw size={11} aria-hidden="true" />
                    {t.resetList}
                  </button>
                </div>
              </div>

              {backupFallbackUrl !== null && (
                <div className="mb-2.5 rounded-lg bg-white/[0.04] px-3 py-2">
                  <label htmlFor={backupInputId} className="mb-1 block text-[11px] text-[#a1a1aa]">
                    {t.copyFailed}
                  </label>
                  <input
                    id={backupInputId}
                    type="text"
                    readOnly
                    value={backupFallbackUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className={cx(
                      'w-full rounded-md bg-black/40 px-2 py-1 font-mono text-[11px] text-[#e4e4e7]',
                      FOCUS_RING,
                    )}
                  />
                </div>
              )}

              {saveFailed && (
                <p role="status" className="mb-2.5 rounded-lg bg-white/[0.04] px-3 py-2 text-[11.5px] text-[#d4a373]">
                  {t.saveFailedNotice}
                </p>
              )}

              {lastCleared && watchedAnime.length === 0 && (
                <div
                  role="status"
                  className="mb-2.5 flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-3 py-2 text-[11.5px] text-[#d4d4d8]"
                >
                  <span>{t.resetDone(lastCleared.count)}</span>
                  <button
                    type="button"
                    onClick={undoReset}
                    className={cx(
                      'shrink-0 cursor-pointer rounded font-medium text-[var(--accent)] underline-offset-2 transition-colors hover:underline',
                      isPhone && 'min-h-[44px] px-2',
                      FOCUS_RING,
                    )}
                  >
                    {t.undo}
                  </button>
                </div>
              )}

              {restoredFromBackup !== null && (
                <div
                  role="status"
                  className="mb-2.5 flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-3 py-2 text-[11.5px] text-[#d4d4d8]"
                >
                  <span>{t.restoredFromBackup(restoredFromBackup)}</span>
                  <button
                    type="button"
                    onClick={dismissRestoredNotice}
                    aria-label={t.close}
                    title={t.close}
                    className={cx(
                      'flex shrink-0 cursor-pointer items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-white/[0.08] hover:text-[#f4f4f5]',
                      isPhone ? 'h-11 w-11' : 'h-5 w-5',
                      FOCUS_RING,
                    )}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </div>
              )}

              {watchedAnime.length === 0 ? (
                <div className="py-6 text-center text-[12px] text-[#71717a]">
                  {t.emptyWatched}
                </div>
              ) : (
                <div className="-mx-2 flex flex-col gap-0.5">
                  <AnimatePresence initial={false}>
                    {watchedAnime.map((anime) => {
                      const isAnchor = anchorAnimeId === anime.id;
                      const isSelected = selectedNodeId === animeNodeId(anime.id);
                      const inGraph = animeById?.has(anime.id) ?? false;
                      const title = pickTitle(anime.title, locale);
                      return (
                        <motion.div
                          key={anime.id}
                          layout
                          initial={{ opacity: 0, y: -6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, x: -12 }}
                          transition={{ duration: 0.18, ease: 'easeOut' }}
                          className={cx(
                            'sc-row group flex items-center px-2 py-1.5',
                            isPhone ? 'min-h-[56px] gap-1.5' : 'gap-2',
                            isSelected && 'bg-white/[0.055]',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => inGraph && handleFocusAnime(anime.id)}
                            disabled={!inGraph}
                            title={inGraph ? `${title} · ${t.focusCluster}` : title}
                            className={cx(
                              'flex min-w-0 flex-1 items-center gap-3 rounded-md text-left',
                              isPhone ? 'min-h-[44px] py-1' : 'py-0.5',
                              FOCUS_RING,
                              inGraph ? 'cursor-pointer' : 'cursor-default',
                            )}
                          >
                            <div className="relative h-11 w-8 shrink-0 overflow-hidden rounded-[5px] bg-white/[0.04]">
                              <Avatar loading="lazy" src={anime.coverImage} name={anime.title.romaji} color={anime.color} alt={title} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12.5px] font-medium text-[#f4f4f5]">{title}</div>
                              <div className="mt-0.5 truncate text-[11px] text-[#71717a]">
                                {addingIds.has(anime.id) ? t.loadingCast : addErrors.has(anime.id) ? t.castUnavailable : animeMeta(t, anime)}
                              </div>
                            </div>
                          </button>

                          {/* Minimal borderless favorite icon */}
                          <motion.button
                            type="button"
                            whileTap={{ scale: 0.94 }}
                            onClick={() => { setAnchor(anime.id); if (animeById && !isAnchor && liveUpdate) rebuildGraph({ extend: true }); }}
                            aria-pressed={isAnchor}
                            aria-label={isAnchor ? `${title} · ${t.favorite}` : `${title} · ${t.setFavorite}`}
                            title={isAnchor ? t.favorite : t.setFavorite}
                            className={cx(
                              'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md transition-all',
                              isPhone ? 'h-11 w-11' : 'h-7 w-7',
                              FOCUS_RING,
                              isAnchor
                                ? 'text-[var(--fav)]'
                                : isPhone
                                  ? 'text-[#52525b] hover:text-[#d4d4d8]'
                                  : 'text-[#52525b] opacity-0 group-hover:opacity-100 hover:bg-white/[0.06] hover:text-[#d4d4d8] focus-visible:opacity-100',
                            )}
                          >
                            <Star
                              size={13}
                              strokeWidth={1.9}
                              className={isAnchor ? 'fill-current' : ''}
                              aria-hidden="true"
                            />
                          </motion.button>

                          <motion.button
                            type="button"
                            whileTap={{ scale: 0.94 }}
                            onClick={() => removeWatchedAnime(anime.id)}
                            aria-label={`${title} · ${t.remove}`}
                            title={t.remove}
                            className={cx(
                              'flex shrink-0 cursor-pointer items-center justify-center rounded-md text-[#52525b] transition-all hover:bg-white/[0.06] hover:text-[#f4f4f5]',
                              isPhone ? 'h-11 w-11' : 'h-7 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                              FOCUS_RING,
                            )}
                          >
                            <X size={isPhone ? 15 : 13} aria-hidden="true" />
                          </motion.button>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {showFooter && !peekMode && (
        <footer className="shrink-0 border-t border-line px-5 py-2">
          {animeById && !liveUpdate && hasPendingChanges && (
            <div className="mt-1 mb-2 flex flex-col gap-2 rounded-lg bg-white/[0.04] p-2.5">
              <p role="status" className="text-[11.5px] font-medium text-[var(--accent)]">
                {t.pendingGraphChanges}
              </p>
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={applyPendingGraphChanges}
                className={cx(
                  'flex w-full cursor-pointer items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2 text-[12.5px] font-medium whitespace-nowrap break-keep text-[#0b0b0c] transition-all hover:brightness-105',
                  isPhone && 'min-h-[44px]',
                  FOCUS_RING,
                )}
              >
                {t.updateGraph}
              </motion.button>
            </div>
          )}
          {animeById ? (
            /* Compact single-row footer bar: live-update switch left, ghost share action right. */
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={liveUpdate}
                onClick={() => setLiveUpdateMode(!liveUpdate)}
                title={t.liveUpdateTip}
                className={cx(
                  'group -ml-1 flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-left transition-colors',
                  isPhone && 'min-h-[44px]',
                  FOCUS_RING,
                )}
              >
                <Switch on={liveUpdate} />
                <span className="truncate text-[11.5px] font-medium text-[#a1a1aa] transition-colors group-hover:text-[#f4f4f5]">{t.liveUpdate}</span>
              </button>
              <button
                type="button"
                onClick={() => useGraphStore.getState().setShareOpen(true)}
                aria-label={t.share}
                title={t.share}
                className={cx(
                  '-mr-1.5 inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium whitespace-nowrap break-keep text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-[#f4f4f5]',
                  isPhone ? 'min-h-[44px]' : 'h-7',
                  FOCUS_RING,
                )}
              >
                <Share2 size={12} strokeWidth={2} aria-hidden="true" />
                {t.share}
              </button>
            </div>
          ) : (
            <motion.button
              type="button"
              whileTap={canGenerate ? { scale: 0.98 } : undefined}
              disabled={!canGenerate}
              onClick={onGenerate}
              title={hint ?? undefined}
              className={cx(
                'my-1.5 flex w-full items-center justify-center rounded-lg px-4 text-[12.5px] font-medium whitespace-nowrap break-keep transition-all',
                isPhone ? 'min-h-[44px] py-2.5' : 'py-2.5',
                FOCUS_RING,
                canGenerate
                  ? 'cursor-pointer bg-[var(--accent)] text-[#0b0b0c] hover:brightness-105'
                  : 'cursor-not-allowed bg-white/[0.04] text-[#71717a]',
              )}
            >
              {t.titleCount(watchedAnime.length)} · {t.generate}
            </motion.button>
          )}
          {!animeById && hint && <p className="mb-1.5 text-center text-[11px] text-[#71717a]">{hint}</p>}
        </footer>
      )}
    </>
  );
}

export function WatchedListDrawer({ dataSource, onGenerate }: WatchedListDrawerProps) {
  const t = useT();
  const watchedAnime = useGraphStore(useShallow((s) => s.watchedAnime));
  const leftDrawerOpen = useGraphStore((s) => s.leftDrawerOpen);
  const setLeftDrawerOpen = useGraphStore((s) => s.setLeftDrawerOpen);
  const hasPendingChanges = useGraphStore(selectHasPendingGraphChanges);
  const liveUpdate = useGraphStore((s) => s.liveUpdate);

  return (
    <div className="pointer-events-none fixed inset-0 z-30">
      <AnimatePresence mode="wait" initial={false}>
        {leftDrawerOpen ? (
          <motion.aside
            key="watched-drawer-open"
            initial={{ x: -360, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -360, opacity: 0 }}
            transition={DRAWER_SPRING}
            aria-label={t.watchedList}
            className="sc-panel pointer-events-auto absolute inset-y-0 left-0 flex w-[348px] max-w-[calc(100vw-24px)] flex-col overflow-hidden border-r border-line"
          >
            <WatchedListPanel
              dataSource={dataSource}
              onGenerate={onGenerate}
              onCollapse={() => setLeftDrawerOpen(false)}
            />
          </motion.aside>
        ) : (
          <motion.button
            key="watched-drawer-collapsed"
            type="button"
            initial={{ x: -24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -24, opacity: 0 }}
            transition={DRAWER_SPRING}
            whileTap={{ scale: 0.97 }}
            onClick={() => setLeftDrawerOpen(true)}
            aria-label={`${t.watchedList} ${watchedAnime.length} · ${t.expandDrawer}`}
            title={t.expandDrawer}
            className={cx(
              'sc-surface pointer-events-auto absolute top-3.5 left-4 flex h-9 cursor-pointer items-center gap-2 rounded-full pr-3.5 pl-3 text-[12px] font-medium text-[#e4e4e7] transition-colors hover:text-[#f4f4f5]',
              FOCUS_RING,
            )}
          >
            <PanelLeftOpen size={14} strokeWidth={1.9} className="text-[#a1a1aa]" aria-hidden="true" />
            <span>{t.watchedList}</span>
            <span className="font-mono text-[11px] font-medium tabular-nums text-[#71717a]">{watchedAnime.length}</span>
            {!liveUpdate && hasPendingChanges && (
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-label={t.pendingGraphChanges} />
            )}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
