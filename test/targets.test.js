// Plan targets: what is a valid one, which entries count, and how far along it is.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('../public/targets.js');
const { PRACTICES } = require('../public/practices.js');
const { PUBLIC, createBrowser, plain } = require('./harness');

const target = (over) => ({
  id: 't1', practice: 'Census', label: 'Counts', amount: 3, unit: 'entries', entryType: '',
  surveyType: '', windowStart: '', windowEnd: '', since: 2020, ...over
});
const census = (datetime, over) => ({ type: 'Census', datetime, ...over });
const habitat = (datetime, acres) => ({ type: 'Habitat Control', datetime, 'hc-acres': acres });
const AUTUMN = { windowStart: '08-01', windowEnd: '10-15' };
const ACRES = ['Habitat Control', 'Erosion Control', 'Supplemental Food', 'Supplemental Shelter'];

// ── The form's choices ──

test('the lists copied from other files still agree with them', async () => {
  const b = await createBrowser({ scripts: ['store.js', 'practices.js', 'targets.js'] });
  assert.deepEqual(plain(Object.keys(b.window.PRACTICE_ACRES_FIELD)),
    PRACTICES.filter((p) => T.unitOptions(p).includes('acres')));

  const html = fs.readFileSync(path.join(PUBLIC, 'activity.html'), 'utf8');
  const select = /<select id="ce-surveyType">([\s\S]*?)<\/select>/.exec(html)[1];
  assert.deepEqual(T.SURVEY_TYPES, [...select.matchAll(/<option>([^<]+)</g)].map((m) => m[1]));
});

test('it works as a page script, with the page\'s practices.js', async () => {
  const b = await createBrowser({ scripts: ['store.js', 'targets.js', 'practices.js'] });
  assert.equal(b.window.Targets.validate(target()), '');
  assert.equal(b.window.Targets.progress(target(), [census('2025-01-01')], 2025).done, 1);
});

test('unit words', () => {
  assert.deepEqual(T.UNITS, ['entries', 'acres', 'months']);
  assert.deepEqual(T.UNITS.map((u) => T.unitLabel(u, 1)), ['entry', 'acre', 'month']);
  assert.deepEqual(T.UNITS.map((u) => T.unitLabel(u, 2)), ['entries', 'acres', 'months']);
  assert.equal(T.unitLabel('acres', 0.5), 'acres');
});

test('each practice offers its own entry types and units', () => {
  for (const p of PRACTICES) {
    const options = T.entryTypeOptions(p);
    assert.deepEqual(options[0], { value: '', label: 'Any entry for this practice' });
    assert.deepEqual(options.map((o) => o.value), p === 'Census' ? ['', 'Census', 'Harvest', 'Purchase'] : ['', p, 'Purchase']);
    assert.ok(options.every((o) => o.label));
    assert.deepEqual(T.unitOptions(p), ACRES.includes(p) ? ['entries', 'acres', 'months'] : ['entries', 'months']);
  }
  assert.deepEqual([T.entryTypeOptions('Fishing'), T.unitOptions('')], [[], []]);
});

// ── normalize and validate ──

test('normalize keeps the editable fields, trimmed and typed', () => {
  assert.deepEqual(
    T.normalize({ ...target(AUTUMN), label: ' Counts ', amount: ' 2.5 ', entryType: 'Census', surveyType: 'Track Count', junk: 1 }),
    { practice: 'Census', label: 'Counts', amount: 2.5, unit: 'entries', entryType: 'Census', surveyType: 'Track Count', ...AUTUMN });
  assert.equal(T.normalize(target({ entryType: 'Harvest', surveyType: 'Track Count' })).surveyType, '');
  for (const w of [['08-01', ''], ['', '10-15'], ['08-01', '10-32'], ['8/1', '10-15']]) {
    const n = T.normalize(target({ windowStart: w[0], windowEnd: w[1] }));
    assert.deepEqual([n.windowStart, n.windowEnd], ['', ''], w.join());
  }
  for (const amount of ['', 'x', null, undefined, true]) assert.ok(Number.isNaN(T.normalize({ amount }).amount));
  assert.equal(T.normalize(null).label, '');
});

test('valid targets pass, stored or as typed in a form', () => {
  for (const t of [
    target(), target({ amount: '3' }), target({ label: 'x'.repeat(80) }),
    target({ practice: 'Habitat Control', unit: 'acres', amount: 12.5, entryType: 'Habitat Control' }),
    target({ practice: 'Supplemental Water', unit: 'months', amount: 12, entryType: 'Purchase' }),
    target({ ...AUTUMN, entryType: 'Census', surveyType: 'Spotlight Count' }),
    target({ entryType: 'Harvest', windowStart: '02-29', windowEnd: '02-29' })
  ]) assert.equal(T.validate(t), '', JSON.stringify(t));
});

test('each mistake gets a sentence saying what to fix', () => {
  for (const [over, message] of [
    [{ practice: 'Fishing' }, /seven practices/],
    [{ label: '  ' }, /label/],
    [{ label: 'x'.repeat(81) }, /80 characters/],
    [{ unit: 'counts' }, /entries, acres or months/],
    [{ unit: 'acres' }, /Census entries don’t record acres/],
    [{ amount: 0 }, /greater than zero/],
    [{ amount: -2 }, /greater than zero/],
    [{ amount: '' }, /greater than zero/],
    [{ amount: Infinity }, /greater than zero/],
    [{ amount: 1.5 }, /whole number of entries/],
    [{ unit: 'months', amount: 13 }, /1 to 12/],
    [{ unit: 'months', amount: 1.5 }, /1 to 12/],
    [{ entryType: 'General' }, /type of entry/],
    [{ practice: 'Predator Control', entryType: 'Harvest' }, /type of entry/],
    [{ windowStart: '08-01' }, /both a start and an end/],
    [{ windowEnd: '08-01' }, /both a start and an end/],
    [{ windowStart: '02-30', windowEnd: '03-01' }, /month and day/],
    [{ windowStart: '00-10', windowEnd: '03-01' }, /month and day/],
    [{ windowStart: '11-01', windowEnd: '02-01' }, /on or before/]
  ]) assert.match(T.validate(target(over)), message, JSON.stringify(over));
  assert.notEqual(T.validate(null), '');
});

// ── Which entries count ──

test('a target counts any evidence for its practice, or one type of entry', () => {
  const entries = {
    spotlight: census('', { 'ce-surveyType': 'Spotlight Count' }),
    track: census('', { 'ce-surveyType': 'Track Count' }),
    harvest: { type: 'Harvest' },
    purchase: { type: 'Purchase', 'pu-practice': 'Census' },
    legacy: { type: 'Activity', 'ac-category': 'Census' },
    otherPurchase: { type: 'Purchase', 'pu-practice': 'Predator Control' },
    general: { type: 'General' }
  };
  const counted = (over) => Object.keys(entries).filter((k) => T.matches(target(over), entries[k]));
  assert.deepEqual(counted(), ['spotlight', 'track', 'harvest', 'purchase', 'legacy']);
  assert.deepEqual(counted({ entryType: 'Census' }), ['spotlight', 'track']);
  assert.deepEqual(counted({ entryType: 'Census', surveyType: 'Spotlight Count' }), ['spotlight']);
  assert.deepEqual(counted({ entryType: 'Harvest' }), ['harvest']);
  assert.deepEqual(counted({ entryType: 'Purchase' }), ['purchase']);
  assert.deepEqual(counted({ practice: 'Predator Control' }), ['otherPurchase']);
});

test('a census campaign\'s counts satisfy a matching target', () => {
  const t = target({ entryType: 'Census', surveyType: 'Spotlight Count', amount: 2, ...AUTUMN });
  const log = ['2025-09-01', '2025-09-08'].map((d) =>
    census(d, { 'ce-campaignId': 'c1', 'ce-surveyType': 'Spotlight Count', 'ce-total': 14 }));
  const p = T.progress(t, log, 2025);
  assert.deepEqual([p.done, p.met], [2, true]);
});

// ── Progress ──

test('entries: only the year\'s matching ones are counted', () => {
  const log = [census('2025-01-01'), census('2025-12-31T23:59'), census('2024-12-31'), habitat('2025-05-01')];
  assert.deepEqual(T.progress(target(), log, 2025),
    { done: 2, amount: 3, met: false, remaining: 1, unit: 'entries', window: null });
  const met = T.progress(target({ amount: 1 }), log, '2025');
  assert.deepEqual([met.done, met.met, met.remaining], [2, true, 0]);
});

test('acres: summed over the matching entries and rounded', () => {
  const t = target({ practice: 'Habitat Control', unit: 'acres', amount: 40 });
  const log = [habitat('2025-01-01', '0.1'), habitat('2025-02-01', 0.2), habitat('2025-03-01', '12.204'),
    habitat('2025-04-01', ''), habitat('2024-04-01', 100),
    { type: 'Purchase', 'pu-practice': 'Habitat Control', datetime: '2025-04-01', 'hc-acres': 9 }];
  const p = T.progress(t, log, 2025);
  assert.deepEqual([p.done, p.remaining, p.met], [12.5, 27.5, false]);
  assert.equal(T.progress({ ...t, amount: 0.3 }, log.slice(0, 2), 2025).met, true);
});

test('months: distinct calendar months with an entry', () => {
  const log = ['2025-01-01', '2025-01-31', '2025-03-05', '2025-12-01', '2024-06-01', '2025', '2025-13-01'].map((d) => census(d));
  const p = T.progress(target({ unit: 'months', amount: 3 }), log, 2025);
  assert.deepEqual([p.done, p.met], [3, true]);
});

test('a window counts both its end days and nothing outside', () => {
  const log = ['2025-07-31', '2025-08-01', '2025-10-15T21:30', '2025-10-16', '2024-09-01', '2025-09'].map((d) => census(d));
  assert.equal(T.progress(target(AUTUMN), log, 2025).done, 2);
  assert.equal(T.progress(target({ ...AUTUMN, unit: 'months' }), log, 2025).done, 2);
});

test('window dates for a year, leap day included', () => {
  assert.equal(T.windowFor(target(), 2025), null);
  assert.equal(T.windowFor(target({ windowStart: '08-01' }), 2025), null);
  assert.deepEqual(T.windowFor(target(AUTUMN), '2025'), { start: '2025-08-01', end: '2025-10-15' });
  const leap = target({ windowStart: '02-01', windowEnd: '02-29' });
  assert.equal(T.windowFor(leap, 2024).end, '2024-02-29');
  assert.equal(T.windowFor(leap, 2025).end, '2025-02-28');
});

test('window state around today', () => {
  const at = (today, year = 2025) => {
    const w = T.progress(target(AUTUMN), [], year, today).window;
    return [w.state, w.daysToOpen, w.daysToClose];
  };
  assert.deepEqual(at('2025-07-31'), ['upcoming', 1, 76]);
  assert.deepEqual(at('2025-08-01'), ['open', 0, 75]);
  assert.deepEqual(at('2025-10-15'), ['open', 0, 0]);
  assert.deepEqual(at(new Date(2025, 9, 15, 23, 30)), ['open', 0, 0], 'a Date is its local day');
  assert.deepEqual(at('2025-10-16'), ['closed', 0, 0]);
  assert.equal(at('2025-09-01', 2024)[0], 'closed');
  assert.equal(at('2025-09-01', 2026)[0], 'upcoming');
  assert.equal(at(undefined, 2000)[0], 'closed', 'defaults to now');
});

test('a target applies from its since year on', () => {
  assert.deepEqual([2023, 2024, '2025'].map((y) => T.appliesTo(target({ since: 2024 }), y)), [false, true, true]);
  assert.equal(T.appliesTo(target({ since: undefined }), 2025), false);
});

test('summary reads as a short phrase', () => {
  const say = (over, log) => T.summary(target(over), T.progress(target(over), log, 2025));
  assert.equal(say({}, [census('2025-01-01'), census('2025-01-02')]), '2 of 3 entries');
  assert.equal(say({ amount: 1 }, []), '0 of 1 entry');
  assert.equal(say({ practice: 'Habitat Control', unit: 'acres', amount: 40 }, [habitat('2025-01-01', 12.5)]), '12.5 of 40 acres');
  assert.equal(say({ unit: 'months', amount: 12 }, []), '0 of 12 months');
});

// ── Practice status and the calendar ──

test('practice status', () => {
  const counts = target({ entryType: 'Census', amount: 1 });
  const harvest = target({ id: 't2', entryType: 'Harvest', amount: 1 });
  const status = (targets, log, year = 2025) => T.practiceStatus(targets, log, year, 'Census');
  const log = [census('2025-01-01')];
  assert.deepEqual(status([], log), { total: 0, met: 0, state: 'no-targets' });
  assert.deepEqual(status([target({ practice: 'Habitat Control' }), target({ since: 2026 })], log), { total: 0, met: 0, state: 'no-targets' });
  assert.deepEqual(status([counts, harvest], []), { total: 2, met: 0, state: 'not-started' });
  assert.deepEqual(status([counts, harvest], log), { total: 2, met: 1, state: 'started' });
  assert.deepEqual(status([harvest], log), { total: 1, met: 0, state: 'started' }, 'evidence need not match a target');
  assert.deepEqual(status([counts], log), { total: 1, met: 1, state: 'met' });
  assert.deepEqual(status([counts], log, 2026), { total: 1, met: 0, state: 'not-started' });
});

test('year summary: the plan\'s practices are tracked, or all seven without one', () => {
  const log = [census('2025-01-01'), habitat('2025-02-01'), habitat('2025-03-01'), census('2024-01-01')];
  const s = T.yearSummary([], log, 2025, ['Supplemental Water', 'Fishing', 'Census']);
  assert.deepEqual(s.tracked, ['Census', 'Supplemental Water'], 'in the usual order, known names only');
  assert.deepEqual([s.done, s.usesTargets], [1, false], 'work outside the plan is not counted');
  assert.deepEqual(Object.keys(s.practices), PRACTICES);
  assert.deepEqual(s.practices['Habitat Control'], { entries: 2, status: null, complete: true });
  assert.deepEqual(s.practices['Supplemental Water'], { entries: 0, status: null, complete: false });
  for (const plan of [undefined, null, [], ['Fishing']]) {
    const all = T.yearSummary([], log, '2025', plan);
    assert.deepEqual([all.tracked, all.done], [PRACTICES, 2]);
  }
});

test('year summary: a tracked practice with targets is complete only when all are met', () => {
  const log = [census('2025-01-01'), habitat('2025-02-01')];
  const summary = (targets, plan = ['Census']) => T.yearSummary(targets, log, 2025, plan, '2025-06-01');
  const met = target({ amount: 1 });
  assert.deepEqual(summary([met]).practices.Census,
    { entries: 1, status: { total: 1, met: 1, state: 'met' }, complete: true });
  const some = summary([met, target({ id: 't2' })]);
  assert.deepEqual(some.practices.Census, { entries: 1, status: { total: 2, met: 1, state: 'started' }, complete: false });
  assert.deepEqual([some.done, some.usesTargets], [0, true]);
  const water = summary([target({ practice: 'Supplemental Water' })], []);
  assert.equal(water.practices['Supplemental Water'].status.state, 'not-started');
  assert.deepEqual([water.done, water.usesTargets], [2, true]);
});

test('year summary: targets for later years or untracked practices take no part', () => {
  const log = [census('2025-01-01'), habitat('2025-02-01')];
  const s = T.yearSummary([target({ since: 2026 }), target({ practice: 'Habitat Control' })], log, 2025, ['Census']);
  assert.deepEqual([s.done, s.usesTargets], [1, false]);
  assert.deepEqual(s.practices['Habitat Control'], { entries: 1, status: null, complete: true });
});

test('year summary tolerates a failed targets read and malformed input', () => {
  const log = [census('2025-01-01')];
  for (const targets of [null, undefined, 'x', {}, [null, 5, {}]]) {
    const s = T.yearSummary(targets, log, 2025, ['Census']);
    assert.deepEqual([s.done, s.usesTargets, s.practices.Census.status], [1, false, null]);
  }
  for (const bad of [undefined, null, 'x', {}, [null, {}, { type: 'Census', datetime: 5 }]]) {
    assert.equal(T.yearSummary([target()], bad, 2025, 'Census').done, 0);
  }
});

test('the calendar lists unmet targets whose window has not closed, by start', () => {
  const targets = [
    target({ id: 'later', windowStart: '11-01', windowEnd: '11-30' }),
    target({ id: 'open', ...AUTUMN }),
    target({ id: 'met', ...AUTUMN, amount: 1 }),
    target({ id: 'closed', windowStart: '01-01', windowEnd: '09-30' }),
    target({ id: 'no window' }),
    target({ id: 'next year', ...AUTUMN, since: 2026 })
  ];
  const items = T.calendarItems(targets, [census('2025-09-01')], '2025-10-01');
  assert.deepEqual(items.map((i) => i.targetId), ['open', 'later']);
  assert.deepEqual(items[0], {
    key: 'target|open|2025', targetId: 'open', practice: 'Census', label: 'Counts',
    start: '2025-08-01', end: '2025-10-15', state: 'open', daysToClose: 14, closingSoon: true,
    summary: '1 of 3 entries'
  });
  assert.deepEqual([items[1].state, items[1].closingSoon], ['upcoming', false]);
});

test('closing soon means 14 days left or fewer, once open', () => {
  const soon = (today, over) => T.calendarItems([target({ ...AUTUMN, ...over })], [], today)[0].closingSoon;
  assert.deepEqual([soon('2025-09-30'), soon('2025-10-01'), soon('2025-10-15')], [false, true, true]);
  assert.equal(soon('2025-09-30', { windowStart: '10-01', windowEnd: '10-05' }), false, 'not open yet');
});

test('malformed input is tolerated', () => {
  const junk = [null, undefined, 5, 'x', {}, { type: 'Census' }, { type: 'Census', datetime: 5 }];
  for (const log of [undefined, null, 'x', {}, junk]) {
    for (const unit of T.UNITS) assert.equal(T.progress(target({ unit, ...AUTUMN }), log, 2025).done, 0);
    assert.equal(T.practiceStatus([target()], log, 2025, 'Census').state, 'not-started');
    assert.equal(T.calendarItems([target(AUTUMN)], log, '2025-09-01').length, 1);
  }
  for (const targets of [undefined, null, 'x', junk]) {
    assert.deepEqual(T.calendarItems(targets, [], '2025-09-01'), []);
    assert.equal(T.practiceStatus(targets, [], 2025, 'Census').state, 'no-targets');
  }
  const p = T.progress(null, [census('2025-01-01')], 2025);
  assert.deepEqual([p.done, p.met, p.remaining], [0, false, 0]);
  assert.equal(T.matches(null, census('2025-01-01')), false);
  assert.equal(T.practiceStatus([target()], [], 2025, 'Fishing').state, 'no-targets');
});

// ── Targets that could never be met ──

test('a target that could never be met is refused', () => {
  const acres = { practice: 'Habitat Control', unit: 'acres', amount: 40 };
  assert.match(T.validate(target({ ...acres, entryType: 'Purchase' })), /Purchases don.t record acres/);
  assert.equal(T.validate(target({ ...acres, entryType: 'Habitat Control' })), '');
  assert.equal(T.validate(target({ ...acres, entryType: '' })), '');

  const months = { unit: 'months', ...AUTUMN };
  assert.match(T.validate(target({ ...months, amount: 4 })), /covers only 3 months/);
  assert.equal(T.validate(target({ ...months, amount: 3 })), '');
  assert.match(T.validate(target({ unit: 'months', amount: 2, windowStart: '08-01', windowEnd: '08-31' })),
    /covers only 1 month,/);
  assert.equal(T.validate(target({ unit: 'months', amount: 12 })), '');
});

test('an acres amount is held to the two decimals progress is measured in', () => {
  const t = { ...target({ practice: 'Habitat Control', unit: 'acres' }), ...T.normalize(
    target({ practice: 'Habitat Control', unit: 'acres', amount: '12.344' })) };
  assert.equal(t.amount, 12.34);
  assert.equal(T.progress(t, [habitat('2026-03-01T09:00', '12.344')], 2026, '2026-06-01').met, true);
  assert.equal(T.normalize(target({ amount: '2.5' })).amount, 2.5); // other units are left for validate to refuse
});
