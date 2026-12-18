import { useGraphStore } from '../../store/useGraphStore';
import { ModeSwitcher } from './ModeSwitcher';
import { PlaybackBar } from './PlaybackBar';
import { SHARED_BANNER_OFFSET } from './SharedBanner';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';

/**
 * Map HUD (z-20): one razor-slim top toolbar (view mode · filters popover · language) centered over the
 * visible canvas, plus minimal bottom-right canvas controls and global keyboard shortcuts.
 */
export function Hud() {
  useKeyboardShortcuts();
  const leftOpen = useGraphStore((s) => s.leftDrawerOpen);
  const rightOpen = useGraphStore((s) => s.selectedNodeId !== null && s.graph !== null);
  // The shared-map banner owns the top strip; everything else slides under it.
  const top = useGraphStore((s) => (s.isSharedView ? SHARED_BANNER_OFFSET : 0));

  return (
    <div className="pointer-events-none fixed inset-0 z-20">
      <div
        className="pointer-events-none fixed inset-x-0 top-0 flex justify-center px-3 transition-[padding] duration-300 ease-out"
        style={{
          paddingTop: 14 + top,
          paddingLeft: leftOpen ? 364 : 12,
          paddingRight: rightOpen ? 392 : 12,
        }}
      >
        <ModeSwitcher />
      </div>
      <PlaybackBar />
    </div>
  );
}
