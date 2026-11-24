/**
 * Tier-list poster (PNG): one band per tier (S…F, 안봄), covers in the user's order. Width is fixed; height grows
 * with the number of titles. Unplaced titles are not drawn. Pure data in, pixels out (same CORS-safe image path
 * as the summary card, so the canvas stays exportable).
 */
import { withAlpha } from '../components/nodes/nodeTheme';
import { loadCorsSafeImage } from './summaryCard';
import { TIER_COLORS, TIER_IDS, type TierId } from './tierList';

const SANS = '"Pretendard Variable", Inter, system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

export const TIER_CARD = { width: 1200, scale: 2 } as const;
const PAD = 48;
const HEADER = 128;
const FOOTER = 76;
const LABEL_W = 118;
const TILE_W = 84;
const TILE_H = 120;
const GAP = 8;
const ROW_PAD = 10;

export interface TierCardTile { src: string; color: string; title: string }
export interface TierCardData {
  title: string;
  brand: string;
  date: string;
  stats: string;
  cta: string;
  labels: Record<TierId, string>;
  rows: Record<TierId, TierCardTile[]>;
}

type Ctx = CanvasRenderingContext2D;

const perRow = (): number => Math.max(1, Math.floor((TIER_CARD.width - PAD * 2 - LABEL_W - ROW_PAD * 2 + GAP) / (TILE_W + GAP)));
const rowHeight = (n: number): number => Math.max(1, Math.ceil(n / perRow())) * (TILE_H + GAP) - GAP + ROW_PAD * 2;

/** Logical (1×) poster height for these rows. */
export function tierCardHeight(d: TierCardData): number {
  return HEADER + TIER_IDS.reduce((sum, t) => sum + rowHeight(d.rows[t].length), 0) + FOOTER;
}

function text(ctx: Ctx, value: string, x: number, y: number, size: number, weight: number, color: string, font = SANS, align: CanvasTextAlign = 'left') {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(value, x, y);
}

function ellipsize(ctx: Ctx, value: string, max: number): string {
  if (ctx.measureText(value).width <= max) return value;
  let lo = 0, hi = value.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(value.slice(0, mid) + '…').width <= max) lo = mid;
    else hi = mid - 1;
  }
  return value.slice(0, lo) + '…';
}

/** Character-level wrap (CJK titles have no spaces), last line ellipsized. */
function wrapLines(ctx: Ctx, value: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let rest = value.trim();
  while (rest && out.length < lines) {
    if (out.length === lines - 1 || ctx.measureText(rest).width <= max) {
      out.push(ellipsize(ctx, rest, max));
      break;
    }
    let cut = rest.length;
    while (cut > 1 && ctx.measureText(rest.slice(0, cut)).width > max) cut--;
    const space = rest.lastIndexOf(' ', cut);
    if (space > cut * 0.5) cut = space;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  return out;
}

function tile(ctx: Ctx, img: ImageBitmap | null, t: TierCardTile, x: number, y: number) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, TILE_W, TILE_H, 6);
  ctx.clip();
  if (img) {
    const s = Math.max(TILE_W / img.width, TILE_H / img.height);
    const iw = img.width * s, ih = img.height * s;
    ctx.drawImage(img, x + (TILE_W - iw) / 2, y + (TILE_H - ih) / 2, iw, ih);
  } else {
    // No cover: the title itself on the series colour, so the tile is still identifiable.
    const g = ctx.createLinearGradient(x, y, x + TILE_W, y + TILE_H);
    g.addColorStop(0, withAlpha(t.color, 0.85));
    g.addColorStop(1, '#12141c');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, TILE_W, TILE_H);
    ctx.font = `600 12px ${SANS}`;
    const lines = wrapLines(ctx, t.title, TILE_W - 12, 5);
    lines.forEach((line, i) => text(ctx, line, x + 6, y + 20 + i * 16, 12, 600, 'rgba(255,255,255,0.95)'));
  }
  ctx.restore();
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y + 0.5, TILE_W - 1, TILE_H - 1, 6);
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

export async function drawTierCard(canvas: HTMLCanvasElement, d: TierCardData): Promise<void> {
  const tiles = TIER_IDS.flatMap((t) => d.rows[t]);
  const glyphs = [d.title, d.brand, d.date, d.stats, d.cta, ...TIER_IDS.map((t) => d.labels[t]), ...tiles.map((x) => x.title)].join('');
  await Promise.all([400, 600, 800].map((w) => document.fonts.load(`${w} 24px ${SANS}`, glyphs))).catch(() => undefined);
  const loaded = new Map(await Promise.all(tiles.map(async (x) => [x.src, await loadCorsSafeImage(x.src)] as const)));

  const W = TIER_CARD.width;
  const H = tierCardHeight(d);
  canvas.width = W * TIER_CARD.scale;
  canvas.height = H * TIER_CARD.scale;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(TIER_CARD.scale, 0, 0, TIER_CARD.scale, 0, 0);

  ctx.fillStyle = '#090A0F';
  ctx.fillRect(0, 0, W, H);

  // Header.
  text(ctx, d.title, PAD, 70, 34, 800, '#ffffff');
  text(ctx, d.date, W - PAD, 70, 15, 500, 'rgba(255,255,255,0.5)', MONO, 'right');
  text(ctx, d.stats, PAD, 104, 16, 500, 'rgba(255,255,255,0.62)');

  // Bands.
  const inner = W - PAD * 2;
  const cols = perRow();
  let y = HEADER;
  for (const tier of TIER_IDS) {
    const row = d.rows[tier];
    const h = rowHeight(row.length);
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.fillRect(PAD, y, inner, h);
    ctx.fillStyle = TIER_COLORS[tier];
    ctx.fillRect(PAD, y, LABEL_W, h);
    const label = d.labels[tier];
    const size = label.length <= 1 ? 44 : label.length <= 2 ? 30 : 22;
    ctx.font = `800 ${size}px ${SANS}`;
    text(ctx, ellipsize(ctx, label, LABEL_W - 16), PAD + LABEL_W / 2, y + h / 2 + size * 0.36, size, 800, '#14161d', SANS, 'center');
    row.forEach((x, i) => {
      const cx = PAD + LABEL_W + ROW_PAD + (i % cols) * (TILE_W + GAP);
      const cy = y + ROW_PAD + Math.floor(i / cols) * (TILE_H + GAP);
      tile(ctx, loaded.get(x.src) ?? null, x, cx, cy);
    });
    // Separator between bands.
    ctx.fillStyle = '#090A0F';
    ctx.fillRect(PAD, y + h - 1, inner, 2);
    y += h;
  }

  // Footer.
  text(ctx, d.brand, PAD, H - 30, 15, 600, 'rgba(255,255,255,0.75)');
  text(ctx, d.cta, W - PAD, H - 30, 14, 500, 'rgba(255,255,255,0.5)', SANS, 'right');
}

export const tierCardBlob = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'));
