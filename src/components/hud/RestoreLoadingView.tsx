import { useMemo } from 'react';
import { motion, MotionConfig } from 'framer-motion';
import { Check, Link2 } from 'lucide-react';
import { useT } from '../../i18n/ui';
import { useGraphStore } from '../../store/useGraphStore';
import { findLiveBridges, pickName, pickTitle, type AnimeRecord, type DisplayLocale, type LiveBridge } from '../../types/contract';
import { Avatar } from '../nodes/Avatar';
import { cx } from '../nodes/nodeTheme';

const BRIDGE = '#7cf3ff';
/** Poster slots: two rows on either layout (6 / 8 columns). */
const SLOTS = { phone: 12, desktop: 16 };
const BRIDGE_ROWS = { phone: 3, desktop: 3 };
const NONE: readonly AnimeRecord[] = [];
const POP ={ type: 'spring', stiffness: 420, damping: 28 } as const;

/**
 * Full-screen restore (saved map, share / backup link): live steps + progress, the list's posters popping in as
 * their casts arrive, and the shared ("bridge") voice actors found so far.
 */
export function RestoreLoadingView() {
  const t = useT();
  const isPhone = useGraphStore((s) => s.isPhone);
  const leftDrawerOpen = useGraphStore((s) => s.leftDrawerOpen);
  const isSharedView = useGraphStore((s) => s.isSharedView);
  const locale = useGraphStore((s) => s.locale);
  const progress = useGraphStore((s) => s.restoreProgress);
  const resolved = progress?.resolved ?? NONE;
  const bridges = useMemo(() => findLiveBridges(resolved), [resolved]);

  const total = progress?.total ?? 0;
  const loaded = progress?.loaded ?? 0;
  const connecting = progress?.phase === 'connecting';
  const pct = total ? Math.round((loaded / total) * 100) : 0;
  const step = connecting ? 1 : 0;

  const cap = isPhone ? SLOTS.phone : SLOTS.desktop;
  const overflow = total > cap;
  const slots = overflow ? cap - 1 : total;
  const posters = resolved.slice(0, slots);
  const rows = isPhone ? BRIDGE_ROWS.phone : BRIDGE_ROWS.desktop;

  const containerStyle = isPhone
    ? {
        paddingTop: isSharedView ? 'calc(env(safe-area-inset-top, 0px) + 164px)' : 'calc(env(safe-area-inset-top, 0px) + 68px)',
        paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 84px)',
      }
    : {
        paddingTop: isSharedView ? 164 : 112,
        paddingBottom: 16,
        paddingLeft: leftDrawerOpen ? 376 : 16,
        paddingRight: 16,
      };

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-restore-loader={progress?.phase ?? 'fetching'}
        className={cx('pointer-events-none fixed inset-0 flex items-center justify-center overflow-y-auto px-4', isPhone ? 'z-10' : 'z-20')}
        style={containerStyle}
      >
        <motion.section
          aria-labelledby="sc-restore-title"
          aria-busy="true"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: 'easeOut' }}
          className={cx('sc-surface pointer-events-auto my-auto w-full max-w-[560px] rounded-2xl', isPhone ? 'p-4' : 'p-5')}
        >
          <p className="flex items-center gap-2 text-[11px] font-medium tracking-[0.06em] text-zinc-500">
            <span className="relative flex size-2" aria-hidden="true">
              <span className="absolute inset-0 animate-ping rounded-full opacity-60 motion-reduce:animate-none" style={{ background: BRIDGE }} />
              <span className="relative size-2 rounded-full" style={{ background: BRIDGE }} />
            </span>
            {t.appTitle}
          </p>
          <h2 id="sc-restore-title" className={cx('mt-1.5 font-semibold tracking-[-0.02em] text-white text-balance', isPhone ? 'text-[17px]' : 'text-[20px]')}>
            {t.restoreTitle[progress?.source ?? 'saved']}
          </h2>

          <ol className="mt-3 grid grid-cols-3 gap-2" aria-label={t.restoreProgressLabel}>
            {t.restoreSteps.map((label, i) => (
              <li
                key={label}
                aria-current={i === step ? 'step' : undefined}
                className={cx(
                  'flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] leading-tight transition-colors',
                  i === step ? 'border-[#7cf3ff]/40 bg-[#7cf3ff]/[0.07] text-white' : i < step ? 'border-white/10 text-zinc-300' : 'border-white/[0.06] text-zinc-500',
                )}
              >
                <span
                  className={cx('grid size-4 shrink-0 place-items-center rounded-full font-mono text-[9.5px]', i === step ? 'text-[#090a0f]' : 'bg-white/10')}
                  style={i === step ? { background: BRIDGE } : undefined}
                  aria-hidden="true"
                >
                  {i < step ? <Check size={10} strokeWidth={3} /> : i + 1}
                </span>
                <span className="min-w-0 break-keep">{label}</span>
              </li>
            ))}
          </ol>

          <div className="mt-3.5 flex items-baseline justify-between gap-3 text-[12px]">
            <span role="status" className="min-w-0 truncate text-zinc-400">{t.restoreStatus(loaded, total)}</span>
            <span className="shrink-0 font-mono text-zinc-300 tabular-nums">
              {loaded}/{total} <span style={{ color: BRIDGE }}>{connecting ? 100 : pct}%</span>
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={t.restoreProgressLabel}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={loaded}
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.07]"
          >
            <div
              className="h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{
                width: `${Math.max(connecting ? 100 : pct, 3)}%`,
                background: `linear-gradient(90deg, #4f7dff, ${BRIDGE})`,
                boxShadow: '0 0 12px rgba(124, 243, 255, 0.45)',
              }}
            />
          </div>

          <h3 className="mt-4 mb-1.5 text-[11.5px] font-semibold text-zinc-400">{t.restoreTitles}</h3>
          <ul className={cx('grid', isPhone ? 'grid-cols-6 gap-1.5' : 'grid-cols-8 gap-2')}>
            {posters.map((r) => (
              <Poster key={r.id} anime={r} title={pickTitle(r.title, locale)} />
            ))}
            {Array.from({ length: Math.max(0, slots - posters.length) }, (_, i) => (
              <li key={`wait-${i}`} className="sc-skeleton aspect-[2/3] rounded-md" aria-hidden="true" />
            ))}
            {overflow && (
              <li
                className="grid aspect-[2/3] place-items-center rounded-md border border-white/10 bg-white/[0.04] font-mono text-[11px] text-zinc-300"
                title={t.restoreMoreTitles(total - slots)}
              >
                +{total - slots}
              </li>
            )}
          </ul>

          <div className="mt-4 border-t border-white/[0.08] pt-3.5">
            <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-200" aria-live="polite">
              <Link2 size={13} style={{ color: BRIDGE }} aria-hidden="true" />
              {t.restoreBridges(bridges.length)}
            </h3>
            {bridges.length ? (
              <ul className="mt-2 flex flex-col gap-1.5">
                {bridges.slice(0, rows).map((b) => (
                  <BridgeRow key={b.voiceActor.id} bridge={b} locale={locale} />
                ))}
              </ul>
            ) : (
              <>
                <div className="mt-2.5 flex flex-col gap-1.5" aria-hidden="true">
                  {Array.from({ length: Math.min(rows, 2) }, (_, i) => (
                    <div key={i} className="flex items-center gap-2.5 rounded-xl border border-white/[0.06] px-2.5 py-2">
                      <div className="sc-skeleton size-8 shrink-0 rounded-full" />
                      <div className="flex flex-1 flex-col gap-1.5">
                        <div className="sc-skeleton h-2.5 w-2/5 rounded" />
                        <div className="sc-skeleton h-2 w-3/5 rounded" />
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11.5px] text-zinc-500">{connecting ? t.restoreBridgesNone : t.restoreBridgesWaiting}</p>
              </>
            )}
          </div>
        </motion.section>
      </div>
    </MotionConfig>
  );
}

function Poster({ anime, title }: { anime: AnimeRecord; title: string }) {
  return (
    <motion.li
      initial={{ opacity: 0, scale: 0.82, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={POP}
      title={title}
      className="relative aspect-[2/3] overflow-hidden rounded-md border border-white/10"
    >
      <Avatar src={anime.coverImage} name={anime.title.romaji} color={anime.color} alt={title} />
      <span className="absolute inset-x-0 bottom-0 h-[3px]" style={{ background: anime.color }} aria-hidden="true" />
    </motion.li>
  );
}

const CHIPS = 3;

function BridgeRow({ bridge, locale }: { bridge: LiveBridge; locale: DisplayLocale }) {
  const { voiceActor: va, credits } = bridge;
  const name = pickName(va.name, locale);
  return (
    <motion.li
      layout
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={POP}
      className="flex items-center gap-2.5 rounded-xl border px-2.5 py-1.5"
      style={{ borderColor: 'rgba(124, 243, 255, 0.16)', background: 'rgba(124, 243, 255, 0.035)' }}
    >
      <div className="relative size-8 shrink-0 overflow-hidden rounded-full" style={{ boxShadow: `0 0 0 1px ${BRIDGE}80, 0 0 10px rgba(124, 243, 255, 0.25)` }}>
        <Avatar src={va.image} name={va.name.full} color={credits[0]!.anime.color} alt={name} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5">
          <span className="truncate text-[12.5px] font-semibold text-white">{name}</span>
          <span className="shrink-0 font-mono text-[10.5px]" style={{ color: BRIDGE }}>×{credits.length}</span>
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-1 overflow-hidden">
          {credits.slice(0, CHIPS).map((c) => (
            <span
              key={c.anime.id}
              title={pickTitle(c.anime.title, locale)}
              className="inline-flex min-w-0 items-center gap-1 rounded-full bg-white/[0.05] px-1.5 py-px text-[10.5px] text-zinc-300"
            >
              <span className="size-1.5 shrink-0 rounded-full" style={{ background: c.anime.color }} aria-hidden="true" />
              <span className="truncate">{pickName(c.character.name, locale)}</span>
            </span>
          ))}
          {credits.length > CHIPS && <span className="shrink-0 font-mono text-[10px] text-zinc-500">+{credits.length - CHIPS}</span>}
        </div>
      </div>
    </motion.li>
  );
}
