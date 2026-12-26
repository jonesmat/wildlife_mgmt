// Which log entries count as evidence for which practices.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/practices.js');

const EMPTY = { entries: [], count: 0, photos: 0, last: '', acres: 0, harvests: 0, purchases: 0, counts: 0 };

test('an entry is evidence for the practice it records', () => {
  assert.equal(P.PRACTICES.length, 7);
  for (const p of P.PRACTICES) {
    assert.deepEqual(P.entryPractices({ type: p }), [p]);
    assert.deepEqual(P.entryPractices({ type: 'Activity', 'ac-category': p }), [p], 'legacy ' + p);
    assert.deepEqual(P.entryPractices({ type: 'Purchase', 'pu-practice': p }), [p], 'purchase for ' + p);
    assert.ok(P.PRACTICE_SHORT[p] && P.PRACTICE_PLAN_KEYS[p]);
  }
  assert.deepEqual(P.entryPractices({ type: 'Harvest' }), ['Census']);
});

test('anything else is evidence for nothing', () => {
  for (const e of [null, undefined, {}, { type: 'Sighting' }, { type: 'General', 'ac-category': 'Census' },
    { type: 'Purchase' }, { type: 'Purchase', 'pu-practice': 'Fuel' }, { type: 'Activity' }, { type: 'Sighting', 'pu-practice': 'Census' }]) {
    assert.deepEqual(P.entryPractices(e), [], JSON.stringify(e));
  }
});

test('entryInYear matches the entry\'s year and tolerates malformed input', () => {
  const e = { datetime: '2025-12-31T23:59' };
  assert.equal(P.entryInYear(e, '2025'), true);
  assert.equal(P.entryInYear(e, 2025), true);
  assert.equal(P.entryInYear(e, 2026), false);
  for (const year of ['', '20', undefined, null]) assert.equal(P.entryInYear(e, year), false);
  for (const bad of [null, undefined, {}, { datetime: '' }, { datetime: null }, { datetime: 2025 }]) {
    assert.equal(P.entryInYear(bad, 2025), false);
  }
});

test('practiceEvidence totals the year for each practice', () => {
  const log = [
    { type: 'Habitat Control', datetime: '2025-06-01', 'hc-acres': '10.5', photos: ['a.jpg', 'b.jpg'] },
    { type: 'Activity', 'ac-category': 'Habitat Control', datetime: '2025-03-01', 'ac-acres': '4', photos: [] },
    { type: 'Purchase', 'pu-practice': 'Habitat Control', datetime: '2025-09-01', 'hc-acres': '100' },
    { type: 'Habitat Control', datetime: '2024-06-01', 'hc-acres': '50', photos: ['c.jpg'] },
    { type: 'Census', datetime: '2025-10-02', photos: ['d.jpg'] },
    { type: 'Harvest', datetime: '2025-11-02', photos: ['e.jpg'] },
    { type: 'Supplemental Food', datetime: '2025-01-01', 'sf-acres': 'unknown' },
    { type: 'Sighting', datetime: '2025-01-01' },
    { type: 'Census' }, null, { datetime: 5 }
  ];
  const ev = P.practiceEvidence(log, 2025);
  assert.deepEqual(Object.keys(ev), P.PRACTICES);
  assert.deepEqual(ev['Habitat Control'], {
    ...EMPTY, entries: log.slice(0, 3), count: 3, photos: 1, last: '2025-09-01', acres: 14.5, purchases: 1
  });
  assert.deepEqual(ev.Census, {
    ...EMPTY, entries: [log[4], log[5]], count: 2, photos: 2, last: '2025-11-02', harvests: 1, counts: 1
  });
  assert.deepEqual(ev['Supplemental Food'], { ...EMPTY, entries: [log[6]], count: 1, last: '2025-01-01' });
  assert.deepEqual(ev['Erosion Control'], EMPTY);
});

test('practiceEvidence of a missing log is empty for every practice', () => {
  for (const log of [undefined, null, {}, []]) {
    assert.deepEqual(Object.values(P.practiceEvidence(log, 2025)), P.PRACTICES.map(() => EMPTY));
  }
});

test('planPracticeNames lists the ticked practices', () => {
  assert.deepEqual(P.planPracticeNames({ supplementalWater: true, censusCountsPopulation: true, habitatControl: false, other: true }),
    ['Census', 'Supplemental Water']);
  const all = Object.fromEntries(Object.values(P.PRACTICE_PLAN_KEYS).map((k) => [k, true]));
  assert.deepEqual(P.planPracticeNames(all), P.PRACTICES);
  for (const qa of [undefined, null, {}, 'text']) assert.deepEqual(P.planPracticeNames(qa), []);
});
