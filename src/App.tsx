import { GraphStage } from './components/canvas/GraphStage';
import { AnimePreviewModal } from './components/drawers/AnimePreviewModal';
import { InspectorDrawer } from './components/drawers/InspectorDrawer';
import { WatchedListDrawer } from './components/drawers/WatchedListDrawer';
import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react';
import { SharedBanner } from './components/hud/SharedBanner';
import { AdditionNotice } from './components/hud/AdditionNotice';
import { EmptyState } from './components/hud/EmptyState';
import { Disclaimer } from './components/hud/Disclaimer';
import { Hud } from './components/hud/Hud';
import { GraphNodeItem } from './components/nodes/GraphNodeItem';
import { DataSourceProvider } from './lib/dataSource';
import { rebuildGraph } from './lib/rebuildGraph';
import { bootSession } from './lib/session';
import { useRecommendationSync } from './lib/useRecommendationSync';
import { useGraphPrefetch } from './lib/prefetch';
import { anilistDataSource } from './services/anilistClient';
import { DEFAULT_EDITORIAL_ACCENT, editorialAccent } from './services/accent';
import type { PersistenceHandle } from './store/persistence';
import { useGraphStore } from './store/useGraphStore';
import { PhoneShell } from './components/mobile/PhoneShell';
import type { StageNode } from './types/contract';

const renderNode = (node: StageNode) => <GraphNodeItem node={node} />;
// On-demand chunks: loaded the first time they open, then kept mounted so their exit animations still play.
const SeiyuuPickerModal = lazy(() => import('./components/drawers/SeiyuuPickerModal').then((m) => ({ default: m.SeiyuuPickerModal })));
const ShareModal = lazy(() => import('./components/drawers/ShareModal').then((m) => ({ default: m.ShareModal })));
const TierListModal = lazy(() => import('./components/drawers/TierListModal').then((m) => ({ default: m.TierListModal })));
function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}

/** "Generate": rebuild from scratch (full BFS ripple). Incremental extension lives in lib/addAnime. */
const generate = () => rebuildGraph();

// Session boot — module scope (not an effect) so StrictMode double-mount can't run it twice, and the `??=` keeps
// Vite HMR re-evaluation from re-seeding/re-restoring. First visit → empty personal list; returning visitor →
// the exact saved list, anchor, filters, language, view mode and (if one was on screen) the graph, restored instantly.
const boot = globalThis as { __anicastSession?: PersistenceHandle };
boot.__anicastSession ??= bootSession(anilistDataSource);

/** Below 640 px the phone layout (map full screen, floating controls) replaces the desktop drawers and HUD (D11). */
function usePhoneLayout(): void {
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const apply = () => useGraphStore.setState({ isPhone: mq.matches, ...(mq.matches ? {} : { stageInsets: null }) });
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
}

/** Keeps <html lang> on the display locale: screen-reader pronunciation and Korean word-keeping line breaks. */
function useDocumentLang(): void {
  const locale = useGraphStore((s) => s.locale);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
}

/** Graph-only highlight: muted dominant colour of the selected work's poster (sage silver at rest). UI chrome stays neutral. */
function useEditorialAccent(): string {
  return useGraphStore((s) => {
    const { selectedNodeId, graph } = s;
    if (!selectedNodeId || !graph) return DEFAULT_EDITORIAL_ACCENT;
    if (selectedNodeId.startsWith('anime:')) {
      const id = Number(selectedNodeId.slice(6));
      return editorialAccent(graph.animeById.get(id)?.color);
    }
    const node = graph.nodes.find((n) => n.id === selectedNodeId);
    if (node?.kind === 'VOICE_ACTOR') {
      const primaryAnimeId = node.roles[0]?.animeId;
      return editorialAccent(primaryAnimeId !== undefined ? graph.animeById.get(primaryAnimeId)?.color : undefined);
    }
    return DEFAULT_EDITORIAL_ACCENT;
  });
}

export default function App() {
  usePhoneLayout();
  useDocumentLang();
  const phone = useGraphStore((s) => s.isPhone);
  const hasGraph = useGraphStore((s) => s.graph !== null);
  const accent = useEditorialAccent();
  const pickerUsed = useOpenedOnce(useGraphStore((s) => s.seiyuuPicker !== null));
  const shareUsed = useOpenedOnce(useGraphStore((s) => s.shareOpen));
  const tierUsed = useOpenedOnce(useGraphStore((s) => s.tierListOpen));
  useRecommendationSync(anilistDataSource);
  useGraphPrefetch(anilistDataSource);
  return (
    <DataSourceProvider value={anilistDataSource}>
      <main
        className="relative h-full w-full overflow-hidden bg-obsidian text-[#f4f4f5]"
        style={{ '--graph-accent': accent } as CSSProperties}
      >
        <GraphStage renderNode={renderNode} />
        {!hasGraph && <EmptyState />}
        {phone ? (
          <PhoneShell dataSource={anilistDataSource} onGenerate={generate} />
        ) : (
          <>
            <Hud />
            <WatchedListDrawer dataSource={anilistDataSource} onGenerate={generate} />
            <InspectorDrawer dataSource={anilistDataSource} />
          </>
        )}
        <AnimePreviewModal dataSource={anilistDataSource} />
        <Suspense fallback={null}>
          {pickerUsed && <SeiyuuPickerModal dataSource={anilistDataSource} />}
          {shareUsed && <ShareModal />}
          {tierUsed && <TierListModal />}
        </Suspense>
        <SharedBanner />
        <AdditionNotice />
        <Disclaimer />
      </main>
    </DataSourceProvider>
  );
}
