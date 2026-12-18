import { AnimatePresence, motion } from 'framer-motion';
import { useGraphStore } from '../../store/useGraphStore';
import { useDataSource } from '../../lib/dataSource';
import { mergeSharedIntoMine, returnToMyMap, saveSharedAsMine } from '../../lib/session';
import { useT } from '../../i18n/ui';
import { cx } from '../nodes/nodeTheme';

/** Height the HUD reserves under the banner while a shared map is open. */
export const SHARED_BANNER_OFFSET = 56;
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50';
const BUTTON = 'cursor-pointer rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap break-keep transition-colors';

/** Shared-link sandbox: nothing is saved until the visitor picks one of these. */
export function SharedBanner() {
  const t = useT();
  const ds = useDataSource();
  const shared = useGraphStore((s) => s.isSharedView);
  const sharedSource = useGraphStore((s) => s.sharedSource);
  const ownSavedCount = useGraphStore((s) => s.ownSavedCount);

  const isBackup = sharedSource === 'backup';
  const bannerText = isBackup ? t.backupBanner : t.sharedBanner;

  const isPhone = useGraphStore((s) => s.isPhone);
  const leftOpen = useGraphStore((s) => s.leftDrawerOpen);
  const rightOpen = useGraphStore((s) => s.selectedNodeId !== null && s.graph !== null);
  const desktopCanvasPad = !isPhone ? { paddingLeft: leftOpen ? 364 : 12, paddingRight: rightOpen ? 392 : 12 } : undefined;

  if (shared && sharedSource === 'demo') {
    // Context (what this map is) and the way out are separate: the note may wrap by words, the action never wraps.
    return (
      <div
        className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-2 transition-[padding] duration-300 ease-out"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 8px)', ...desktopCanvasPad }}
      >
        <div
          data-shared-banner="true"
          role="region"
          aria-label={t.demoLabel}
          className="sc-surface pointer-events-auto flex w-fit max-w-full items-center gap-3 rounded-full py-1 pr-1.5 pl-4"
        >
          <p className="flex min-w-0 flex-1 flex-col leading-snug text-balance sm:flex-row sm:items-baseline sm:gap-2">
            <span className="text-[12px] font-medium text-[var(--accent)]">{t.demoLabel}</span>
            <span className="text-[11.5px] text-[#71717a]">{t.demoNote}</span>
          </p>
          <a
            href={location.pathname}
            className={cx(FOCUS_RING, 'inline-flex min-h-8 shrink-0 items-center rounded-full bg-white/[0.07] px-3 text-[11.5px] font-medium whitespace-nowrap text-[#f4f4f5] transition-colors hover:bg-white/[0.12]')}
          >
            {t.myMap}
          </a>
        </div>
      </div>
    );
  }

  if (isPhone) {
    return (
      <AnimatePresence>
        {shared && (
          <motion.div
            key="shared-banner-phone"
            data-shared-banner="true"
            role="region"
            aria-label={bannerText}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            style={{ top: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}
            className="sc-surface pointer-events-auto fixed inset-x-2.5 z-40 flex flex-col gap-1.5 rounded-2xl p-2"
          >
            <span className="px-1.5 text-center text-[12px] font-medium break-keep text-zinc-200">{bannerText}</span>
            {ownSavedCount > 0 && <span className="px-1.5 text-center text-[11px] break-keep text-zinc-400">{t.ownListSafe(ownSavedCount)}</span>}
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={saveSharedAsMine}
                className={cx(BUTTON, FOCUS_RING, 'min-h-[44px] flex-1 bg-[var(--accent)] text-[#0b0b0c] hover:brightness-105')}
              >
                {isBackup ? t.backupReplace : t.sharedSave}
              </button>
              <button
                type="button"
                onClick={() => mergeSharedIntoMine(ds)}
                className={cx(BUTTON, FOCUS_RING, 'min-h-[44px] flex-1 bg-white/[0.07] text-[#f4f4f5] hover:bg-white/[0.12]')}
              >
                {isBackup ? t.backupMerge : t.sharedMerge}
              </button>
              <button
                type="button"
                onClick={() => returnToMyMap(ds)}
                className={cx(BUTTON, FOCUS_RING, 'min-h-[44px] px-3 text-zinc-400 hover:text-zinc-100')}
              >
                {isBackup ? t.backupKeep : t.sharedReturn}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  return (
    <AnimatePresence>
      {shared && (
        <motion.div
          key="shared-banner"
          role="region"
          aria-label={bannerText}
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.18 }}
          className="sc-surface pointer-events-auto fixed inset-x-3 top-3 z-40 mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1.5 rounded-2xl px-3 py-2 sm:py-1.5 sm:pr-1.5 sm:pl-3.5"
        >
          <div className="mr-1 flex max-w-full flex-col text-center break-keep wrap-break-word sm:text-left">
            <span className="text-[12px] font-medium text-zinc-200">{bannerText}</span>
            {ownSavedCount > 0 && <span className="text-[11px] text-zinc-400">{t.ownListSafe(ownSavedCount)}</span>}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <button type="button" onClick={saveSharedAsMine} className={cx(BUTTON, FOCUS_RING, 'bg-[var(--accent)] text-[#0b0b0c] hover:brightness-105')}>
              {isBackup ? t.backupReplace : t.sharedSave}
            </button>
            <button type="button" onClick={() => mergeSharedIntoMine(ds)} className={cx(BUTTON, FOCUS_RING, 'bg-white/[0.07] text-[#f4f4f5] hover:bg-white/[0.12]')}>
              {isBackup ? t.backupMerge : t.sharedMerge}
            </button>
            <button type="button" onClick={() => returnToMyMap(ds)} className={cx(BUTTON, FOCUS_RING, 'text-zinc-400 hover:text-zinc-100')}>
              {isBackup ? t.backupKeep : t.sharedReturn}
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
