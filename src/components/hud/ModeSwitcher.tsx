import { memo, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { LayoutGrid, Mic, SlidersHorizontal, User } from 'lucide-react';
import { VIEW_MODES, type DisplayLocale, type ViewMode } from '../../types/contract';
import { useGraphStore } from '../../store/useGraphStore';
import { useT } from '../../i18n/ui';
import { cx } from '../nodes/nodeTheme';
import { FilterToggles } from './FilterToggles';

const MODE_META: Record<ViewMode, { key: 'modeCharacter' | 'modeVa' | 'modeDetail'; hotkey: string; Icon: typeof User }> = {
  MODE_CHARACTER: { key: 'modeCharacter', hotkey: '1', Icon: User },
  MODE_VA: { key: 'modeVa', hotkey: '2', Icon: Mic },
  MODE_DETAIL: { key: 'modeDetail', hotkey: '3', Icon: LayoutGrid },
};

const LOCALES: ReadonlyArray<{ id: DisplayLocale; label: string; aria: string }> = [
  { id: 'ko', label: 'KR', aria: '한국어' },
  { id: 'ja', label: 'JP', aria: '日本語' },
  { id: 'en', label: 'EN', aria: 'English' },
];

const PILL_SPRING = { type: 'spring', stiffness: 440, damping: 34 } as const;
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40';

/**
 * Single-row slim floating toolbar: view modes (캐릭터 / 성우 / 상세) · filter popover trigger · locale (KR / JP / EN).
 * Keyboard shortcuts remain active globally and are surfaced quietly via button tooltips instead of keycap chrome.
 */
export const ModeSwitcher = memo(function ModeSwitcher() {
  const t = useT();
  const viewMode = useGraphStore((s) => s.viewMode);
  const setViewMode = useGraphStore((s) => s.setViewMode);
  const locale = useGraphStore((s) => s.locale);
  const setLocale = useGraphStore((s) => s.setLocale);
  const activeFilterCount = useGraphStore(
    (s) =>
      Number(s.showSupportingRoles) +
      Number(s.includeSubVoiceActors) +
      Number(s.bridgesOnly) +
      Number(s.showNameLabels),
  );

  const [filterOpen, setFilterOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setFilterOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [filterOpen]);

  return (
    <div ref={wrapRef} className="pointer-events-auto relative flex flex-col items-center">
      <div
        className="sc-surface flex items-center gap-1 rounded-full px-1.5 py-1"
        role="toolbar"
        aria-label={`${t.modeGroup} / ${t.filterShort} / ${t.localeGroup}`}
      >
        {/* View mode switcher */}
        <div className="flex items-center gap-0.5" role="group" aria-label={t.modeGroup}>
          {VIEW_MODES.map((mode) => {
            const { key, hotkey, Icon } = MODE_META[mode];
            const active = viewMode === mode;

            return (
              <motion.button
                key={mode}
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={() => setViewMode(mode)}
                aria-pressed={active}
                title={`${t[key]} (${hotkey})`}
                className={cx(
                  'relative flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 transition-colors',
                  FOCUS_RING,
                  active ? 'text-[#f4f4f5]' : 'text-[#a1a1aa] hover:text-[#f4f4f5]',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="sc-mode-pill"
                    transition={PILL_SPRING}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-white/[0.09]"
                  />
                )}
                <Icon
                  size={13}
                  strokeWidth={1.9}
                  className={cx('relative z-10 shrink-0', active ? 'text-[var(--accent)]' : 'text-[#71717a]')}
                  aria-hidden="true"
                />
                <span className="relative z-10 text-[12px] font-medium tracking-[-0.01em] whitespace-nowrap">{t[key]}</span>
              </motion.button>
            );
          })}
        </div>

        <span className="mx-1 h-3.5 w-px shrink-0 bg-white/[0.08]" aria-hidden="true" />

        {/* Collapsed filter popover trigger */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          onClick={() => setFilterOpen((o) => !o)}
          aria-expanded={filterOpen}
          aria-haspopup="dialog"
          aria-label={t.filterGroup}
          title={t.filterGroup}
          className={cx(
            'relative flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors',
            FOCUS_RING,
            filterOpen || activeFilterCount > 0
              ? 'bg-white/[0.07] text-[#f4f4f5]'
              : 'text-[#a1a1aa] hover:bg-white/[0.04] hover:text-[#f4f4f5]',
          )}
        >
          <SlidersHorizontal
            size={13}
            strokeWidth={1.9}
            className={cx('shrink-0', activeFilterCount > 0 ? 'text-[var(--accent)]' : 'text-[#71717a]')}
            aria-hidden="true"
          />
          <span>{t.filterShort}</span>
          {activeFilterCount > 0 && (
            <span className="ml-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)]/20 px-1 font-mono text-[10px] font-medium text-[var(--accent)]">
              {activeFilterCount}
            </span>
          )}
        </motion.button>

        <span className="mx-1 h-3.5 w-px shrink-0 bg-white/[0.08]" aria-hidden="true" />

        {/* Restrained inline locale switcher */}
        <div className="flex items-center gap-0.5 pr-0.5" role="group" aria-label={t.localeGroup}>
          {LOCALES.map((item) => {
            const active = locale === item.id;
            return (
              <motion.button
                key={item.id}
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={() => setLocale(item.id)}
                aria-pressed={active}
                aria-label={item.aria}
                title={item.aria}
                className={cx(
                  'relative cursor-pointer rounded-full px-2 py-1 font-mono text-[10.5px] font-medium tracking-[0.03em] transition-colors',
                  FOCUS_RING,
                  active ? 'text-[#f4f4f5]' : 'text-[#71717a] hover:text-[#d4d4d8]',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="sc-locale-pill"
                    transition={PILL_SPRING}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-white/[0.09]"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* Filter popover panel */}
      <AnimatePresence>
        {filterOpen && (
          <motion.div
            key="filter-popover"
            role="dialog"
            aria-label={t.filterGroup}
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="pointer-events-auto absolute top-[calc(100%+8px)] z-30 w-[312px] rounded-2xl border border-line bg-[#161619]/[0.98] p-2 shadow-[0_16px_40px_rgba(0,0,0,0.65)]"
          >
            <FilterToggles />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
