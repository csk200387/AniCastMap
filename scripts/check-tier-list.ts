// Tier-list state rules (pure functions + sanitiser). Run: node --import tsx scripts/check-tier-list.ts
import assert from 'node:assert/strict';
import { emptyRows, MAX_TIER_TITLE, moveInRows, parseTierRows, parseTierState, resolveTierList, serializeTierRows, TIER_IDS, tierOf, tierStatsText } from '../src/lib/tierList';
import type { AnimeSummary } from '../src/types/contract';

const anime = (id: number): AnimeSummary => ({ id, title: { romaji: `A${id}`, english: null, native: null }, coverImage: '', color: '#8b9cff', seasonYear: 2020 });
const watched = [1, 2, 3, 4, 5].map(anime);

// Placing, moving between rows, inserting before, and back to the tray.
let rows = emptyRows();
rows = moveInRows(rows, 1, 'S');
rows = moveInRows(rows, 2, 'S');
rows = moveInRows(rows, 3, 'S', 1);
assert.deepEqual(rows.S, [3, 1, 2], 'insert before target');
rows = moveInRows(rows, 1, 'UNSEEN');
assert.deepEqual(rows.S, [3, 2]);
assert.deepEqual(rows.UNSEEN, [1]);
assert.equal(tierOf(rows, 1), 'UNSEEN');
rows = moveInRows(rows, 2, 'S', 3);
assert.deepEqual(rows.S, [2, 3], 'reorder inside the same row');
const same = moveInRows(rows, 2, 'S', 2);
assert.equal(same, rows, 'dropping on itself is a no-op');
rows = moveInRows(rows, 3, null);
assert.equal(tierOf(rows, 3), null);
assert.ok(TIER_IDS.every((t) => rows[t].filter((id) => id === 3).length === 0));

// Resolve: unknown ids hidden, tray keeps watched order, no duplicates.
rows = moveInRows(rows, 99, 'A');
const res = resolveTierList(rows, watched);
assert.deepEqual(res.rows.A.map((a) => a.id), [], 'removed titles are not rendered');
assert.deepEqual(res.rows.S.map((a) => a.id), [2]);
assert.deepEqual(res.unplaced.map((a) => a.id), [3, 4, 5]);
assert.equal(TIER_IDS.reduce((n, t) => n + res.rows[t].length, 0) + res.unplaced.length, watched.length);

// Storage round-trip and hostile input.
assert.deepEqual(parseTierRows(serializeTierRows(rows)), rows);
assert.deepEqual(parseTierRows('nope'), emptyRows());
assert.deepEqual(parseTierRows(JSON.stringify({ version: 2, rows: { S: [1] } })), emptyRows());
const dirty = parseTierRows(JSON.stringify({ version: 1, rows: { S: [1, 1, -4, 'x', 2.5, 7], A: [7, 8], Z: [9] } }));
assert.deepEqual(dirty.S, [1, 7]);
assert.deepEqual(dirty.A, [8], 'an id lives in one row only');
assert.equal((dirty as Record<string, unknown>).Z, undefined);

// Custom title round-trip, sanitising, and old envelopes without a title.
assert.deepEqual(parseTierState(serializeTierRows(rows, '내 2026 애니')), { rows, title: '내 2026 애니' });
assert.equal(parseTierState(serializeTierRows(rows)).title, '');
assert.equal(parseTierState(JSON.stringify({ version: 1, rows: {}, title: 'a\nb' + 'x'.repeat(200) })).title.length, MAX_TIER_TITLE);
assert.ok(!parseTierState(JSON.stringify({ version: 1, rows: {}, title: 'a\nb' })).title.includes('\n'));
assert.equal(parseTierState(JSON.stringify({ version: 1, rows: {}, title: 42 })).title, '');
assert.equal(tierStatsText(5, 8), '5 of 8 ranked');

console.log('tier-list: all checks passed');
