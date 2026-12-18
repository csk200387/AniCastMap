import { memo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Maximize2, Pause, Play, RotateCcw } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { GenesisSpeed } from '../../types/contract';
import { useGraphStore } from '../../store/useGraphStore';
import { useT } from '../../i18n/ui';
import { cx } from '../nodes/nodeTheme';

const SPEED_ORDER: readonly GenesisSpeed[] = [1, 2, 'INSTANT'];
const BAR_SPRING = { type: 'spring', stiffness: 360, damping: 32 } as const;
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40';

/**
 * Minimal bottom-right canvas utility cluster: Fit View, Replay/Re-layout, Physics pause/resume, and speed cycler.
 * Replaces the old wide status log bar; shifts smoothly left when the right inspector drawer is open.
 */
export const PlaybackBar = memo(function PlaybackBar() {
  const t = useT();
  const hasGraph = useGraphStore((s) => s.graph !== null);
  const inspectorOpen = useGraphStore((s) => s.selectedNodeId !== null && s.graph !== null);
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

  const speedLabel = genesisSpeed === 'INSTANT' ? t.speedInstant : `${genesisSpeed}×`;
  const cycleSpeed = () => {
    const idx = SPEED_ORDER.indexOf(genesisSpeed);
    setGenesisSpeed(SPEED_ORDER[(idx + 1) % SPEED_ORDER.length]!);
  };

  const iconBtn =
    'flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#a1a1aa] transition-colors hover:bg-white/[0.07] hover:text-[#f4f4f5]';

  return (
    <AnimatePresence>
      {hasGraph && (
        <motion.div
          key="canvas-corner-tools"
          initial={{ y: 12, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 12, opacity: 0 }}
          transition={BAR_SPRING}
          style={{ right: inspectorOpen ? 396 : 16 }}
          className="sc-surface pointer-events-auto fixed bottom-9 z-20 flex items-center gap-0.5 overflow-hidden rounded-full p-1 transition-[right] duration-300 ease-out"
          role="toolbar"
          aria-label={t.replay}
        >
          {/* Quiet hairline progress only during active genesis playback (still accessible for aria progress checks) */}
          <div
            className={cx('absolute inset-x-0 top-0 h-[1.5px] transition-opacity', isPlaying ? 'opacity-100' : 'opacity-0')}
            role="progressbar"
            aria-label={isPlaying ? t.statusPlaying : t.statusDone}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={step}
          >
            <div
              className="h-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>

          <button
            type="button"
            onClick={fitView}
            aria-label={`${t.fit} (F)`}
            title={`${t.fit} (F)`}
            className={cx(iconBtn, FOCUS_RING)}
          >
            <Maximize2 size={14} strokeWidth={1.9} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={replayGenesis}
            aria-label={`${t.replay} (R)`}
            title={`${t.replay} (R)`}
            className={cx(iconBtn, FOCUS_RING)}
          >
            <RotateCcw
              size={14}
              strokeWidth={1.9}
              className={cx(isPlaying && 'animate-spin text-[var(--accent)]')}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={togglePhysics}
            aria-pressed={physicsPaused}
            aria-label={`${physicsPaused ? t.paused : t.physics} (Space)`}
            title={`${physicsPaused ? t.paused : t.physics} (Space)`}
            className={cx(iconBtn, FOCUS_RING, physicsPaused && 'bg-white/[0.08] text-[var(--accent)]')}
          >
            {physicsPaused ? (
              <Play size={13} strokeWidth={2} className="fill-current" aria-hidden="true" />
            ) : (
              <Pause size={14} strokeWidth={1.9} aria-hidden="true" />
            )}
          </button>

          <span className="mx-0.5 h-3.5 w-px bg-white/[0.08]" aria-hidden="true" />

          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={`${t.speedGroup}: ${speedLabel}`}
            title={`${t.speedGroup}: ${speedLabel}`}
            className={cx(
              'flex h-8 cursor-pointer items-center justify-center rounded-full px-2.5 font-mono text-[10.5px] font-medium text-[#71717a] transition-colors hover:bg-white/[0.06] hover:text-[#f4f4f5]',
              FOCUS_RING,
            )}
          >
            {speedLabel}
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
