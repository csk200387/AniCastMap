import { isEdgeLit, selectSpotlightSource } from '../../store/useGraphStore';
import type { GraphStore } from '../../store/useGraphStore';
import type { CameraTransform, GraphData, SimulationEdge, StageNode } from '../../types/contract';
import type { GenesisStep } from '../../engine/bfsChoreographer';
import { DEFAULT_EDITORIAL_ACCENT, editorialAccent } from '../../services/accent';

const endpoint = (e: SimulationEdge['source']): StageNode => e as StageNode;
interface Ring { node: StageNode; start: number; duration: number; radius: number; color: string }
interface Comet { edge: SimulationEdge; start: number; duration: number; color: string }
interface Bucket {
  animeId: number;
  color: string;
  bridge: boolean;
  lit: 0 | 1 | 2;
  alpha: number;
  width: number;
  edges: SimulationEdge[];
}

/** Deterministic subtle curve offset so every edge (bridge and solo) flows organically without rigid spokes. */
function curveControl(ax: number, ay: number, tx: number, ty: number, edge: SimulationEdge): [number, number] {
  const dx = tx - ax;
  const dy = ty - ay;
  const target = endpoint(edge.target);
  const hash = (edge.animeId + target.id.charCodeAt(target.id.length - 1)) % 2;
  const sign = (hash * 2 - 1) * (edge.isActiveBridge ? 0.16 : 0.065);
  return [(ax + tx) * 0.5 - dy * sign, (ay + ty) * 0.5 + dx * sign];
}

export function createEdgeCanvas(canvas: HTMLCanvasElement, graph: GraphData | null) {
  const ctx = canvas.getContext('2d')!;
  let width = 1, height = 1, dpr = 1;
  let recommendationEdges: readonly SimulationEdge[] = [];
  const dash = [5, 5], solid: number[] = [];
  const rings: Ring[] = [], comets: Comet[] = [], drawIns = new Map<string, { start: number; duration: number }>();
  const ringPool: Ring[] = graph?.nodes[0] ? Array.from({ length: 64 }, () => ({ node: graph.nodes[0]!, start: 0, duration: 1, radius: 0, color: '' })) : [];
  const cometPool: Comet[] = graph?.edges[0] ? Array.from({ length: 192 }, () => ({ edge: graph.edges[0]!, start: 0, duration: 1, color: '' })) : [];
  const nodes = new Map(graph?.nodes.map(n => [n.id, n]));
  const edges = new Map(graph?.edges.map(e => [e.id, e]));

  // Buckets and their buffers are reused on every frame.
  // Resting state uses restrained achromatic silver-graphite lines so posters/portraits stay primary;
  // focused/selected edges illuminate in the muted poster dominant color.
  const buckets: Bucket[] = [];
  for (const anime of graph?.animeById.values() ?? []) {
    const mutedColor = editorialAccent(anime.color);
    for (const bridge of [false, true]) {
      for (const lit of [0, 1, 2] as const) {
        buckets.push({
          animeId: anime.id,
          color: lit === 2 ? mutedColor : bridge ? '#d4d4d8' : '#a1a1aa',
          bridge,
          lit,
          alpha: lit === 2 ? (bridge ? 0.8 : 0.44) : lit === 1 ? (bridge ? 0.22 : 0.085) : (bridge ? 0.032 : 0.018),
          width: lit === 2 ? (bridge ? 1.65 : 1.1) : lit === 1 ? (bridge ? 1.05 : 0.8) : (bridge ? 0.85 : 0.7),
          edges: [],
        });
      }
    }
  }
  const bucketByKey = new Map<string, Bucket>();
  let bi = 0;
  for (const anime of graph?.animeById.values() ?? []) for (const bridge of [false, true]) for (const lit of [0, 1, 2]) bucketByKey.set(`${anime.id}:${bridge}:${lit}`, buckets[bi++]!);
  // Precomputed edge bucket references avoid string keys in the hot path.
  const edgeBuckets = new Map<SimulationEdge, Bucket[]>();
  for (const edge of graph?.edges ?? []) edgeBuckets.set(edge, [0, 1, 2].map(lit => bucketByKey.get(`${edge.animeId}:${edge.isActiveBridge}:${lit}`)!));
  let spotlightParticles = false;
  let bucketVisible: readonly SimulationEdge[] | null = null, bucketSpotlight: string | null = null;

  function resize(w: number, h: number) {
    width = w; height = h; dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.ceil(w * dpr); canvas.height = Math.ceil(h * dpr);
  }
  function progress(e: SimulationEdge, now: number) {
    const entry = drawIns.get(e.id);
    if (!entry) return 1;
    const p = Math.min(1, (now - entry.start) / entry.duration);
    if (p === 1) drawIns.delete(e.id);
    return p;
  }

  return {
    resize,
    get spotlightActive() { return spotlightParticles; },
    get active() { return recommendationEdges.length > 0 || rings.length > 0 || comets.length > 0 || drawIns.size > 0; },
    syncRecommendations(edges: readonly SimulationEdge[]) { recommendationEdges = edges; },
    reset() {
      spotlightParticles = false;
      bucketVisible = null;
      recommendationEdges = [];
      ringPool.push(...rings);
      cometPool.push(...comets);
      rings.length = comets.length = 0;
      drawIns.clear();
    },
    effects(step: GenesisStep, now: number, duration: number) {
      const color = editorialAccent(graph!.animeById.get(step.animeId)?.color);
      for (const id of step.edgeIds) drawIns.set(id, { start: now, duration });
      const addRing = (node: StageNode, radius: number) => {
        const ring = ringPool.pop() ?? rings.shift()!;
        ring.node = node; ring.start = now; ring.duration = duration * 2; ring.radius = radius; ring.color = color; rings.push(ring);
      };
      addRing(nodes.get(`anime:${step.animeId}`)!, step.kind === 'ANCHOR' ? 240 : 160);
      for (const id of step.bridgeNodeIds) {
        addRing(nodes.get(id)!, 96);
        for (const edgeId of step.edgeIds) {
          const edge = edges.get(edgeId)!;
          if ((typeof edge.target === 'string' ? edge.target : edge.target.id) === id && typeof edge.source !== 'string' && typeof edge.target !== 'string' && Number.isFinite(edge.source.x) && Number.isFinite(edge.target.x)) {
            const comet = cometPool.pop() ?? comets.shift()!;
            comet.edge = edge; comet.start = now; comet.duration = duration * 1.6; comet.color = color; comets.push(comet);
          }
        }
      }
    },
    draw(now: number, camera: CameraTransform, visible: readonly SimulationEdge[], state: GraphStore) {
      const { x, y, k } = camera;
      // Pure achromatic obsidian canvas ground.
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#0b0b0c';
      ctx.fillRect(0, 0, width, height);
      ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);

      const spotlight = selectSpotlightSource(state);
      // When spotlighting an anime hub, unify highlighted edges under that poster's muted dominant color.
      const spotlightAnimeAccent =
        spotlight && spotlight.startsWith('anime:')
          ? editorialAccent(graph?.animeById.get(Number(spotlight.slice(6)))?.color)
          : null;

      if (bucketVisible !== visible || bucketSpotlight !== spotlight) {
        bucketVisible = visible;
        bucketSpotlight = spotlight;
        spotlightParticles = false;
        for (const bucket of buckets) bucket.edges.length = 0;
        for (const edge of visible) {
          if (edge.isRecommendation) continue;
          const source = endpoint(edge.source), target = endpoint(edge.target);
          const lit = spotlight ? (isEdgeLit(state, source.id, target.id) ? 2 : 0) : 1;
          if (lit === 2) spotlightParticles = true;
          edgeBuckets.get(edge)![lit]!.edges.push(edge);
        }
      }

      for (const bucket of buckets) {
        if (!bucket.edges.length) continue;
        const strokeColor = bucket.lit === 2 && spotlightAnimeAccent ? spotlightAnimeAccent : bucket.color;
        ctx.strokeStyle = strokeColor;
        ctx.globalAlpha = bucket.alpha;
        ctx.lineWidth = bucket.width / k;
        ctx.beginPath();
        for (const edge of bucket.edges) {
          const a = endpoint(edge.source), b = endpoint(edge.target), p = progress(edge, now);
          const tx = a.x! + (b.x! - a.x!) * p, ty = a.y! + (b.y! - a.y!) * p;
          const [mx, my] = curveControl(a.x!, a.y!, tx, ty, edge);
          ctx.moveTo(a.x!, a.y!);
          ctx.quadraticCurveTo(mx, my, tx, ty);
        }
        ctx.stroke();

        // Subtle single flowing mote along highlighted bridge lines when a node is spotlighted.
        if (spotlight && bucket.lit === 2 && bucket.bridge) {
          ctx.fillStyle = strokeColor;
          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          for (const edge of bucket.edges) {
            const a = endpoint(edge.source), b = endpoint(edge.target), limit = progress(edge, now);
            const tx = a.x! + (b.x! - a.x!) * limit, ty = a.y! + (b.y! - a.y!) * limit;
            const [mx, my] = curveControl(a.x!, a.y!, tx, ty, edge);
            const p = (now / 2200) % 1;
            if (p > limit) continue;
            const u = p / Math.max(0.001, limit);
            const px = (1 - u) * (1 - u) * a.x! + 2 * (1 - u) * u * mx + u * u * tx;
            const py = (1 - u) * (1 - u) * a.y! + 2 * (1 - u) * u * my + u * u * ty;
            ctx.moveTo(px + 1.6 / k, py);
            ctx.arc(px, py, 1.6 / k, 0, Math.PI * 2);
          }
          ctx.fill();
        }
      }

      // Recommendation satellite dashed curves (muted poster pigment, no neon bloom).
      dash[0] = dash[1] = 5 / k;
      ctx.setLineDash(dash);
      ctx.lineDashOffset = -now / 70;
      for (const edge of recommendationEdges) {
        const a = endpoint(edge.source), b = endpoint(edge.target);
        const lit = !spotlight || isEdgeLit(state, a.id, b.id);
        const color = editorialAccent(edge.color ?? DEFAULT_EDITORIAL_ACCENT);
        const [mx, my] = curveControl(a.x!, a.y!, b.x!, b.y!, edge);
        ctx.strokeStyle = color;
        ctx.globalAlpha = lit ? 0.65 : 0.08;
        ctx.lineWidth = 1.25 / k;
        ctx.beginPath();
        ctx.moveTo(a.x!, a.y!);
        ctx.quadraticCurveTo(mx, my, b.x!, b.y!);
        ctx.stroke();
      }
      ctx.setLineDash(solid);
      ctx.lineDashOffset = 0;

      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i]!, p = (now - r.start) / r.duration;
        if (p >= 1) { ringPool.push(r); rings.copyWithin(i, i + 1); rings.pop(); continue; }
        ctx.globalAlpha = (1 - p) * 0.42;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 1.15 / k;
        ctx.beginPath();
        ctx.arc(r.node.x!, r.node.y!, 20 + r.radius * p, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let i = comets.length - 1; i >= 0; i--) {
        const c = comets[i]!, p = (now - c.start) / c.duration;
        if (p >= 1) { cometPool.push(c); comets.copyWithin(i, i + 1); comets.pop(); continue; }
        const a = endpoint(c.edge.source), b = endpoint(c.edge.target);
        ctx.globalAlpha = Math.sin(p * Math.PI) * 0.7;
        ctx.strokeStyle = c.color;
        ctx.lineWidth = 2.6 / k;
        ctx.beginPath();
        const tail = Math.max(0, p - 0.12);
        ctx.moveTo(a.x! + (b.x! - a.x!) * tail, a.y! + (b.y! - a.y!) * tail);
        ctx.lineTo(a.x! + (b.x! - a.x!) * p, a.y! + (b.y! - a.y!) * p);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    },
  };
}
