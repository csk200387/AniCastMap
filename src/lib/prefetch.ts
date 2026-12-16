import { useEffect } from 'react';
import { useGraphStore } from '../store/useGraphStore';
import type { AnimeDataSource, StageNode, VoiceActorNode } from '../types/contract';

/**
 * Hover and idle warming share one abortable slot. A new hover or click releases it immediately.
 */
type Job = (signal: AbortSignal) => Promise<unknown>;
let activeHotController: AbortController | null = null;
let cold: Job[] = [];
let cancelIdleWait: (() => void) | null = null;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;

function whenIdle(fn: () => void): () => void {
  if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
    const id = requestIdleCallback(fn, { timeout: 2000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(fn, 200);
  return () => clearTimeout(id);
}

async function run(job: Job): Promise<void> {
  const controller = new AbortController();
  activeHotController = controller;
  try {
    await job(controller.signal);
  } catch { /* speculative requests may fail or be superseded */ }
  finally {
    if (activeHotController === controller) {
      activeHotController = null;
      pump();
    }
  }
}

function pump(): void {
  if (activeHotController || hoverTimer !== undefined || !cold.length || cancelIdleWait || useGraphStore.getState().animePreview) return;
  cancelIdleWait = whenIdle(() => {
    cancelIdleWait = null;
    const job = cold.shift();
    if (job) void run(job);
  });
}

export function cancelHotPrefetch(): void {
  clearTimeout(hoverTimer);
  hoverTimer = undefined;
  cancelIdleWait?.();
  cancelIdleWait = null;
  const controller = activeHotController;
  activeHotController = null;
  controller?.abort();
}

function hotJob(job: Job): void {
  cancelHotPrefetch();
  void run(job);
}

export function prefetchFilmography(ds: AnimeDataSource, voiceActorId: number): void {
  if (ds.peekVoiceActorFilmography?.(voiceActorId)) return;
  hotJob((signal) => ds.getVoiceActorFilmography(voiceActorId, signal));
}

export const prefetchAnime = (ds: AnimeDataSource, animeId: number) => hotJob((signal) => ds.getAnime(animeId, signal));

export function prefetchAnimePreview(ds: AnimeDataSource, animeId: number): void {
  if (ds.peekAnime?.(animeId)) return;
  hotJob((signal) => ds.getAnimePreview ? ds.getAnimePreview(animeId, signal) : ds.getAnime(animeId, signal));
}

function scheduleHover(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
  cancelHotPrefetch();
  hoverTimer = setTimeout(() => {
    hoverTimer = undefined;
    fn();
    pump();
  }, ms);
  return hoverTimer;
}

function clearHover(): void {
  clearTimeout(hoverTimer);
  hoverTimer = undefined;
  pump();
}

/** Pointer handlers that fire `fn` after the pointer rests `ms` on an element (one pointer → one shared timer). */
export function hoverIntent(fn: () => void, ms = 80) {
  return {
    onPointerEnter: () => scheduleHover(fn, ms),
    onPointerLeave: clearHover,
  };
}

const TOP_BRIDGES = 8;

/**
 * Graph-level warming: a VA node rested on for 60ms prefetches its filmography (inspector + recommendations
 * then render from cache); a recommendation satellite rested on for 80ms prefetches its preview.
 * After genesis settles, the top bridge VAs' filmographies warm during idle time.
 */
export function useGraphPrefetch(ds: AnimeDataSource): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = useGraphStore.subscribe((s, prev) => {
      if (s.hoveredNodeId !== prev.hoveredNodeId) {
        if (timer !== undefined && timer === hoverTimer) clearHover();
        const id = s.hoveredNodeId;
        const node: StageNode | undefined = id
          ? (s.graph?.nodes.find((n) => n.id === id) ?? s.recommendations?.nodes.find((n) => n.id === id))
          : undefined;
        if (node?.kind === 'VOICE_ACTOR') timer = scheduleHover(() => prefetchFilmography(ds, node.voiceActor.id), 60);
        else if (node?.kind === 'RECOMMENDATION') timer = scheduleHover(() => prefetchAnimePreview(ds, node.anime.id), 80);
      }
      if (s.graph !== prev.graph) cold = [];
      if (s.genesis.status === 'done' && prev.genesis.status !== 'done' && s.graph) {
        cold = s.graph.nodes
          .filter((n): n is VoiceActorNode => n.kind === 'VOICE_ACTOR' && n.degree >= 2)
          .sort((a, b) => b.degree - a.degree)
          .slice(0, TOP_BRIDGES)
          .map((n) => async (signal) => {
            if (!ds.peekVoiceActorFilmography?.(n.voiceActor.id)) await ds.getVoiceActorFilmography(n.voiceActor.id, signal);
          });
        pump();
      }
      if (!s.animePreview && prev.animePreview) pump();
    });
    return () => { unsubscribe(); cold = []; cancelHotPrefetch(); };
  }, [ds]);
}
