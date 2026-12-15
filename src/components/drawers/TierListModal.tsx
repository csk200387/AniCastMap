import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ClipboardCopy, Download, Loader2, Pencil, RotateCcw, Undo2, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useGraphStore } from '../../store/useGraphStore';
import { useT } from '../../i18n/ui';
import { pickTitle, type AnimeRecord } from '../../types/contract';
import { MAX_TIER_TITLE, resolveTierList, TIER_COLORS, TIER_IDS, TIER_IMAGE_BRAND, TIER_IMAGE_CTA, tierOf, tierStatsText, useTierStore, type TierId, type TierRows } from '../../lib/tierList';
import { drawTierCard, tierCardBlob, type TierCardData } from '../../lib/tierCard';
import { cx } from '../nodes/nodeTheme';

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60';
type Status = 'idle' | 'busy' | 'done' | 'failed';
/** Where a title can go: a tier row, or back to the unplaced tray. */
type Target = TierId | 'TRAY';
const KEY_TO_TIER: Record<string, TierId> = { s: 'S', a: 'A', b: 'B', c: 'C', d: 'D', f: 'F', n: 'UNSEEN' };

/** 티어리스트: rank the watched list into S · A · B · C · D · F · 안봄 (drag on desktop, tap-to-place everywhere). */
export function TierListModal() {
  const open = useGraphStore((s) => s.tierListOpen);
  return <AnimatePresence>{open && <TierDialog />}</AnimatePresence>;
}

function TierDialog() {
  const t = useT();
  const { watched, locale, isPhone } = useGraphStore(useShallow((s) => ({ watched: s.watchedAnime, locale: s.locale, isPhone: s.isPhone })));
  const rows = useTierStore((s) => s.rows);
  const move = useTierStore((s) => s.move);
  const customTitle = useTierStore((s) => s.title);
  const setTitle = useTierStore((s) => s.setTitle);
  const posterTitle = customTitle.trim() || t.tierTitle;
  const close = () => useGraphStore.getState().setTierListOpen(false);

  const list = useMemo(() => resolveTierList(rows, watched), [rows, watched]);
  const placed = watched.length - list.unplaced.length;
  const [selected, setSelected] = useState<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<Target | null>(null);
  const [undo, setUndo] = useState<TierRows | null>(null);
  const [save, setSave] = useState<Status>('idle');
  const [copy, setCopy] = useState<Status>('idle');
  const panelRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const canCopyImage = typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function';

  const label = (tier: TierId) => (tier === 'UNSEEN' ? t.tierUnseen : tier);
  const titleOf = (a: AnimeRecord) => pickTitle(a.title, locale);
  const selectedAnime = selected === null ? undefined : watched.find((a) => a.id === selected);

  /* ---------- hover title tooltip (one shared, portaled so no overflow/transform clips it) ---------- */
  const [tip, setTip] = useState<{ el: HTMLElement; text: string } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const hideTip = (el?: HTMLElement) => setTip((cur) => (!el || cur?.el === el ? null : cur));
  // Any move/removal re-parents tiles: never leave a tooltip pointing at a stale spot.
  useEffect(() => setTip(null), [rows, watched, locale]);
  useEffect(() => {
    if (!tip) return;
    const hide = () => setTip(null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [tip]);
  // Re-measured every render (selection lift, tray header growth): above the poster, flipped below near the top, clamped to the viewport.
  useLayoutEffect(() => {
    const box = tipRef.current;
    if (!tip || !box) return;
    const r = tip.el.getBoundingClientRect();
    const { width: w, height: h } = box.getBoundingClientRect();
    const left = Math.min(Math.max(r.left + r.width / 2 - w / 2, 8), window.innerWidth - w - 8);
    const top = r.top - h - 6 >= 8 ? r.top - h - 6 : Math.min(r.bottom + 6, window.innerHeight - h - 8);
    box.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  });

  // A selection that left the list (removed elsewhere) is dropped.
  useEffect(() => {
    if (selected !== null && !watched.some((a) => a.id === selected)) setSelected(null);
  }, [watched, selected]);

  const place = (id: number, target: Target, beforeId?: number | null) => {
    move(id, target === 'TRAY' ? null : target, beforeId);
    setUndo(null);
  };

  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      // Typing the title must never place posters (S/A/…/Backspace are ordinary keys there).
      if (e.target instanceof Element && e.target.matches('input, textarea, [contenteditable="true"]')) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      const sel = selectedRef.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (sel !== null) setSelected(null);
        else close();
        return;
      }
      if (sel === null) return;
      const tier = KEY_TO_TIER[e.key.toLowerCase()];
      if (tier) {
        e.preventDefault();
        useTierStore.getState().move(sel, tier);
        setUndo(null);
        setSelected(null);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        useTierStore.getState().move(sel, null);
        setUndo(null);
        setSelected(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ---------- drag & drop (desktop pointer; touch uses tap-to-place) ---------- */
  const dragId = (e: DragEvent): number | null => {
    const id = Number(e.dataTransfer.getData('text/plain'));
    return Number.isSafeInteger(id) && id > 0 ? id : dragging;
  };
  const dropProps = (target: Target) => ({
    onDragOver: (e: DragEvent) => {
      if (dragging === null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (over !== target) setOver(target);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) setOver((o) => (o === target ? null : o));
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const id = dragId(e);
      if (id !== null) place(id, target);
      setOver(null);
      setDragging(null);
    },
  });

  /** Tap on a row (label or empty space): the selected poster goes to the end of that row. */
  const tapTarget = (target: Target) => {
    if (selected === null) return;
    place(selected, target);
    setSelected(null);
  };

  /* ---------- export ---------- */
  const cardData = (): TierCardData => {
    const tiles = {} as TierCardData['rows'];
    for (const tier of TIER_IDS) tiles[tier] = list.rows[tier].map((a) => ({ src: a.coverImage, color: a.color, title: titleOf(a) }));
    const labels = {} as TierCardData['labels'];
    for (const tier of TIER_IDS) labels[tier] = label(tier);
    return {
      title: posterTitle,
      brand: TIER_IMAGE_BRAND,
      date: new Intl.DateTimeFormat(locale === 'ko' ? 'ko-KR' : locale === 'ja' ? 'ja-JP' : 'en-US', { dateStyle: 'medium' }).format(new Date()),
      stats: tierStatsText(placed, watched.length),
      cta: TIER_IMAGE_CTA,
      labels,
      rows: tiles,
    };
  };
  const render = async (): Promise<Blob> => {
    const canvas = document.createElement('canvas');
    await drawTierCard(canvas, cardData());
    return tierCardBlob(canvas);
  };
  const flash = (set: (s: Status) => void, ok: boolean) => {
    set(ok ? 'done' : 'failed');
    window.setTimeout(() => set('idle'), 1800);
  };
  const download = async () => {
    setSave('busy');
    try {
      const href = URL.createObjectURL(await render());
      Object.assign(document.createElement('a'), { href, download: 'anicastmap-tier-list.png' }).click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      flash(setSave, true);
    } catch {
      flash(setSave, false);
    }
  };
  const copyImage = () => {
    setCopy('busy');
    // The item is built synchronously inside the click (Safari's user-activation rule); the blob resolves later.
    navigator.clipboard.write([new ClipboardItem({ 'image/png': render() })]).then(
      () => flash(setCopy, true),
      () => flash(setCopy, false),
    );
  };

  const reset = () => {
    setUndo(useTierStore.getState().rows);
    useTierStore.getState().clear(watched.map((a) => a.id));
    setSelected(null);
  };
  const undoReset = () => {
    if (undo) useTierStore.setState({ rows: undo });
    setUndo(null);
  };

  /* ---------- pieces ---------- */

  const tileProps = {
    isPhone,
    selected,
    dragging,
    labelOf: (tier: TierId | null) => (tier ? label(tier) : t.tierUnplaced),
    titleOf,
    onToggle: (id: number) => setSelected((cur) => (cur === id ? null : id)),
    onTip: (el: HTMLElement, text: string) => dragging === null && setTip({ el, text }),
    onTipEnd: hideTip,
    onDragStart: (id: number) => {
      setDragging(id);
      setSelected(null);
      setTip(null);
    },
    onDragEnd: () => {
      setDragging(null);
      setOver(null);
    },
    onDropOn: (e: DragEvent, anime: AnimeRecord, tier: TierId | null) => {
      const id = dragId(e);
      if (id !== null && id !== anime.id) place(id, tier ?? 'TRAY', tier ? anime.id : null);
      setOver(null);
      setDragging(null);
    },
  };

  const actionBtn = cx(
    'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 font-medium whitespace-nowrap text-zinc-100 transition-colors hover:border-white/25 hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-45',
    isPhone ? 'min-h-11 justify-center px-2 text-[12.5px]' : 'h-8 px-2.5 text-[12px]',
    FOCUS_RING,
  );
  const statusIcon = (s: Status, Idle: typeof Download) =>
    s === 'busy' ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : s === 'done' ? <Check size={14} aria-hidden="true" /> : <Idle size={14} aria-hidden="true" />;

  const actions = (
    <div className={cx('items-center gap-1.5', isPhone ? 'grid auto-cols-fr grid-flow-col' : 'flex')}>
      {undo ? (
        <button type="button" onClick={undoReset} className={actionBtn}>
          <Undo2 size={14} aria-hidden="true" />
          {t.tierUndo}
        </button>
      ) : (
        <button type="button" onClick={reset} disabled={placed === 0} className={actionBtn}>
          <RotateCcw size={14} aria-hidden="true" />
          {t.tierReset}
        </button>
      )}
      <button type="button" onClick={() => void download()} disabled={placed === 0 || save === 'busy'} className={actionBtn}>
        {statusIcon(save, Download)}
        {save === 'failed' ? t.copyFailed : t.tierImage}
      </button>
      {canCopyImage && (
        <button type="button" onClick={copyImage} disabled={placed === 0 || copy === 'busy'} className={actionBtn}>
          {statusIcon(copy, ClipboardCopy)}
          {copy === 'done' ? t.copied : copy === 'failed' ? t.copyFailed : t.tierCopyImage}
        </button>
      )}
    </div>
  );

  const hint = selectedAnime ? t.tierSelected(titleOf(selectedAnime)) : isPhone ? t.tierHintTap : t.tierHintDrag;

  return (
    <motion.div
      className={cx('fixed inset-0 z-50 flex items-center justify-center bg-black/65', isPhone ? 'p-0' : 'p-4')}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <motion.div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={posterTitle}
        data-tier-dialog=""
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
        className={cx(
          'sc-surface flex w-full flex-col overflow-hidden outline-none',
          isPhone ? 'h-full rounded-none border-0' : 'max-h-[92vh] max-w-[1040px] rounded-2xl',
        )}
      >
        <header className={cx('flex shrink-0 flex-col gap-2 border-b border-white/8', isPhone ? 'px-3 py-2.5' : 'px-4 py-3')}>
          <div className="flex items-center gap-3">
            <div className="mr-auto min-w-0">
              <h2 className="sr-only">{posterTitle}</h2>
              <div className="relative max-w-[420px]">
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t.tierTitle}
                maxLength={MAX_TIER_TITLE}
                aria-label={t.tierTitleEdit}
                title={t.tierTitleEdit}
                data-tier-title=""
                className={cx(
                  '-ml-1.5 w-full rounded-md pr-6 border border-transparent bg-transparent px-1.5 font-semibold tracking-[-0.01em] text-white placeholder:text-white/85 hover:border-white/15 focus:border-white/35 focus:bg-black/30 focus:outline-none',
                  isPhone ? 'min-h-11 text-[16px]' : 'h-7 text-[14px]',
                )}
              />
              <Pencil size={12} className="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
              </div>
              <p className="mt-0.5 text-[11.5px] text-zinc-400 tabular-nums" data-tier-stats="">{tierStatsText(placed, watched.length)}</p>
            </div>
            {!isPhone && actions}
            <button
              type="button"
              onClick={close}
              aria-label={t.close}
              className={cx(
                'flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-zinc-400 hover:border-white/25 hover:text-white',
                isPhone ? 'h-11 w-11' : 'h-8 w-8',
                FOCUS_RING,
              )}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          {isPhone && actions}
        </header>

        {watched.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13px] text-zinc-400">{t.tierEmpty}</p>
        ) : (
          <>
            <p
              className={cx('shrink-0 border-b border-white/6 px-4 py-2 text-[11.5px] break-keep', selectedAnime ? 'text-white' : 'text-zinc-400')}
              aria-live="polite"
              title={isPhone ? undefined : t.tierKeys}
            >
              {hint}
            </p>
            <div className="sc-scroll min-h-0 flex-1 overflow-y-auto" data-tier-rows="">
              {TIER_IDS.map((tier) => {
                const items = list.rows[tier];
                const canTake = selected !== null && tierOf(rows, selected) !== tier;
                return (
                  <div key={tier} role="group" aria-label={label(tier)} data-tier-row={tier} className="flex border-b border-black/60" {...dropProps(tier)}>
                    <button
                      type="button"
                      onClick={() => tapTarget(tier)}
                      aria-label={selected !== null ? t.tierMoveHere(label(tier)) : label(tier)}
                      className={cx(
                        'flex shrink-0 cursor-pointer items-center justify-center font-extrabold text-[#14161d] break-keep',
                        isPhone ? 'w-14' : 'w-[72px]',
                        tier === 'UNSEEN' ? (isPhone ? 'text-[13px]' : 'text-[14px]') : isPhone ? 'text-[22px]' : 'text-[26px]',
                        FOCUS_RING,
                      )}
                      style={{ background: TIER_COLORS[tier] }}
                    >
                      {label(tier)}
                    </button>
                    <div
                      onClick={() => tapTarget(tier)}
                      className={cx(
                        'flex min-w-0 flex-1 flex-wrap content-start items-start gap-1.5 p-1.5 transition-colors',
                        isPhone ? 'min-h-[86px]' : 'min-h-[98px]',
                        over === tier ? 'bg-white/[0.09]' : canTake ? 'cursor-pointer bg-white/[0.035] hover:bg-white/[0.07]' : 'bg-white/[0.015]',
                      )}
                    >
                      {items.map((a) => (
                        <Tile key={a.id} anime={a} tier={tier} {...tileProps} />
                      ))}
                      {items.length === 0 && (over === tier || selected !== null) && (
                        <span className="pointer-events-none self-center px-2 text-[11px] text-zinc-500">{t.tierEmptyRow}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <section
              aria-label={t.tierUnplaced}
              data-tier-tray=""
              onClick={() => tapTarget('TRAY')}
              {...dropProps('TRAY')}
              className={cx(
                'sc-scroll shrink-0 overflow-y-auto border-t border-white/10 px-3 pt-2 pb-3 transition-colors',
                isPhone ? 'max-h-[34%]' : 'max-h-[30%]',
                over === 'TRAY' ? 'bg-white/[0.07]' : 'bg-black/25',
                selected !== null && tierOf(rows, selected) !== null && 'cursor-pointer',
              )}
            >
              <h3 className="mb-1.5 flex items-center gap-2 text-[11.5px] font-semibold text-zinc-400">
                {selected !== null && tierOf(rows, selected) !== null ? (
                  <button
                    type="button"
                    data-tier-return=""
                    onClick={(e) => {
                      e.stopPropagation();
                      tapTarget('TRAY');
                    }}
                    className={cx(
                      'inline-flex cursor-pointer items-center gap-1 rounded-md border border-white/20 bg-white/[0.06] text-zinc-100 hover:border-white/40',
                      isPhone ? 'min-h-11 px-3' : 'h-7 px-2',
                      FOCUS_RING,
                    )}
                  >
                    <Undo2 size={12} aria-hidden="true" />
                    {t.tierBackToTray}
                  </button>
                ) : (
                  t.tierUnplaced
                )}
                <span className="font-mono text-[11px] font-normal text-zinc-500">{list.unplaced.length}</span>
              </h3>
              {list.unplaced.length === 0 ? (
                <p className="py-2 text-[11.5px] text-zinc-500">{t.tierUnplacedEmpty}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {list.unplaced.map((a) => (
                    <Tile key={a.id} anime={a} tier={null} {...tileProps} />
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </motion.div>
      {tip &&
        createPortal(
          <div
            ref={tipRef}
            aria-hidden="true"
            data-tier-tip=""
            className="pointer-events-none fixed top-0 left-0 z-[60] w-max max-w-[min(320px,calc(100vw-16px))] rounded-lg border border-white/15 bg-[#0d0f15]/95 px-2.5 py-1.5 text-[12.5px] leading-snug font-semibold break-keep text-white shadow-[0_8px_24px_rgba(0,0,0,0.55)] [overflow-wrap:anywhere]"
          >
            {tip.text}
          </div>,
          document.body,
        )}
    </motion.div>
  );
}

const TILE_FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60';

interface TileProps {
  anime: AnimeRecord;
  tier: TierId | null;
  isPhone: boolean;
  selected: number | null;
  dragging: number | null;
  labelOf: (tier: TierId | null) => string;
  titleOf: (anime: AnimeRecord) => string;
  onToggle: (id: number) => void;
  onTip: (el: HTMLElement, text: string) => void;
  onTipEnd: (el: HTMLElement) => void;
  onDragStart: (id: number) => void;
  onDragEnd: () => void;
  onDropOn: (e: DragEvent, anime: AnimeRecord, tier: TierId | null) => void;
}

/** One poster. Top-level (stable identity) so a re-render mid-drag never remounts the dragged element. */
function Tile({ anime, tier, isPhone, selected, dragging, labelOf, titleOf, onToggle, onTip, onTipEnd, onDragStart, onDragEnd, onDropOn }: TileProps) {
  const title = titleOf(anime);
  const isSelected = selected === anime.id;
  const [broken, setBroken] = useState(false);
  return (
    <button
      type="button"
      draggable={!isPhone}
      data-tier-tile={anime.id}
      aria-pressed={isSelected}
      aria-label={`${title} · ${labelOf(tier)}`}
      // Mouse hover / keyboard focus only: touch taps never raise the tooltip.
      onPointerEnter={(e) => e.pointerType === 'mouse' && onTip(e.currentTarget, title)}
      onPointerLeave={(e) => onTipEnd(e.currentTarget)}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && onTip(e.currentTarget, title)}
      onBlur={(e) => onTipEnd(e.currentTarget)}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(anime.id);
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', String(anime.id));
        e.dataTransfer.effectAllowed = 'move';
        onDragStart(anime.id);
      }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => {
        if (dragging === null || dragging === anime.id) return;
        e.preventDefault();
      }}
      onDrop={(e) => {
        // Dropping on a poster inserts in front of it (reorder inside a row, or place at a position).
        e.preventDefault();
        e.stopPropagation();
        onDropOn(e, anime, tier);
      }}
      className={cx(
        'relative shrink-0 cursor-pointer overflow-hidden rounded-md border bg-zinc-900 transition-[transform,box-shadow,opacity]',
        isPhone ? 'h-[74px] w-[52px]' : 'h-[86px] w-[60px]',
        TILE_FOCUS,
        isSelected ? 'z-10 -translate-y-0.5 border-white shadow-[0_0_0_2px_rgba(255,255,255,0.9)]' : 'border-white/10 hover:border-white/40',
        dragging === anime.id && 'opacity-40',
      )}
    >
      {anime.coverImage && !broken ? (
        <img src={anime.coverImage} alt="" draggable={false} loading="lazy" onError={() => setBroken(true)} className="pointer-events-none h-full w-full object-cover" />
      ) : (
        <span
          className="pointer-events-none flex h-full w-full items-start p-1 text-left text-[10px] leading-tight font-semibold break-keep text-white"
          style={{ background: `linear-gradient(160deg, ${anime.color}cc, #12141c)` }}
        >
          <span className="line-clamp-5">{title}</span>
        </span>
      )}
    </button>
  );
}
