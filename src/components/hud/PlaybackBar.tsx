import { memo, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Maximize2, Pause, Play, RotateCcw } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { GenesisSpeed } from '../../types/contract';
import { useGraphStore } from '../../store/useGraphStore';
import { useT } from '../../i18n/ui';
import { cx } from '../nodes/nodeTheme';

const SPEEDS: ReadonlyArray<{ value: GenesisSpeed; label: string | null }> = [
  { value: 1, label: '1×' },
  { value: 2, label: '2×' },
  { value: 'INSTANT', label: null }, // localized
];

const BAR_SPRING = { type: 'spring', stiffness: 360, damping: 30 } as const;
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60';
const Divider = () => <span className="mx-0.5 h-5 w-px shrink-0 bg-white/10" aria-hidden="true" />;

/** Labelled tool button with its keyboard hint. */
function Tool({ onClick, label, hotkey, icon, pressed }: { onClick: () => void; label: string; hotkey: string; icon: ReactNode; pressed?: boolean }) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      onClick={onClick}
      aria-pressed={pressed}
      aria-label={`${label} (${hotkey})`}
      className={cx(
        'flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors',
        FOCUS_RING,
        pressed ? 'bg-white/[0.12] text-white' : 'text-zinc-200 hover:bg-white/[0.08] hover:text-white',
      )}
    >
      {icon}
      <span>{label}</span>
      <kbd className="sc-kbd" aria-hidden="true">{hotkey}</kbd>
    </motion.button>
  );
}

/** Bottom replay bar: one row; the replay progress is the hairline along its top edge. */
export const PlaybackBar = memo(function PlaybackBar() {
  const t = useT();
  const hasGraph = useGraphStore((s) => s.graph !== null);
  const genesis = useGraphStore(useShallow((s) => s.genesis));
  const genesisSpeed = useGraphStore((s) => s.genesisSpeed);
  const physicsPaused = useGraphStore((s) => s.physicsPaused);
  const setGenesisSpeed = useGraphStore((s) => s.setGenesisSpeed);
  const togglePhysics = useGraphStore((s) => s.togglePhysics);
  const replayGenesis = useGraphStore((s) => s.replayGenesis);
  const fitView = useGraphStore((s) => s.fitView);

  const isPlaying = genesis.status === 'playing';
  const total = Math.max(genesis.totalSteps, 0);
  const step = Math.min(Math.max(genesis.step, 0), total || genesis.step);
  const progress =
    genesis.status === 'done'
      ? 100
      : total > 0
        ? Math.min(100, Math.max(0, (step / total) * 100))
        : 0;
  const status = isPlaying ? t.statusPlaying : t.statusDone;

  return (
    <AnimatePresence>
      {hasGraph && (
        <motion.div
          key="playback-bar"
          initial={{ y: 16, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 16, opacity: 0 }}
          transition={BAR_SPRING}
          className="sc-surface pointer-events-auto relative flex max-w-[calc(100vw-24px)] flex-wrap items-center justify-center gap-1 overflow-hidden rounded-xl px-1.5 pt-2 pb-1.5"
          role="region"
          aria-label={t.replay}
        >
          <div
            className="absolute inset-x-0 top-0 h-[2px] bg-white/[0.06]"
            role="progressbar"
            aria-label={status}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={step}
          >
            <motion.div
              className={cx('h-full transition-colors', isPlaying ? 'bg-zinc-200' : 'bg-white/20')}
              initial={false}
              animate={{ width: `${progress}%` }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
            />
          </div>

          <span className="flex min-w-[5.5rem] items-baseline gap-1.5 px-2 text-[11.5px] whitespace-nowrap" aria-live="polite">
            <span className="font-medium text-zinc-200">{status}</span>
            <span className="font-mono text-[10.5px] tabular-nums text-zinc-500">
              {step}/{total}
            </span>
          </span>

          <Divider />

          <Tool onClick={replayGenesis} label={t.replay} hotkey="R" icon={<RotateCcw size={13} strokeWidth={2.2} aria-hidden="true" />} />

          <div className="flex items-center gap-0.5 rounded-lg bg-black/30 p-0.5" role="group" aria-label={t.speedGroup}>
            {SPEEDS.map((item) => {
              const active = genesisSpeed === item.value;
              return (
                <motion.button
                  key={String(item.value)}
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={() => setGenesisSpeed(item.value)}
                  aria-pressed={active}
                  aria-label={item.label ?? t.speedInstant}
                  className={cx(
                    'relative cursor-pointer rounded-md px-2 py-1 font-mono text-[10.5px] font-semibold transition-colors',
                    FOCUS_RING,
                    active ? 'text-[#090a0f]' : 'text-zinc-400 hover:text-white',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="sc-speed-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-md bg-zinc-100"
                    />
                  )}
                  <span className="relative z-10">{item.label ?? t.speedInstant}</span>
                </motion.button>
              );
            })}
          </div>

          <Divider />

          <Tool
            onClick={togglePhysics}
            pressed={physicsPaused}
            label={physicsPaused ? t.paused : t.physics}
            hotkey="Space"
            icon={physicsPaused ? <Play size={13} strokeWidth={2.2} className="fill-current" aria-hidden="true" /> : <Pause size={13} strokeWidth={2.2} aria-hidden="true" />}
          />
          <Tool onClick={fitView} label={t.fit} hotkey="F" icon={<Maximize2 size={13} strokeWidth={2.2} aria-hidden="true" />} />
        </motion.div>
      )}
    </AnimatePresence>
  );
});
