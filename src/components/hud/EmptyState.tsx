import { motion } from 'framer-motion';
import { PanelLeftOpen } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import { useT } from '../../i18n/ui';
import { cx } from '../nodes/nodeTheme';

export const OPEN_WATCHED_LIST_EVENT = 'anicast:open-watched-list';

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#090a0f]';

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

  if (restoring) {
    return (
      <div className={`pointer-events-none fixed inset-0 ${isPhone ? 'z-10' : 'z-20'} flex items-center justify-center p-4`}>
        <p role="status" className="sc-surface rounded-lg px-4 py-2.5 text-[13px] text-zinc-300">
          {t.restoring}
        </p>
      </div>
    );
  }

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
              'inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-lg bg-zinc-100 px-5 text-[14px] font-semibold whitespace-nowrap text-zinc-950 transition-colors hover:bg-white',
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
                'inline-flex min-h-12 items-center justify-center rounded-lg border border-white/20 px-5 text-[14px] font-medium whitespace-nowrap text-zinc-100 transition-colors hover:border-white/40 hover:bg-white/[0.05]',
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
