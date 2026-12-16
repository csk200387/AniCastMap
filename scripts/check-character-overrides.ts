/**
 * Verification for character Korean name overrides, dev/CLI persistence, and `/api/report-name`.
 * Run: npx tsx scripts/check-character-overrides.ts
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { POST as reportPost, GET as reportGet } from '../api/report-name';
import { PRESET_ANIME } from '../src/data/presetAnime';
import { buildGraph } from '../src/engine/graphBuilder';
import { applyCharacterOverrideInMemory } from '../src/lib/characterNames';
import {
  characterKoreanOverride,
  defaultKoreanCharacterName,
  ensureKoName,
  hasCharacterKoreanOverride,
  setCharacterKoreanOverride,
} from '../src/services/localize';
import { useGraphStore } from '../src/store/useGraphStore';
import { DEFAULT_GRAPH_OPTIONS, type VoiceActorNode } from '../src/types/contract';

const execFileAsync = promisify(execFile);
const OVERRIDES_PATH = resolve(import.meta.dirname, '../src/data/koreanCharacterOverrides.json');
const originalFile = await readFile(OVERRIDES_PATH, 'utf8');

try {
  /* ------------------------------------------------------------------ */
  /* 1. Priority-0 override beats curated KO_CHARACTERS & restores clean */
  /* ------------------------------------------------------------------ */
  const erenId = 40882; // Present in both KO_CHARACTERS and ESTABLISHED_KOREAN_NAMES ("에렌 예거")
  const erenBase = { full: 'Eren Yeager', native: 'エレン・イェーガー' };
  assert.equal(ensureKoName(erenBase, { kind: 'character', id: erenId }).ko, '에렌 예거');
  assert.equal(hasCharacterKoreanOverride(erenId), false);

  setCharacterKoreanOverride(erenId, '엘런 예거');
  assert.equal(hasCharacterKoreanOverride(erenId), true);
  assert.equal(characterKoreanOverride(erenId), '엘런 예거');
  assert.equal(ensureKoName(erenBase, { kind: 'character', id: erenId }).ko, '엘런 예거', 'override beats curated & established');
  assert.equal(defaultKoreanCharacterName(erenBase, erenId), '에렌 예거', 'default helper ignores override');

  setCharacterKoreanOverride(erenId, null);
  assert.equal(hasCharacterKoreanOverride(erenId), false);
  assert.equal(ensureKoName(erenBase, { kind: 'character', id: erenId }).ko, '에렌 예거', 'clearing override restores default');

  /* ------------------------------------------------------------------ */
  /* 2. In-memory live propagation updates watchedAnime, graph, revision */
  /* ------------------------------------------------------------------ */
  const watched = PRESET_ANIME.slice(0, 3);
  const targetAnime = watched[0]!;
  const targetEntry = (targetAnime.fullCastPool ?? targetAnime.cast).find((c) => c.voiceActor)!;
  const charId = targetEntry.character.id;
  const beforeKo = targetEntry.character.name.ko;
  const graph = buildGraph(watched, targetAnime.id, null, DEFAULT_GRAPH_OPTIONS);
  useGraphStore.setState({ watchedAnime: watched, anchorAnimeId: targetAnime.id, graph });
  const revBefore = useGraphStore.getState().nameRevision;

  applyCharacterOverrideInMemory(charId, '테스트 캐릭터명');
  assert.equal(useGraphStore.getState().nameRevision, revBefore + 1, 'nameRevision bumps on override');
  assert.equal(targetEntry.character.name.ko, '테스트 캐릭터명', 'watched record updated in place');
  const matchingRole = graph.nodes
    .filter((n): n is VoiceActorNode => n.kind === 'VOICE_ACTOR')
    .flatMap((n) => n.roles)
    .find((r) => r.character.id === charId);
  assert(matchingRole, 'target character is present on graph');
  assert.equal(matchingRole.character.name.ko, '테스트 캐릭터명', 'graph node role updated in place without rebuilding');

  applyCharacterOverrideInMemory(charId, null);
  assert.equal(targetEntry.character.name.ko, beforeKo, 'clearing override restores watched record name');
  assert.equal(matchingRole.character.name.ko, beforeKo, 'clearing override restores graph node name');

  /* ------------------------------------------------------------------ */
  /* 3. CLI script (`apply-character-override.ts`) sorting & validation  */
  /* ------------------------------------------------------------------ */
  const cli = resolve(import.meta.dirname, 'apply-character-override.ts');
  const beforeMap = JSON.parse(originalFile) as Record<string, string>;
  await execFileAsync('npx', ['tsx', cli, 'set', '200', '나나미 켄토']);
  await execFileAsync('npx', ['tsx', cli, 'set', '42', '고죠 사토루']);
  const written = JSON.parse(await readFile(OVERRIDES_PATH, 'utf8')) as Record<string, string>;
  const keys = Object.keys(written);
  assert.deepEqual(keys, [...keys].sort((a, b) => Number(a) - Number(b)), 'keys sorted numerically ascending');
  assert.equal(written['42'], '고죠 사토루');
  assert.equal(written['200'], '나나미 켄토');

  await execFileAsync('npx', ['tsx', cli, 'delete', '42']);
  await execFileAsync('npx', ['tsx', cli, 'delete', '200']);
  assert.deepEqual(JSON.parse(await readFile(OVERRIDES_PATH, 'utf8')), beforeMap);

  // Invalid inputs rejected
  await assert.rejects(() => execFileAsync('npx', ['tsx', cli, 'set', '-5', '이름']));
  await assert.rejects(() => execFileAsync('npx', ['tsx', cli, 'set', '100', 'https://spam.example']));

  /* ------------------------------------------------------------------ */
  /* 4. Serverless API (`api/report-name.ts`) mocked GitHub tests        */
  /* ------------------------------------------------------------------ */
  assert.equal(reportGet().status, 405);

  const makeReq = (body: unknown, origin = 'https://anicastmap.vercel.app', ip = '203.0.113.10') =>
    new Request('https://anicastmap.vercel.app/api/report-name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    });

  // Forbidden origin
  const badOrigin = await reportPost(makeReq({}, 'https://evil.example'));
  assert.equal(badOrigin.status, 403);

  // Honeypot silently succeeds without touching GitHub
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls++; return new Response('{}', { status: 200 }); };
  const honey = await reportPost(makeReq({ website: 'http://bot.example', characterId: 1 }));
  assert.equal(honey.status, 200);
  assert.equal(fetchCalls, 0, 'honeypot must never hit GitHub API');

  // Validation error
  const badBody = await reportPost(makeReq({ characterId: -1 }));
  assert.equal(badBody.status, 400);

  // Missing GITHUB_TOKEN → 503
  const prevToken = process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_TOKEN;
  const noToken = await reportPost(makeReq({
    characterId: 127691,
    animeId: 113415,
    animeTitle: '주술회전',
    currentKo: '고조 사토루',
    full: 'Satoru Gojou',
    native: '五条悟',
    suggestedKo: '고죠 사토루',
  }));
  assert.equal(noToken.status, 503);

  // Valid new report → creates GitHub issue with char-id marker + JSON block
  process.env.GITHUB_TOKEN = 'test-token';
  const calls: { url: string; method: string; body?: string }[] = [];
  let openIssues: { number: number; body: string }[] = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url: u, method, body });
    if (method === 'GET' && u.includes('/issues?')) {
      return Response.json(openIssues, { status: 200 });
    }
    if (method === 'POST' && u.endsWith('/issues')) {
      const parsed = JSON.parse(body!) as { body: string };
      openIssues.push({ number: 77, body: parsed.body });
      return Response.json({ number: 77 }, { status: 201 });
    }
    if (method === 'POST' && u.endsWith('/issues/77/comments')) {
      return Response.json({ id: 999 }, { status: 201 });
    }
    return new Response('unexpected', { status: 500 });
  };

  const createdRes = await reportPost(makeReq({
    characterId: 127691,
    animeId: 113415,
    animeTitle: '주술회전',
    currentKo: '고조 사토루',
    full: 'Satoru Gojou',
    native: '五条悟',
    suggestedKo: '고죠 사토루',
    note: '나무위키 표제어',
  }));
  assert.equal(createdRes.status, 201);
  const createdJson = (await createdRes.json()) as { ok: boolean; issueNumber: number; deduplicated: boolean };
  assert.deepEqual(createdJson, { ok: true, issueNumber: 77, deduplicated: false });
  assert(openIssues[0]!.body.includes('<!-- char-id:127691 -->'));
  assert(openIssues[0]!.body.includes('<!-- name-report-json:start -->'));
  assert(openIssues[0]!.body.includes('"suggestedKo": "고죠 사토루"'));

  // Second report for the SAME character → deduplicated comment on #77
  const dupRes = await reportPost(makeReq({
    characterId: 127691,
    animeId: 113415,
    animeTitle: '주술회전',
    currentKo: '고조 사토루',
    full: 'Satoru Gojou',
    native: '五条悟',
    suggestedKo: '고죠 사토루',
    note: '라프텔 자막',
  }, 'https://anicastmap.vercel.app', '203.0.113.11'));
  assert.equal(dupRes.status, 200);
  const dupJson = (await dupRes.json()) as { ok: boolean; issueNumber: number; deduplicated: boolean };
  assert.deepEqual(dupJson, { ok: true, issueNumber: 77, deduplicated: true });
  assert.equal(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/issues')).length, 1, 'only 1 issue created');
  assert.equal(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/issues/77/comments')).length, 1, 'appended comment');

  if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
  else process.env.GITHUB_TOKEN = prevToken;
  globalThis.fetch = origFetch;

  console.log('PASS: priority-0 character overrides, live memory refresh, CLI helper, and /api/report-name (dedup + guards).');
} finally {
  await writeFile(OVERRIDES_PATH, originalFile, 'utf8');
}
