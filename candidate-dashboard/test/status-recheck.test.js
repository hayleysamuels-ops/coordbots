'use strict';
// Status re-check for rows about to be shown as something to chase
// (src/statusRecheck.js), agreed 1 December 2026: archived candidates never
// appear on the Action queue; each row is re-checked at most every 15
// minutes; a failed check keeps the row with its cached status.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStatusRecheck, keepActive } = require('../src/statusRecheck');
const { mapWithConcurrency } = require('../src/concurrency');

const MIN = 60 * 1000;
function harness(statusById) {
  let t = Date.UTC(2026, 11, 1, 15, 0);
  const calls = [];
  const recheck = createStatusRecheck({
    fetchApplication: async (id) => {
      calls.push(id);
      const s = statusById[id];
      if (s instanceof Error) throw s;
      return { id, status: s };
    },
    now: () => t, mapWithConcurrency, log: { warn() {} },
  });
  return { recheck, calls, advance: (m) => { t += m * MIN; } };
}

test('archived rows drop; active stay; a failed check keeps the row', async () => {
  const { recheck } = harness({ a: 'Active', b: 'Archived', c: new Error('HTTP 500'), d: 'Hired' });
  const { statuses, checkedNow, failed } = await recheck.statuses(['a', 'b', 'c', 'd']);
  assert.equal(checkedNow, 3);
  assert.equal(failed, 1);
  const rows = ['a', 'b', 'c', 'd'].map((applicationId) => ({ applicationId }));
  assert.deepEqual(keepActive(rows, statuses).map((r) => r.applicationId), ['a', 'c']);
});

test('each application is re-checked at most every 15 minutes, and once per refresh however many rows it has', async () => {
  const { recheck, calls, advance } = harness({ a: 'Active', b: 'Active' });
  await recheck.statuses(['a', 'a', 'b']);
  assert.deepEqual(calls, ['a', 'b']);
  advance(14);
  await recheck.statuses(['a', 'b']);
  assert.equal(calls.length, 2, 'nothing re-read inside 15 minutes');
  advance(1);
  await recheck.statuses(['a', 'b']);
  assert.equal(calls.length, 4);
});

test('a status that changed is picked up on the next check after 15 minutes', async () => {
  const statusById = { a: 'Active' };
  const { recheck, advance } = harness(statusById);
  let r = await recheck.statuses(['a']);
  assert.equal(r.statuses.get('a'), 'Active');
  statusById.a = 'Archived';
  advance(15);
  r = await recheck.statuses(['a']);
  assert.equal(keepActive([{ applicationId: 'a' }], r.statuses).length, 0);
});

test('a failed check is retried on the very next refresh, not 15 minutes later', async () => {
  const statusById = { a: new Error('timeout') };
  const { recheck, calls } = harness(statusById);
  await recheck.statuses(['a']);
  statusById.a = 'Archived';
  const r = await recheck.statuses(['a']);
  assert.equal(calls.length, 2);
  assert.equal(r.statuses.get('a'), 'Archived');
});

test('the fetched record is handed back so the caller can refresh its cache', async () => {
  const { recheck } = harness({ a: 'Archived' });
  const seen = [];
  await recheck.statuses(['a'], { onFetched: (id, app) => seen.push([id, app.status]) });
  assert.deepEqual(seen, [['a', 'Archived']]);
});
