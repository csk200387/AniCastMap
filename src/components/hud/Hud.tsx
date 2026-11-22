import { AnimatePresence, motion } from 'framer-motion';
import { useGraphStore } from '../../store/useGraphStore';
import { FilterToggles } from './FilterToggles';
import { ModeSwitcher } from './ModeSwitcher';
import { PlaybackBar } from './PlaybackBar';
import { RecommendToggle } from './RecommendToggle';
import { SHARED_BANNER_OFFSET } from './SharedBanner';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';

/**
 * Map HUD (z-20): one top toolbar (view mode · language · share, graph filters beneath), a recommendation
 * toggle under it while a voice actor is selected, the bottom replay bar, and global keyboard shortcuts.
 */
export function Hud() {
  useKeyboardShortcuts();
  const vaSelected = useGraphStore((s) => s.selectedNodeId?.startsWith('va:') ?? false);
  // The shared-map banner owns the top strip; everything else slides under it.
  const top = useGraphStore((s) => (s.isSharedView ? SHARED_BANNER_OFFSET : 0));

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col items-center justify-between p-3" style={{ paddingTop: 12 + top, paddingBottom: 20 }}>
      <div className="flex flex-col items-center gap-2">
        <div className="sc-surface pointer-events-auto flex flex-col items-stretch rounded-xl">
          <ModeSwitcher />
          <div className="border-t border-line">
            <FilterToggles />
          </div>
        </div>
        <AnimatePresence>
          {vaSelected && (
            <motion.div
              key="rec-toggle"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
            >
              <RecommendToggle variant="hud" />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <PlaybackBar />
    </div>
  );
}
