import { useLayoutEffect, useRef } from 'react';
import { getNodeFootprint, pickName, pickTitle } from '../../types/contract';
import type { CameraTransform, GraphEngineHandle, GraphStageProps, SimulationEdge, StageNode, ViewMode } from '../../types/contract';
import { selectSpotlight, selectSpotlightSource, useGraphStore, type GraphStore } from '../../store/useGraphStore';
import { createForceEngine, deckKeepOut } from '../../engine/forceSimulation';
import { bindCamera, createCamera } from '../../engine/camera';
import { createRecommendationOverlay } from '../../engine/recommendationOverlay';
import { createGenesis } from '../../engine/genesisSequencer';
import { cancelHotPrefetch } from '../../lib/prefetch';
import { createEdgeCanvas } from './EdgeCanvas';
import { NodeLayer, positionNode } from './NodeLayer';
import type { NodeInteraction } from './NodeLayer';

const NO_EDGES: readonly SimulationEdge[] = [];
let lastCamera: CameraTransform | null = null;

interface Rect2D { x1: number; y1: number; x2: number; y2: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function rectsOverlap(a: Rect2D, b: Rect2D): boolean {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

/** Pure math text width estimate in unscaled CSS px (avoids DOM layout reads inside rAF). */
function estimateLabelWidth(text: string, fontSize: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // Hangul / CJK full-width glyphs read roughly 0.95em; Latin/digits ~0.58em.
    w += code > 0x2e7f ? fontSize * 0.96 : fontSize * 0.58;
  }
  return Math.min(164, Math.max(36, w + 6));
}

/**
 * Screen-space priority + collision resolver for floating VA labels.
 * Prevents labels from overlapping each other or covering neighboring faces while prioritizing:
 *   1. Hovered / focused node (always shown)
 *   2. Anime hub titles (always respected as obstacles)
 *   3. Higher-degree bridge voice actors (×5 → ×4 → ×3 → ×2)
 * Writes `data-label-vis` ("bottom" | "top" | "hide") directly on wrappers — zero React re-renders.
 */
function resolveLabelCollisions(
  nodes: readonly StageNode[],
  elements: Map<string, HTMLDivElement>,
  camera: CameraTransform,
  state: GraphStore,
): void {
  const { viewMode, locale, showNameLabels } = state;
  if (viewMode === 'MODE_DETAIL') {
    for (const el of elements.values()) {
      if (el.dataset.labelVis) delete el.dataset.labelVis;
    }
    return;
  }

  const spotlight = selectSpotlightSource(state);
  const k = Math.max(0.05, camera.k);
  const faceBoxes = new Map<string, Rect2D>();
  const obstacles: Rect2D[] = [];
  const labelBoxes: Rect2D[] = [];

  // 1. Compute screen-space face boxes for all non-dimmed nodes + anime label obstacles.
  for (const node of nodes) {
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) continue;
    const spot = selectSpotlight(node.id)(state);
    if (spot === 'dimmed') continue;

    const fp = getNodeFootprint(node, viewMode);
    let nodeScale = 1;
    if (node.kind === 'ANIME') nodeScale = clamp(0.46 / k, 1, 2.6);
    else if (node.kind === 'VOICE_ACTOR' && node.degree >= 2) nodeScale = clamp(0.36 / k, 1, 2.2);
    else if (node.kind === 'VOICE_ACTOR' && spot === 'idle') nodeScale = 0.62;

    const cx = camera.x + node.x! * k;
    const cy = camera.y + node.y! * k;
    const halfW = (fp.width * k * nodeScale) * 0.5;
    const halfH = (fp.height * k * nodeScale) * 0.5;
    const face: Rect2D = { x1: cx - halfW - 2, y1: cy - halfH - 2, x2: cx + halfW + 2, y2: cy + halfH + 2 };
    faceBoxes.set(node.id, face);
    obstacles.push(face);

    // Reserve anime title label space so no VA label sits over a show title.
    if (node.kind === 'ANIME') {
      const labelScale = clamp(0.84 / k, 0.62, 1.65);
      const totalScale = k * nodeScale * labelScale;
      const w = estimateLabelWidth(pickTitle(node.anime.title, locale), 13) * totalScale + 8;
      const h = 17 * totalScale + 4;
      const top = cy + halfH + 9 * k * nodeScale;
      labelBoxes.push({ x1: cx - w * 0.5, y1: top, x2: cx + w * 0.5, y2: top + h });
    }
  }

  // 2. Focused node always keeps its label and reserves its label area first.
  if (spotlight) {
    const focused = nodes.find((n) => n.id === spotlight);
    const el = elements.get(spotlight);
    if (el && el.dataset.labelVis !== 'bottom') el.dataset.labelVis = 'bottom';
    if (focused && focused.kind === 'VOICE_ACTOR' && Number.isFinite(focused.x) && Number.isFinite(focused.y)) {
      const face = faceBoxes.get(focused.id);
      if (face) {
        const nodeScale = focused.degree >= 2 ? clamp(0.36 / k, 1, 2.2) : 1;
        const labelScale = clamp(0.84 / k, 0.62, 1.75);
        const totalScale = k * nodeScale * labelScale;
        const w = estimateLabelWidth(pickName(focused.voiceActor.name, locale), 12) * totalScale + 10;
        const h = 16 * totalScale + 6;
        const top = face.y2 + 7 * k * nodeScale;
        labelBoxes.push({ x1: (face.x1 + face.x2) * 0.5 - w * 0.5, y1: top, x2: (face.x1 + face.x2) * 0.5 + w * 0.5, y2: top + h });
      }
    }
  }

  // 3. Collect candidate voice actor labels and sort by connection priority (strongest bridge first).
  const activeAnimeId = spotlight?.startsWith('anime:') ? Number(spotlight.slice(6)) : null;
  const candidates: Array<{ node: StageNode; priority: number; text: string; nodeScale: number }> = [];

  for (const node of nodes) {
    if (node.kind !== 'VOICE_ACTOR' || node.id === spotlight) continue;
    const el = elements.get(node.id);
    if (!el) continue;

    const spot = selectSpotlight(node.id)(state);
    const wantsLabel =
      spot === 'linked'
        ? viewMode === 'MODE_VA' || node.degree >= 2
        : spot === 'idle' && showNameLabels && node.degree >= 2;

    if (!wantsLabel || !faceBoxes.has(node.id)) {
      if (el.dataset.labelVis) delete el.dataset.labelVis;
      continue;
    }

    const name = pickName(node.voiceActor.name, locale);
    const text = viewMode === 'MODE_CHARACTER' ? `${name} ×${node.degree}` : name;
    const isMainInActive = activeAnimeId !== null && node.roles.some((r) => r.animeId === activeAnimeId && r.role === 'MAIN');
    const priority = (spot === 'linked' ? 1000 : 0) + node.degree * 50 + (isMainInActive ? 20 : 0);
    const nodeScale = node.degree >= 2 ? clamp(0.36 / k, 1, 2.2) : 1;
    candidates.push({ node, priority, text, nodeScale });
  }

  candidates.sort((a, b) => b.priority - a.priority || a.node.id.localeCompare(b.node.id));

  // 4. Greedy collision-free placement: try bottom, then top, otherwise cleanly hide until hovered.
  const labelScale = clamp(0.84 / k, 0.62, 1.75);
  const collides = (rect: Rect2D, selfFace: Rect2D): boolean => {
    for (const existing of labelBoxes) if (rectsOverlap(rect, existing)) return true;
    for (const face of obstacles) if (face !== selfFace && rectsOverlap(rect, face)) return true;
    return false;
  };

  for (const c of candidates) {
    const el = elements.get(c.node.id);
    const face = faceBoxes.get(c.node.id);
    if (!el || !face) continue;

    const totalScale = k * c.nodeScale * labelScale;
    const w = estimateLabelWidth(c.text, 12) * totalScale + 10;
    const h = 16 * totalScale + 6;
    const cx = (face.x1 + face.x2) * 0.5;
    const gap = 7 * k * c.nodeScale;

    const bottomRect: Rect2D = { x1: cx - w * 0.5, y1: face.y2 + gap, x2: cx + w * 0.5, y2: face.y2 + gap + h };
    if (!collides(bottomRect, face)) {
      labelBoxes.push(bottomRect);
      if (el.dataset.labelVis !== 'bottom') el.dataset.labelVis = 'bottom';
      continue;
    }

    const topRect: Rect2D = { x1: cx - w * 0.5, y1: face.y1 - gap - h, x2: cx + w * 0.5, y2: face.y1 - gap };
    if (!collides(topRect, face)) {
      labelBoxes.push(topRect);
      if (el.dataset.labelVis !== 'top') el.dataset.labelVis = 'top';
      continue;
    }

    if (el.dataset.labelVis !== 'hide') el.dataset.labelVis = 'hide';
  }
}

export function needsHiResImages(k: number, dpr: number, mode: ViewMode) {
  return k * dpr * (mode === 'MODE_VA' ? 120 : 64) > 100;
}

export function GraphStage({ renderNode }: GraphStageProps) {
  const graph = useGraphStore(s => s.graph);
  const stageRef = useRef<HTMLDivElement>(null), canvasRef = useRef<HTMLCanvasElement>(null), layerRef = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLDivElement>());
  const interaction = useRef<NodeInteraction | null>(null);
  useLayoutEffect(() => {
    const stage = stageRef.current!, canvas = canvasRef.current!, layer = layerRef.current!;
    // Selected multi-role VA in MODE_CHARACTER: its upward card deck is a no-go box for every other node.
    const keepOut = () => {
      const s = useGraphStore.getState();
      const anchor = s.viewMode === 'MODE_CHARACTER' && s.selectedNodeId ? byId.get(s.selectedNodeId) : undefined;
      return anchor?.kind === 'VOICE_ACTOR' && anchor.roles.length >= 2 ? deckKeepOut(anchor, camera.value.k) : null;
    };
    const initial = useGraphStore.getState(), camera = createCamera(), engine = createForceEngine(initial.viewMode, keepOut, graph?.options.bridgesOnly);
    engine.setPhysicsPaused(initial.physicsPaused);
    const renderer = createEdgeCanvas(canvas, graph);
    const byId = new Map<string, StageNode>(graph?.nodes.map(n => [n.id, n]));
    const rect = { left: 0, top: 0, width: 0, height: 0 };
    let dirty = true, disposed = false, raf = 0;
    const wake = () => { if (!disposed && !raf) raf = requestAnimationFrame(frame); };
    const drags = new Map<number, { id: string; startX: number; startY: number; moved: boolean; offsetX: number; offsetY: number }>();
    // Keep store notifications outside the animation callback; reports remain discrete.
    const report = (action: () => void) => queueMicrotask(() => { if (!disposed) action(); });
    const overlay = createRecommendationOverlay(engine, () => ({ nodes: genesis?.nodes ?? [], edges: genesis?.edges ?? [] }), node => {
      const element = elements.current.get(node.id); if (element) positionNode(element, node);
      byId.delete(node.id);
      for (const [pointer, drag] of drags) if (drag.id === node.id) drags.delete(pointer);
      if (!drags.size) engine.sim.alphaTarget(0);
    });
    const insets = () => {
      const state = useGraphStore.getState();
      if (state.stageInsets) return { ...state.stageInsets, bottom: state.stageInsets.bottom + 24 };
      // Slim single-row top bar + no bottom center log bar gives the graph generous framing.
      const top = 68 + (state.isSharedView ? 56 : 0);
      return { left: state.leftDrawerOpen ? 364 : 16, right: state.selectedNodeId !== null ? 396 : 16, top, bottom: 52 };
    };
    const fit = (animate = true) => camera.fly(camera.frame(engine.sim.nodes(), useGraphStore.getState().viewMode, insets()), animate);
    const genesis = graph ? createGenesis(graph, engine, initial.instantGenesis ? 'INSTANT' : initial.genesisSpeed, {
      reset(totalSteps) {
        renderer.reset(); overlay.sync(null); if (!graph?.carry || (!drags.size && !unbind.isGesturing())) camera.cancel(); dirty = true;
        const store = useGraphStore.getState(); store.resetReveal(); store.setGenesisState({ status: 'playing', step: 0, totalSteps });
      },
      carry(nodeIds, bridgeIds) { useGraphStore.getState().revealNodes(nodeIds, bridgeIds); },
      step(step, done) {
        dirty = true; overlay.refresh(); renderer.syncRecommendations(overlay.edges);
        for (const node of overlay.nodes) byId.set(node.id, node);
        report(() => {
          const store = useGraphStore.getState(); store.revealNodes(step.nodeIds, step.bridgeNodeIds);
          store.setGenesisState({ step: step.index + 1, ...(done ? { status: 'done' as const } : {}) });
        });
      },
      effects: renderer.effects,
      finish(instant) {
        if (genesis?.tracking || (instant && !graph?.carry)) fit(!instant);
        report(() => useGraphStore.getState().setGenesisState({ status: 'done' }));
        // A restored session builds instantly once; afterwards the sequencer follows the user's speed setting again (Replay).
        if (initial.instantGenesis) genesis?.setSpeed(initial.genesisSpeed);
      },
    }) : null;
    const stopTracking = () => { wake(); genesis?.stopTracking(); camera.cancel(); };
    const tap = (node: StageNode | undefined) => {
      const state = useGraphStore.getState();
      if (node?.kind === 'RECOMMENDATION') {
        cancelHotPrefetch();
        state.openAnimePreview(node.anime);
      } else state.selectNode(node && state.selectedNodeId !== node.id ? node.id : null);
    };
    const unbind = bindCamera(stage, camera, stopTracking, event => {
      const id = (event.target as Element).closest('[data-node-id]')?.getAttribute('data-node-id');
      tap(id ? byId.get(id) : undefined);
    }, rect);
    const world = (e: { clientX: number; clientY: number }) => { return camera.world(e.clientX - rect.left, e.clientY - rect.top); };
    interaction.current = {
      down(id, e) {
        if (e.button !== 0 || e.pointerType === 'touch') return;
        const node = byId.get(id); if (!node) return;
        e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId);
        const p = world(e);
        drags.set(e.pointerId, { id, startX: e.clientX, startY: e.clientY, moved: false, offsetX: (node.x ?? 0) - p.x, offsetY: (node.y ?? 0) - p.y });
        node.fx = node.x ?? 0; node.fy = node.y ?? 0; engine.sim.alphaTarget(node.kind === 'RECOMMENDATION' ? 0.25 : 0.3).alpha(node.kind === 'RECOMMENDATION' ? 0.25 : 0.3);
      },
      move(id, e) {
        const drag = drags.get(e.pointerId), node = byId.get(id); if (!drag || !node) return;
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) >= 4) drag.moved = true;
        if (!drag.moved) return;
        stopTracking(); const p = world(e);
        node.x = node.fx = p.x + drag.offsetX; node.y = node.fy = p.y + drag.offsetY;
      },
      up(id, e) {
        const drag = drags.get(e.pointerId), node = byId.get(id); if (!drag || !node) return;
        drags.delete(e.pointerId);
        if (node.isAnchor && genesis?.playing) node.fx = node.fy = 0;
        else node.fx = node.fy = null;
        if (!drags.size) engine.sim.alphaTarget(0);
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        if (!drag.moved && e.type === 'pointerup') {
          tap(node);
        }
      },
    };
    const handle: GraphEngineHandle = {
      replayGenesis() { wake(); useGraphStore.getState().retractRecommendations(); drags.clear(); engine.sim.alphaTarget(0); genesis?.restart(); },
      setViewMode(mode) { engine.setViewMode(mode); wake(); }, setPhysicsPaused(paused) { engine.setPhysicsPaused(paused); wake(); },
      setGenesisSpeed(speed) { wake(); genesis?.setSpeed(speed); },
      focusNode(id) { wake();
        const node = byId.get(id); if (!node || (node.kind !== 'RECOMMENDATION' && !useGraphStore.getState().revealedNodeIds.has(id))) return;
        stopTracking();
        const cluster = node.kind === 'ANIME' ? engine.sim.nodes().filter(n => n.id === id || graph!.neighbors.get(id)?.has(n.id)) : [node];
        camera.fly(camera.frame(cluster, useGraphStore.getState().viewMode, insets(), node.kind === 'RECOMMENDATION'));
      },
      fitView() { stopTracking(); fit(); },
      syncRecommendations(set) { wake();
        overlay.sync(set); renderer.syncRecommendations(overlay.edges);
        for (const node of overlay.nodes) byId.set(node.id, node);
        dirty = true;
      },
    };
    let lastDpr = 0;
    const resize = () => { wake();
      Object.assign(rect, (() => { const r = stage.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })());
      if (canvas.width !== Math.ceil(rect.width * window.devicePixelRatio) || canvas.height !== Math.ceil(rect.height * window.devicePixelRatio) || lastDpr !== window.devicePixelRatio) {
        lastDpr = window.devicePixelRatio;
        renderer.resize(rect.width, rect.height); camera.resize(rect.width, rect.height); dirty = true;
      }
    };
    resize();
    if (graph?.carry && lastCamera) Object.assign(camera.value, lastCamera);
    const observer = new ResizeObserver(resize); observer.observe(stage);
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', resize, true);
    useGraphStore.getState().registerEngine(handle);
    genesis?.restart();
    handle.syncRecommendations(initial.recommendations);

    let previousState = useGraphStore.getState();
    let cameraX = NaN, cameraY = NaN, cameraK = NaN;
    let promotedUntil = 0, promoted = false, camKWritten = NaN;
    let lastCollisionAt = 0;

    function frame(now: number) {
      raf = 0;
      if (disposed) return;
      genesis?.update(now);
      const state = useGraphStore.getState();
      // A newly opened deck clears its box: gentle reheat (overlays never exceed .25, this stays below).
      if (state.selectedNodeId !== previousState.selectedNodeId && keepOut()) engine.sim.alpha(Math.max(engine.sim.alpha(), 0.2));
      const ticked = engine.tick();
      const revealed = state.revealedNodeIds !== previousState.revealedNodeIds || state.recommendations !== previousState.recommendations;
      const positionsDirty = ticked || drags.size > 0 || revealed;
      const stackingDirty = revealed || state.hoveredNodeId !== previousState.hoveredNodeId || state.selectedNodeId !== previousState.selectedNodeId;
      const labelStateChanged =
        stackingDirty ||
        state.viewMode !== previousState.viewMode ||
        state.showNameLabels !== previousState.showNameLabels ||
        state.locale !== previousState.locale;

      if (positionsDirty || stackingDirty) for (const node of engine.sim.nodes()) {
        const element = elements.current.get(node.id); if (!element) continue;
        if (positionsDirty) positionNode(element, node);
        const z = node.id === state.hoveredNodeId ? '30' : node.kind === 'RECOMMENDATION' ? '25' : node.id === state.selectedNodeId ? '20' : node.kind === 'ANIME' ? '2' : '1';
        if (element.style.zIndex !== z) element.style.zIndex = z;
      }
      if (genesis?.playing && genesis.tracking) camera.track(camera.frame(engine.sim.nodes(), state.viewMode, insets()));
      camera.update(now);
      const c = camera.value;
      let zoomSettled = false;
      const cameraMoved = c.x !== cameraX || c.y !== cameraY || c.k !== cameraK;
      if (cameraMoved) layer.style.transform = `translate3d(${c.x}px, ${c.y}px, 0) scale(${c.k})`;
      // Zoom level for CSS that must stay legible when zoomed out (multi-role fan deck & labels). Written on zoom only.
      if (c.k !== cameraK) {
        promotedUntil = now + 220;
        if (!promoted) { layer.style.willChange = 'transform'; promoted = true; }
      } else if (now > promotedUntil) {
        if (promoted) { layer.style.willChange = ''; promoted = false; }
        if (camKWritten !== c.k) { layer.style.setProperty('--cam-k', String(c.k)); camKWritten = c.k; zoomSettled = true; }
      }
      if (zoomSettled || state.viewMode !== previousState.viewMode) {
        const hi = needsHiResImages(c.k, window.devicePixelRatio, state.viewMode);
        if (hi !== state.hiResImages) report(() => useGraphStore.setState({ hiResImages: hi }));
      }

      // Run screen-space label collision pass immediately on selection/mode/zoom-settle, or throttled during simulation motion.
      if (labelStateChanged || zoomSettled || dirty || ((positionsDirty || cameraMoved) && now - lastCollisionAt > 120)) {
        resolveLabelCollisions(engine.sim.nodes(), elements.current, c, state);
        lastCollisionAt = now;
      }

      if (positionsDirty || cameraMoved || camera.active || selectSpotlightSource(state) !== null || stackingDirty || renderer.active || dirty) {
        renderer.draw(now, c, genesis?.edges ?? NO_EDGES, state);
      }
      cameraX = c.x; cameraY = c.y; cameraK = c.k; previousState = state; dirty = false;
      if (ticked || genesis?.playing || camera.active || renderer.active || renderer.spotlightActive || promoted) wake();
    }
    const unsubscribe = useGraphStore.subscribe((state, previous) => {
      if (state.stageInsets !== previous.stageInsets && engine.sim.nodes().length && !drags.size && !unbind.isGesturing() && !(genesis?.playing && genesis.tracking)) handle.fitView();
      dirty = true; wake();
    });
    const wakeEvents = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel'] as const;
    for (const event of wakeEvents) stage.addEventListener(event, wake, { capture: true, passive: true });
    wake();
    return () => {
      lastCamera = { ...camera.value };
      disposed = true;
      for (const n of engine.sim.nodes()) n.fx = n.fy = null;
      overlay.dispose(); drags.clear();
      unsubscribe();
      for (const event of wakeEvents) stage.removeEventListener(event, wake, true);
      cancelAnimationFrame(raf); observer.disconnect(); window.removeEventListener('resize', resize); window.removeEventListener('scroll', resize, true); unbind(); engine.dispose(); renderer.reset();
      interaction.current = null;
      if (useGraphStore.getState().engine === handle) useGraphStore.getState().registerEngine(null);
    };
  }, [graph]);
  return <div ref={stageRef} className="absolute inset-0 overflow-hidden" style={{ position: 'absolute', inset: 0, overflow: 'hidden', touchAction: 'none', background: '#0b0b0c' }}>
    <canvas ref={canvasRef} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    <NodeLayer renderNode={renderNode} elements={elements.current} interaction={interaction} layerRef={layerRef} />
  </div>;
}
