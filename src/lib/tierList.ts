/**
 * Tier list of the watched anime (S · A · B · C · D · F · 안봄).
 *
 * Kept in its own small store and its own storage key so the session/restore/backup pipeline is untouched:
 *  - `anicastmap:tier-list:v1`  `{ version, rows: { S: [id…], … } }` — row order is the user's order.
 *  - Anime not placed in any row form the "unplaced" tray (watched-list order).
 *  - Placements of anime that later leave the watched list are kept (re-adding the title restores its tier) but
 *    never rendered or exported.
 *  - A shared-link sandbox (`isSharedView`) works on an in-memory copy and never writes the visitor's own tiers.
 */
import { create } from 'zustand';
import { browserStorage, type StorageLike } from '../services/userState';
import { useGraphStore } from '../store/useGraphStore';
import type { AnimeSummary } from '../types/contract';

export const TIER_IDS = ['S', 'A', 'B', 'C', 'D', 'F', 'UNSEEN'] as const;
export type TierId = (typeof TIER_IDS)[number];
export type TierRows = Record<TierId, number[]>;

export const TIER_LIST_KEY = 'anicastmap:tier-list:v1';
const VERSION = 1;
const MAX_PER_ROW = 500;

/** Label-cell colours (classic tier-maker ramp, toned for a dark UI). Text on them is always dark. */
export const TIER_COLORS: Record<TierId, string> = {
  S: '#ff7f7f',
  A: '#ffbf7f',
  B: '#ffdf80',
  C: '#fdff7f',
  D: '#bfff7f',
  F: '#7fd9ff',
  UNSEEN: '#a3a8b8',
};

export const emptyRows = (): TierRows => ({ S: [], A: [], B: [], C: [], D: [], F: [], UNSEEN: [] });

const isId = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;

/** Parse a stored envelope; anything unusable degrades to empty rows. An id appears in at most one row. */
export function parseTierRows(raw: string | null): TierRows {
  const rows = emptyRows();
  if (!raw || raw.length > 200_000) return rows;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return rows;
  }
  if (typeof json !== 'object' || json === null) return rows;
  const env = json as { version?: unknown; rows?: unknown };
  if (env.version !== VERSION || typeof env.rows !== 'object' || env.rows === null) return rows;
  const src = env.rows as Record<string, unknown>;
  const seen = new Set<number>();
  for (const tier of TIER_IDS) {
    const list = src[tier];
    if (!Array.isArray(list)) continue;
    for (const id of list.slice(0, MAX_PER_ROW)) {
      if (isId(id) && !seen.has(id)) {
        seen.add(id);
        rows[tier].push(id);
      }
    }
  }
  return rows;
}

export const serializeTierRows = (rows: TierRows): string => JSON.stringify({ version: VERSION, rows });

/** The tier an anime sits in, or null when unplaced. */
export function tierOf(rows: TierRows, id: number): TierId | null {
  for (const tier of TIER_IDS) if (rows[tier].includes(id)) return tier;
  return null;
}

/**
 * Move `id` into `tier` (null = back to the unplaced tray). `beforeId` inserts in front of that anime inside the
 * target row; otherwise the anime goes to the end. Pure: returns new rows (unchanged rows keep their identity).
 */
export function moveInRows(rows: TierRows, id: number, tier: TierId | null, beforeId?: number | null): TierRows {
  if (beforeId === id) return rows;
  const next = { ...rows };
  for (const t of TIER_IDS) if (rows[t].includes(id)) next[t] = rows[t].filter((x) => x !== id);
  if (tier) {
    const row = [...next[tier]];
    const at = beforeId == null ? -1 : row.indexOf(beforeId);
    if (at < 0) row.push(id);
    else row.splice(at, 0, id);
    next[tier] = row.slice(0, MAX_PER_ROW);
  }
  return next;
}

/** Rows resolved against the watched list (unknown ids dropped) + the unplaced tray. */
export function resolveTierList<T extends AnimeSummary>(rows: TierRows, watched: readonly T[]): { rows: Record<TierId, T[]>; unplaced: T[] } {
  const byId = new Map(watched.map((a) => [a.id, a] as const));
  const placed = new Set<number>();
  const out = {} as Record<TierId, T[]>;
  for (const tier of TIER_IDS) {
    out[tier] = rows[tier].flatMap((id) => {
      const a = byId.get(id);
      if (!a) return [];
      placed.add(id);
      return [a];
    });
  }
  return { rows: out, unplaced: watched.filter((a) => !placed.has(a.id)) };
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

interface TierStore {
  rows: TierRows;
  move: (id: number, tier: TierId | null, beforeId?: number | null) => void;
  /** Every placement of the CURRENT watched list goes back to the tray (placements of removed titles are kept). */
  clear: (watchedIds: readonly number[]) => void;
}

function read(storage: StorageLike | null): TierRows {
  try {
    return parseTierRows(storage?.getItem(TIER_LIST_KEY) ?? null);
  } catch {
    return emptyRows();
  }
}

const storage = browserStorage();
const sandboxed = () => useGraphStore.getState().isSharedView;

export const useTierStore = create<TierStore>((set, get) => ({
  rows: sandboxed() ? emptyRows() : read(storage),
  move: (id, tier, beforeId) => set({ rows: moveInRows(get().rows, id, tier, beforeId) }),
  clear: (watchedIds) => {
    const drop = new Set(watchedIds);
    const rows = { ...get().rows };
    for (const tier of TIER_IDS) rows[tier] = rows[tier].filter((id) => !drop.has(id));
    set({ rows });
  },
}));

// Write-through (tier edits are rare, discrete clicks — no debounce needed). Sandbox edits stay in memory.
useTierStore.subscribe((state, prev) => {
  if (state.rows === prev.rows || sandboxed() || !storage) return;
  try {
    storage.setItem(TIER_LIST_KEY, serializeTierRows(state.rows));
  } catch {
    /* quota / blocked storage: the tier list still works for this visit */
  }
});

// Entering a shared sandbox starts from a blank tier list; leaving it (or adopting the map) reloads the visitor's own.
useGraphStore.subscribe((state, prev) => {
  if (state.isSharedView === prev.isSharedView) return;
  useTierStore.setState({ rows: state.isSharedView ? emptyRows() : read(storage) });
});

// Another tab edited the tier list.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === TIER_LIST_KEY && !sandboxed()) useTierStore.setState({ rows: parseTierRows(e.newValue) });
  });
}
