// The compliance history: which years it shows, and what each cell says.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/practices.js');
const T = require('../public/targets.js');
const { yearRange, build } = require('../public/practice-history.js');
const { createBrowser, plain } = require('./harness');

const NOW = '2026-06-15';
const entry = (type, datetime, over) => ({ id: type + datetime, type, datetime, ...over });
const report = (names, over) => ({
  qualifyingActivities: Object.fromEntries(names.map((p) => [P.PRACTICE_PLAN_KEYS[p], true])),
  excludedLogIds: [], ...over
});
const target = (over) => ({
  id: 't1', practice: 'Census', label: 'Counts', amount: 2, unit: 'entries', entryType: '',
  surveyType: '', windowStart: '', windowEnd: '', since: 2025, ...over
});
const range = (input) => yearRange({ now: NOW, ...input });
const table = (input) => build({ now: NOW, years: [2024, 2025, 2026], ...input });
const cellOf = (t, practice, year) =>
  t.rows.find((r) => r.practice === practice).cells.find((c) => c.year === year);
const from = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// ── yearRange ──

test('without data, or with data only this year, the range is this year', () => {
  const only = { years: [2026], hasEarlier: false, hasLater: false, earlierEnd: null, laterEnd: null };
  assert.deepEqual(range(), only);
  assert.deepEqual(range({ log: [], reports: {} }), only);
  assert.deepEqual(range({ log: [entry('Census', '2026-01-01')], reports: { 2026: report([]) } }), only);
  assert.deepEqual(range({ now: new Date(2026, 11, 31, 23, 30) }), only, 'a Date is its local day');
  assert.deepEqual(yearRange().years, [new Date().getFullYear()], 'now defaults to today');
});

test('the range starts at the first evidence or report, whichever is earlier', () => {
  const log = [entry('Census', '2023-05-01'), entry('General', '2015-01-01'), entry('Purchase', '2016-01-01')];
  assert.deepEqual(range({ log }).years, from(2023, 2026), 'entries that are no evidence don\'t count');
  assert.deepEqual(range({ reports: { 2022: report([]) } }).years, from(2022, 2026));
  assert.deepEqual(range({ log, reports: { 2024: report([]) } }).years, from(2023, 2026));
  assert.deepEqual(range({ log, reports: { 2021: report([]) } }).years, from(2021, 2026));
  assert.deepEqual(range({ log: [entry('Harvest', '2024-11-01')] }).years, from(2024, 2026));
});

test('at most ten years are shown, and the rest are paged', () => {
  const log = [entry('Census', '2004-05-01')];
  const last = range({ log });
  assert.deepEqual(last, { years: from(2017, 2026), hasEarlier: true, hasLater: false, earlierEnd: 2016, laterEnd: null });
  const middle = range({ log, end: last.earlierEnd });
  assert.deepEqual(middle, { years: from(2007, 2016), hasEarlier: true, hasLater: true, earlierEnd: 2006, laterEnd: 2026 });
  const first = range({ log, end: String(middle.earlierEnd) });
  assert.deepEqual(first, { years: [2004, 2005, 2006], hasEarlier: false, hasLater: true, earlierEnd: null, laterEnd: 2016 });
  assert.equal(range({ log, end: 2020 }).laterEnd, 2026, 'never past the current year');
  assert.deepEqual(range({ log, span: 3 }).years, [2024, 2025, 2026]);
  assert.equal(range({ log: [entry('Census', '2017-01-01')] }).hasEarlier, false, 'exactly ten fit');
});

test('end is held between the first year with data and the current year', () => {
  const log = [entry('Census', '2020-05-01')];
  assert.deepEqual(range({ log, end: 1990 }).years, [2020]);
  assert.deepEqual(range({ log, end: 2050 }).years, from(2020, 2026));
  for (const end of [null, undefined, '', 'x', NaN, {}]) assert.deepEqual(range({ log, end }).years, from(2020, 2026));
  for (const span of [0, -1, 'x', null]) assert.equal(range({ log, span }).years.length, 7);
});

test('junk report keys, future years and undated entries are ignored', () => {
  const reports = { abc: report([]), 19: report([]), 20199: report([]), '0206': report([]), 2019: null, 2030: report([]), 2024: report([]) };
  const log = [null, 5, {}, entry('Census', undefined), entry('Census', 2010), entry('Census', ''),
    entry('Census', 'x2010'), entry('Census', '0206-01-01'), entry('Census', '2031-01-01')];
  assert.deepEqual(range({ log, reports }).years, [2024, 2025, 2026]);
  for (const bad of [null, 'x', 5, []]) assert.deepEqual(range({ log: bad, reports: bad }).years, [2026]);
});

// ── build ──

test('the rows are the seven practices, marked by today\'s plan', () => {
  const t = table({ plan: report(['Census', 'Supplemental Water']) });
  assert.deepEqual([t.years, t.currentYear], [[2024, 2025, 2026], 2026]);
  assert.deepEqual(t.rows.map((r) => r.practice), P.PRACTICES);
  assert.deepEqual(t.rows.map((r) => r.short), P.PRACTICES.map((p) => P.PRACTICE_SHORT[p]));
  assert.deepEqual(t.rows.filter((r) => r.inPlan).map((r) => r.practice), ['Census', 'Supplemental Water']);
  for (const r of t.rows) assert.deepEqual(r.cells.map((c) => c.year), t.years);
  assert.deepEqual(table({ years: ['2025'] }).years, [2025]);
});

test('each state of a cell', () => {
  const t = table({
    reports: { 2025: report(['Census', 'Erosion Control']) },
    log: [entry('Census', '2025-01-01'), entry('Predator Control', '2025-01-01'), entry('Census', '2024-01-01')]
  });
  const say = (p, y) => { const c = cellOf(t, p, y); return [c.hasReport, c.inReport, c.state]; };
  assert.deepEqual(say('Census', 2025), [true, true, 'reported']);
  assert.deepEqual(say('Erosion Control', 2025), [true, true, 'reported-no-entries']);
  assert.deepEqual(say('Predator Control', 2025), [true, false, 'logged-not-reported']);
  assert.deepEqual(say('Supplemental Food', 2025), [true, false, 'none']);
  assert.deepEqual(say('Census', 2024), [false, null, 'logged']);
  assert.deepEqual(say('Predator Control', 2024), [false, null, 'none']);
});

test('photos, the last date and excluded entries', () => {
  const log = [
    entry('Census', '2025-03-01T08:00', { id: 1, photos: ['a.jpg', 'b.jpg'] }),
    entry('Census', '2025-09-01T08:00', { id: '2', photos: [] }),
    entry('Census', '2025-02-01T08:00', { id: 3 }),
    entry('Census', '2025-01-01T08:00', { id: undefined }),
    entry('Census', '2024-01-01', { id: 1 })
  ];
  const cell = (ids, names = ['Census'], entries = log) =>
    cellOf(table({ log: entries, reports: { 2025: report(names, { excludedLogIds: ids }) } }), 'Census', 2025);
  const some = cell(['1', 2, 'gone']);
  assert.deepEqual([some.entries, some.photos, some.excluded, some.allExcluded, some.last],
    [4, 1, 2, false, '2025-09-01T08:00']);
  const all = cell([1, 2, 3], ['Census'], log.slice(0, 3));
  assert.deepEqual([all.entries, all.excluded, all.allExcluded, all.state], [3, 3, true, 'reported']);
  assert.equal(cell([1, 2, 3], [], log.slice(0, 3)).allExcluded, false, 'only a ticked practice is flagged');
  const none = cellOf(table({ log }), 'Census', 2024);
  assert.deepEqual([none.excluded, none.allExcluded], [0, false]);
  assert.deepEqual([cellOf(table({}), 'Census', 2025).last, cell([]).excluded], ['', 0]);
});

test('entries are counted by the shared evidence rule', () => {
  const log = [
    entry('Census', '2025-01-01', { photos: ['a'] }), entry('Harvest', '2025-11-01', { photos: ['b'] }),
    entry('Purchase', '2025-02-01', { 'pu-practice': 'Supplemental Water' }), entry('Purchase', '2025-02-02'),
    entry('Activity', '2025-03-01', { 'ac-category': 'Habitat Control' }), entry('General', '2025-04-01'),
    entry('Harvest', '2024-11-01'), entry('Habitat Control', '2026-01-01')
  ];
  const t = table({ log });
  assert.equal(cellOf(t, 'Census', 2025).entries, 2);
  assert.equal(cellOf(t, 'Supplemental Water', 2025).entries, 1);
  for (const row of t.rows) {
    for (const c of row.cells) {
      const ev = P.practiceEvidence(log, c.year)[row.practice];
      assert.deepEqual([c.entries, c.photos, c.last], [ev.count, ev.photos, ev.last]);
    }
  }
});

test('targets count from their since year, for every practice', () => {
  const log = ['2024-01-01', '2024-02-01', '2025-01-01', '2026-01-01', '2026-02-01'].map((d) => entry('Census', d));
  const t = table({ log, targets: [target(), target({ id: 't2', practice: 'Erosion Control', since: 2026 })],
    plan: report(['Habitat Control']) });
  assert.equal(cellOf(t, 'Census', 2024).targets, null);
  assert.deepEqual(cellOf(t, 'Census', 2025).targets, { total: 1, met: 0, state: 'started' });
  assert.deepEqual(cellOf(t, 'Census', 2026).targets, { total: 1, met: 1, state: 'met' });
  assert.deepEqual(cellOf(t, 'Erosion Control', 2026).targets, { total: 1, met: 0, state: 'not-started' });
  assert.equal(cellOf(t, 'Habitat Control', 2026).targets, null);
});

test('the totals and the reports row', () => {
  const t = table({
    log: [entry('Census', '2025-01-01'), entry('Predator Control', '2025-01-01'), entry('Census', '2024-01-01')],
    reports: { 2025: report(['Census', 'Erosion Control', 'Supplemental Food']), 2026: report([]) },
    reportsMeta: { 2025: { updatedAt: '2026-01-20T10:00:00.000Z' }, 2024: { updatedAt: '2025-01-01T00:00:00.000Z' } }
  });
  assert.deepEqual(t.totals, [
    { year: 2024, logged: 1, reported: null, both: null },
    { year: 2025, logged: 2, reported: 3, both: 1 },
    { year: 2026, logged: 0, reported: 0, both: 0 }
  ]);
  assert.deepEqual(t.reports, [
    { year: 2024, exists: false, updatedAt: null, ticked: 0, href: null },
    { year: 2025, exists: true, updatedAt: '2026-01-20T10:00:00.000Z', ticked: 3, href: '/report/2025' },
    { year: 2026, exists: true, updatedAt: null, ticked: 0, href: '/report/2026' }
  ]);
});

test('the ring matches the year summary, when the current year is shown', () => {
  const input = {
    log: [entry('Census', '2026-01-01'), entry('Supplemental Water', '2026-01-01'), entry('Predator Control', '2026-01-01')],
    targets: [target()], plan: report(['Census', 'Supplemental Water', 'Erosion Control'])
  };
  for (const over of [{}, { targets: null }, { plan: null }]) {
    const all = { ...input, ...over };
    const s = T.yearSummary(all.targets, all.log, 2026, P.planPracticeNames(all.plan && all.plan.qualifyingActivities), NOW);
    assert.deepEqual(table(all).ring, { year: 2026, done: s.done, tracked: s.tracked.length, usesTargets: s.usesTargets });
  }
  assert.deepEqual(table(input).ring, { year: 2026, done: 1, tracked: 3, usesTargets: true });
  assert.equal(table({ ...input, years: [2024, 2025] }).ring, null);
});

test('each cell links to its entries in the Activity Log', () => {
  const t = table({});
  assert.equal(cellOf(t, 'Habitat Control', 2025).href, '/activity?year=2025&practice=Habitat%20Control');
  assert.equal(cellOf(t, 'Census', 2024).href, '/activity?year=2024&practice=Census');
});

test('malformed input is tolerated', () => {
  const junk = [null, undefined, 5, 'x', {}, { type: 'Census' }, { type: 'Census', datetime: 5 }, { type: 'Census', datetime: '' }];
  for (const bad of [undefined, null, 'x', 5, [], {}, junk]) {
    const t = table({ log: bad, reports: bad, reportsMeta: bad, plan: bad, targets: bad });
    assert.ok(t.rows.every((r) => !r.inPlan && r.cells.every((c) => c.state === 'none' && !c.hasReport && !c.targets)));
    assert.deepEqual(t.ring, { year: 2026, done: 0, tracked: 7, usesTargets: false });
    range({ log: bad, reports: bad });
    build({ years: bad });
  }
  build();
  const log = [entry('Census', '2024-01-01'), entry('Census', '2025-01-01')];
  const t = table({ log, reports: { 2024: null, 2025: {}, 2026: { qualifyingActivities: 'x', excludedLogIds: 'x' } },
    reportsMeta: { 2025: null, 2026: { updatedAt: 5 } }, plan: { qualifyingActivities: null } });
  assert.deepEqual(t.reports.map((r) => [r.exists, r.updatedAt, r.ticked]), [[false, null, 0], [true, null, 0], [true, null, 0]]);
  assert.deepEqual([cellOf(t, 'Census', 2024).state, cellOf(t, 'Census', 2025).state], ['logged', 'logged-not-reported']);
});

test('it works as a page script, with the page\'s practices.js and targets.js', async () => {
  const b = await createBrowser({ scripts: ['practice-history.js', 'targets.js', 'practices.js'] });
  const input = { log: [entry('Census', '2025-01-01')], targets: [target()], years: [2025, 2026], now: NOW };
  assert.deepEqual(plain(b.window.PracticeHistory.build(input)), build(input));
  assert.deepEqual(plain(b.window.PracticeHistory.yearRange(input)), yearRange(input));
});
