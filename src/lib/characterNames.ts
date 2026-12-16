/**
 * Character Korean name editing (local dev direct-to-file) and user name-error reporting.
 */
import { refreshFullCastCharacter } from '../services/anilistClient';
import { ensureKoName, setCharacterKoreanOverride } from '../services/localize';
import { useGraphStore } from '../store/useGraphStore';
import type { CharacterRecord } from '../types/contract';

export interface CharacterNameReportPayload {
  characterId: number;
  animeId: number;
  animeTitle: string;
  currentKo: string;
  full: string;
  native: string | null;
  suggestedKo?: string;
  note?: string;
  /** Honeypot field — always empty for real users. */
  website?: string;
}

export interface CharacterNameReportResult {
  ok: true;
  issueNumber?: number;
  deduplicated?: boolean;
}

function refreshCharacterRecord(c: CharacterRecord, characterId: number): void {
  if (c.id !== characterId) return;
  c.name = ensureKoName(c.name, { kind: 'character', id: characterId });
}

/** Propagates a character's new Korean name across every live in-memory collection without resetting physics. */
export function applyCharacterOverrideInMemory(characterId: number, ko: string | null): void {
  setCharacterKoreanOverride(characterId, ko);
  refreshFullCastCharacter(characterId);

  const state = useGraphStore.getState();
  for (const anime of state.watchedAnime) {
    for (const e of anime.cast) refreshCharacterRecord(e.character, characterId);
    for (const e of anime.fullCastPool ?? []) refreshCharacterRecord(e.character, characterId);
  }
  for (const pins of Object.values(state.pinnedCastByAnime)) {
    for (const e of pins) refreshCharacterRecord(e.character, characterId);
  }
  if (state.graph) {
    for (const node of state.graph.nodes) {
      if (node.kind === 'VOICE_ACTOR') {
        for (const r of node.roles) refreshCharacterRecord(r.character, characterId);
      }
    }
  }
  if (state.recommendations) {
    for (const node of state.recommendations.nodes) refreshCharacterRecord(node.character, characterId);
  }
  state.bumpNameRevision();
}

/**
 * Local dev only (`npm run dev`): writes `src/data/koreanCharacterOverrides.json` via Vite dev middleware
 * and immediately updates all visible nodes/lists in memory. Pass `null` or `''` to remove an override.
 */
export async function saveDevCharacterOverride(characterId: number, ko: string | null): Promise<void> {
  if (!import.meta.env.DEV) throw new Error('Dev-only operation');
  const trimmed = ko?.trim() ?? '';
  const res = await fetch('/__dev/name-override', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ characterId, ko: trimmed || null }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  applyCharacterOverrideInMemory(characterId, trimmed || null);
}

/**
 * Public user report: sends structured character info to `/api/report-name`,
 * which creates (or appends to) a `name-report` GitHub Issue for the automated agent.
 */
export async function reportCharacterName(payload: CharacterNameReportPayload): Promise<CharacterNameReportResult> {
  const res = await fetch('/api/report-name', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      characterId: payload.characterId,
      animeId: payload.animeId,
      animeTitle: payload.animeTitle,
      currentKo: payload.currentKo,
      full: payload.full,
      native: payload.native,
      suggestedKo: payload.suggestedKo?.trim() || undefined,
      note: payload.note?.trim() || undefined,
      website: payload.website ?? '',
    }),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; issueNumber?: number; deduplicated?: boolean; error?: string } | null;
  if (!res.ok || !body?.ok) {
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  return { ok: true, issueNumber: body.issueNumber, deduplicated: body.deduplicated };
}
