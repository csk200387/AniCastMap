import { motion } from 'framer-motion';
import { PanelLeftOpen } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import { useT } from '../../i18n/ui';
import { cx } from '../nodes/nodeTheme';
import { RestoreLoadingView } from './RestoreLoadingView';

export const OPEN_WATCHED_LIST_EVENT = 'anicast:open-watched-list';

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0b0c]';

/**
 * First visit: an intro set straight on the empty map, next to where the list opens (left on desktop, above the
 * controls on phones) — no centred modal card.
 */
export function EmptyState() {
  const t = useT();
  const isPhone = useGraphStore((s) => s.isPhone);
  const leftDrawerOpen = useGraphStore((s) => s.leftDrawerOpen);
  const setLeftDrawerOpen = useGraphStore((s) => s.setLeftDrawerOpen);
  const restoring = useGraphStore((s) => s.restoring);

  const shared = useGraphStore((s) => s.isSharedView);

  if (restoring) return <RestoreLoadingView />;

  if (!isPhone && leftDrawerOpen) return null;

  const handleOpen = () => {
    if (isPhone) window.dispatchEvent(new CustomEvent(OPEN_WATCHED_LIST_EVENT));
    else setLeftDrawerOpen(true);
  };

  return (
    <div
      className={cx(
        'pointer-events-none fixed z-10 flex',
        isPhone ? 'inset-x-0 px-5' : 'inset-y-0 left-0 items-center pl-[max(96px,7vw)]',
      )}
      style={isPhone ? { bottom: 'calc(env(safe-area-inset-bottom, 0px) + 104px)' } : undefined}
    >
      <motion.section
        aria-labelledby="sc-intro-title"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: 'easeOut' }}
        className={cx('pointer-events-auto w-full', !isPhone && 'max-w-[440px]')}
      >
        <h1 id="sc-intro-title" className={cx('font-semibold tracking-[-0.03em] text-white', isPhone ? 'text-[24px] leading-[1.2]' : 'text-[34px] leading-[1.15]')}>
          {t.brand}
        </h1>
        <p className={cx('mt-3 text-zinc-300 text-pretty', isPhone ? 'text-[14.5px] leading-[1.55]' : 'text-[16px] leading-[1.6]')}>{t.emptyBody}</p>
        <p className="mt-2 text-[13px] leading-normal text-zinc-500 text-pretty">{t.emptyStep}</p>
        <div className={cx('mt-6 flex gap-2.5', isPhone ? 'flex-col items-stretch' : 'flex-wrap items-center')}>
          <motion.button
            type="button"
            whileTap={{ scale: 0.98 }}
            onClick={handleOpen}
            className={cx(
              'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-5 text-[13.5px] font-medium whitespace-nowrap text-[#0b0b0c] transition-all hover:brightness-105',
              FOCUS_RING,
            )}
          >
            <PanelLeftOpen size={16} aria-hidden="true" />
            {shared ? t.openDrawer : t.startMap}
          </motion.button>
          {!shared && (
            <a
              href="?demo=1"
              className={cx(
                'inline-flex min-h-11 items-center justify-center rounded-lg bg-white/[0.05] px-5 text-[13.5px] font-medium whitespace-nowrap text-[#e4e4e7] transition-colors hover:bg-white/[0.09] hover:text-[#f4f4f5]',
                FOCUS_RING,
              )}
            >
              {t.demo}
            </a>
          )}
        </div>
      </motion.section>
    </div>
  );
}
