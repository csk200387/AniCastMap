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

  if (shared && sharedSource === 'demo') {
    // Context (what this map is) and the way out are separate: the note may wrap by words, the action never wraps.
    return (
      <div
        data-shared-banner="true"
        role="region"
        aria-label={t.demoLabel}
        className="sc-surface fixed inset-x-2 z-40 mx-auto flex w-fit max-w-[calc(100%-1rem)] items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-3.5"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}
      >
        <p className="flex min-w-0 flex-1 flex-col leading-snug text-balance sm:flex-row sm:items-baseline sm:gap-2">
          <span className="text-[13px] font-semibold text-amber-100">{t.demoLabel}</span>
          <span className="text-[12px] text-zinc-400">{t.demoNote}</span>
        </p>
        <a
          href={location.pathname}
          className={cx(FOCUS_RING, 'inline-flex min-h-11 shrink-0 items-center rounded-lg border border-white/15 bg-white/[0.04] px-3 text-[13px] font-medium whitespace-nowrap text-white transition-colors hover:border-white/30 hover:bg-white/[0.08]')}
        >
          {t.myMap}
        </a>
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
                className={cx(BUTTON, FOCUS_RING, 'min-h-[44px] flex-1 bg-zinc-100 text-zinc-950 hover:bg-white')}
              >
                {isBackup ? t.backupReplace : t.sharedSave}
              </button>
              <button
                type="button"
                onClick={() => mergeSharedIntoMine(ds)}
                className={cx(BUTTON, FOCUS_RING, 'min-h-[44px] flex-1 border border-white/15 text-zinc-100 hover:border-white/30')}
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
            <button type="button" onClick={saveSharedAsMine} className={cx(BUTTON, FOCUS_RING, 'bg-zinc-100 text-zinc-950 hover:bg-white')}>
              {isBackup ? t.backupReplace : t.sharedSave}
            </button>
            <button type="button" onClick={() => mergeSharedIntoMine(ds)} className={cx(BUTTON, FOCUS_RING, 'border border-white/15 text-zinc-100 hover:border-white/30')}>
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
