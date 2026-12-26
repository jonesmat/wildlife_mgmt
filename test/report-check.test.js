// What "Check this report" finds, and what it leaves alone.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const practices = require('../public/practices.js');
const { check, partLabel, SCOPE_NOTE } = require('../public/report-check.js');
const ReportMap = require('../public/report-map.js');
const { PUBLIC, createBrowser, plain } = require('./harness');

const { PRACTICES, PRACTICE_PLAN_KEYS } = practices;
const PART4 = {
  'Habitat Control': ['habitatControl', 'habitat'], 'Erosion Control': ['erosionControl', 'erosion'],
  'Predator Control': ['predatorControl', 'predator'], 'Census': ['census', 'census'],
  'Supplemental Water': ['supplementalWater', 'water'], 'Supplemental Food': ['supplementalFood', 'food'],
  'Supplemental Shelter': ['supplementalShelter', 'shelter']
};
const TICKED = ['Habitat Control', 'Census', 'Supplemental Water'];
const YEAR = '2025';

const run = (input) => check({ practices, year: YEAR, ...input });
const ids = (input) => run(input).map((f) => f.id);
const find = (input, id) => run(input).find((f) => f.id === id);

// What the app itself holds: a new user's data, and the Part IV form's markup.
const app = (async () => {
  const browser = await createBrowser({ scripts: ['store.js', 'activities-form.js'] });
  const data = (await browser.api('GET', '/api/data')).body;
  return { data, form: browser.run("getActivitiesHTML('')") };
})();

// A report as reports.html creates it from an untouched plan.
async function blank() {
  const { data } = await app;
  const report = plain(data.activities);
  report.qualifyingActivities = plain(data.plan.qualifyingActivities);
  report.association = plain(data.plan.association);
  return { report, plan: plain(data.plan), log: [] };
}

function tick(qa, ...names) {
  for (const p of names) qa[PRACTICE_PLAN_KEYS[p]] = true;
}

// Three practices ticked, described and logged with photos; nothing to find.
async function clean() {
  const input = await blank();
  Object.assign(input.plan.owner, {
    name: 'Pat Doe', address: '1 Ranch Rd', cityStateZip: 'Mason, TX 76856', majorityCounty: 'Mason', accountNumber: 'R1'
  });
  tick(input.plan.qualifyingActivities, ...TICKED);
  tick(input.report.qualifyingActivities, ...TICKED);
  input.report.habitatControl.brushManagement = true;
  input.report.census.spotlightCounts = true;
  input.report.supplementalWater.facilityInfo = '2 guzzlers';
  input.log = TICKED.map((type, i) => ({ id: 'e' + i, type, datetime: '2025-0' + (i + 1) + '-01T08:00', photos: ['p.jpg'] }));
  return input;
}

// The answers of one Part IV section as collectForm() stores them when every
// box is clear and every field empty. `radio` is the answer given to its
// Yes/No questions; undefined leaves them unanswered, and so unstored.
async function collected(key, radio) {
  const out = {};
  for (const tag of (await app).form.match(/<(?:input|textarea|select)\b[^>]*>/g)) {
    const [, section, field] = /data-path="([^."]+)\.([^"]+)"/.exec(tag);
    if (section !== key) continue;
    if (tag.includes('type="checkbox"')) out[field] = false;
    else if (!tag.includes('type="radio"')) out[field] = '';
    else if (radio !== undefined && tag.includes('value="' + radio + '"')) out[field] = radio;
  }
  return out;
}

test('a complete report has no findings', async () => {
  const input = await clean();
  assert.deepEqual(run(input), []);
  assert.deepEqual(run({ ...input, year: 2025 }), []);
  assert.match(SCOPE_NOTE, /paperwork/);
});

test('missing owner fields give one finding that lists them', async () => {
  const input = await clean();
  input.plan.owner.address = '  ';
  input.plan.owner.accountNumber = '';
  const found = run(input);
  assert.deepEqual(found, [{
    id: 'owner-missing', group: 'form', level: 'problem',
    text: 'Part I is missing your mailing address and account number. Owner information comes from your management plan.',
    target: { type: 'link', href: '/plan', label: 'Open the plan' }
  }]);
  for (const f of ['name', 'cityStateZip', 'majorityCounty']) {
    const one = await clean();
    delete one.plan.owner[f];
    assert.deepEqual(ids(one), ['owner-missing'], f);
  }
});

test('owner fields the form can do without are not asked for', async () => {
  const input = await clean();
  Object.assign(input.plan.owner, { phone: '', tractName: '', additionalCounties: '' });
  assert.deepEqual(run(input), []);
});

test('fewer than three practices ticked is a problem, exactly three is not', async () => {
  const input = await clean();
  input.plan.qualifyingActivities = {};
  input.report.qualifyingActivities.censusCountsPopulation = false;
  const f = find(input, 'too-few-practices');
  assert.equal(f.text, 'Only 2 practices are ticked in Part II. At least three are needed.');
  assert.deepEqual([f.group, f.level, f.target], ['form', 'problem', { type: 'section', id: 'qualifying' }]);
  input.report.qualifyingActivities.habitatControl = false;
  assert.match(find(input, 'too-few-practices').text, /^Only 1 practice is ticked/);
  input.report.qualifyingActivities = {};
  assert.match(find(input, 'too-few-practices').text, /^No practices are ticked/);
  assert.ok(!ids(await clean()).includes('too-few-practices'));
});

test('a ticked practice with an untouched Part IV section is a problem, for every practice', async () => {
  const input = await blank();
  tick(input.report.qualifyingActivities, ...PRACTICES);
  const { form } = await app;
  for (const p of PRACTICES) {
    const [key, sectionId] = PART4[p];
    const id = 'part4-empty:' + p;
    assert.ok(input.report[key] && form.includes('id="' + sectionId + '"'), p);
    const f = find(input, id);
    assert.deepEqual([f.group, f.level, f.practice, f.target], ['form', 'problem', p, { type: 'section', id: sectionId }]);

    const unanswered = await collected(key);
    assert.ok(Object.keys(unanswered).length > 5, p);
    const empties = [undefined, null, {}, unanswered, await collected(key, 'false'), { ...input.report[key], ...unanswered }];
    for (const empty of empties) {
      assert.ok(ids({ ...input, report: { ...input.report, [key]: empty } }).includes(id), p);
    }
    // One answer to any one question is enough.
    for (const [field, value] of Object.entries(unanswered)) {
      const answered = { ...unanswered, [field]: value === false ? true : 'x' };
      assert.ok(!ids({ ...input, report: { ...input.report, [key]: answered } }).includes(id), p + ' ' + field);
    }
  }
});

test('Part IV answers are recognised whatever their type, and only for ticked practices', async () => {
  const input = await clean();
  const empty = (value) => {
    input.report.habitatControl = value;
    return ids(input).includes('part4-empty:Habitat Control');
  };
  for (const v of [{ a: 0 }, { a: NaN }, { a: '  ' }, { a: 'false' }, { a: [], b: {} }, { a: { b: [false, ''] } }]) {
    assert.equal(empty(v), true, JSON.stringify(v));
  }
  for (const v of [{ a: 4 }, { a: 'true' }, { a: 'hilf' }, { a: { b: ['x'] } }]) assert.equal(empty(v), false, JSON.stringify(v));
  input.report.erosionControl = {};
  assert.deepEqual(ids(input), []);
});

test('a ticked practice with no entries that year is a problem', async () => {
  const input = await clean();
  input.log[0].datetime = '2024-01-01T08:00';
  assert.deepEqual(run(input), [{
    id: 'no-entries:Habitat Control', group: 'evidence', level: 'problem', practice: 'Habitat Control',
    text: '“Habitat control” is ticked, but the Activity Log has nothing for it in 2025.',
    target: { type: 'link', href: '/activity#log-Habitat%20Control', label: 'Add an entry' }
  }]);
  input.log[0].datetime = '2025-12-31T23:59';
  assert.deepEqual(run(input), []);
  input.log.splice(1, 1);
  assert.equal(find(input, 'no-entries:Census').target.href, '/activity#log-Census');
});

test('an empty Part IV section and a missing entry are both reported', async () => {
  const input = await clean();
  input.report.habitatControl = {};
  input.log.shift();
  assert.deepEqual(ids(input), ['part4-empty:Habitat Control', 'no-entries:Habitat Control']);
});

test('a ticked practice with every entry excluded is a problem, with one left in it is not', async () => {
  const input = await clean();
  input.log.push({ ...input.log[0], id: 'e9' });
  input.report.excludedLogIds = ['e0', 'e9', 'gone'];
  assert.deepEqual(ids(input), ['all-excluded:Habitat Control', 'excluded-entries']);
  const f = find(input, 'all-excluded:Habitat Control');
  assert.match(f.text, /all 2 of its 2025 log entries are excluded/);
  assert.deepEqual([f.group, f.level, f.target], ['evidence', 'problem', { type: 'section', id: 'logEntries' }]);
  input.report.excludedLogIds = ['e0'];
  assert.deepEqual(ids(input), ['excluded-entries']);
});

test('a planned practice neither ticked nor logged is a problem', async () => {
  const input = await clean();
  tick(input.plan.qualifyingActivities, 'Supplemental Shelter');
  const [f, ...rest] = run(input);
  assert.deepEqual(rest, []);
  assert.equal(f.id, 'plan-not-done:Supplemental Shelter');
  assert.deepEqual([f.group, f.level, f.target], ['evidence', 'problem',
    { type: 'link', href: '/activity#log-Supplemental%20Shelter', label: 'Add an entry' }]);
});

test('a planned practice that is logged but not ticked is only a note', async () => {
  const input = await clean();
  tick(input.plan.qualifyingActivities, 'Supplemental Shelter');
  input.log.push({ id: 's', type: 'Supplemental Shelter', datetime: '2025-05-01' });
  const [f, ...rest] = run(input);
  assert.deepEqual(rest, []);
  assert.deepEqual([f.id, f.group, f.level, f.target],
    ['plan-not-ticked:Supplemental Shelter', 'evidence', 'note', { type: 'section', id: 'qualifying' }]);
  assert.match(f.text, /has 1 entry .*Update from Activity Log/);
  // Not in the plan: nothing to say.
  input.plan.qualifyingActivities.supplementalShelter = false;
  assert.deepEqual(run(input), []);
});

test('a practice whose included entries have no photo gets a note', async () => {
  const input = await clean();
  input.log[0].photos = [];
  const [f, ...rest] = run(input);
  assert.deepEqual(rest, []);
  assert.deepEqual([f.id, f.level, f.target],
    ['no-photos:Habitat Control', 'note', { type: 'link', href: '/activity', label: 'Open the Activity Log' }]);
  // A photo on any one entry is enough, unless that entry is excluded.
  input.log.push({ id: 'e9', type: 'Habitat Control', datetime: '2025-08-01', photos: ['x.jpg'] });
  assert.deepEqual(run(input), []);
  input.report.excludedLogIds = ['e9'];
  assert.deepEqual(ids(input), ['no-photos:Habitat Control', 'excluded-entries']);
});

test('census backed by harvest records alone gets a note', async () => {
  const input = await clean();
  const other = (type, more) => ({ id: type, type, datetime: '2025-11-01', photos: ['p.jpg'], ...more });
  const count = input.log[1];
  const water = input.log[2];
  const set = (...entries) => { input.log = [input.log[0], water, ...entries]; };
  const purchase = other('Purchase', { 'pu-practice': 'Census' });

  set(other('Harvest'));
  const [f, ...rest] = run(input);
  assert.deepEqual(rest, []);
  assert.deepEqual([f.id, f.level, f.practice, f.target],
    ['census-harvest-only', 'note', 'Census', { type: 'link', href: '/activity#log-Census', label: 'Add a Census entry' }]);
  set(other('Harvest'), purchase);
  assert.match(find(input, 'census-harvest-only').text, /only harvest records and purchases/);

  set(other('Harvest'), count);
  assert.deepEqual(run(input), []);
  set(other('Harvest'), other('Activity', { 'ac-category': 'Census' }));
  assert.deepEqual(run(input), [], 'a legacy census entry is a census record');
  set(purchase);
  assert.deepEqual(run(input), [], 'no harvest record to talk about');

  // Only what is included in the report counts.
  set(other('Harvest'), count);
  input.report.excludedLogIds = [count.id];
  assert.deepEqual(ids(input), ['census-harvest-only', 'excluded-entries']);
});

test('excluded entries are counted once, whatever their type, for this year only', async () => {
  const input = await clean();
  input.log.push({ id: 's1', type: 'Sighting', datetime: '2025-05-01' }, { id: 's2', type: 'General', datetime: '2025-05-02' },
    { id: 'old', type: 'Sighting', datetime: '2024-05-01' });
  input.report.excludedLogIds = ['old', 'gone'];
  assert.deepEqual(run(input), []);
  input.report.excludedLogIds = ['s1', 's2', 'old'];
  const [f, ...rest] = run(input);
  assert.deepEqual(rest, []);
  assert.deepEqual([f.id, f.group, f.level, f.target], ['excluded-entries', 'evidence', 'note', { type: 'section', id: 'logEntries' }]);
  assert.match(f.text, /^2 of the 5 log entries for 2025 are excluded/);
});

test('quick photo entries still waiting for details are noted, unless excluded', async () => {
  const input = await clean();
  input.log.push({ id: 'q1', type: 'Sighting', datetime: '2025-05-01', quick: true },
    { id: 'q2', type: 'General', datetime: '2025-05-02', quick: true },
    { id: 'old', type: 'General', datetime: '2024-05-02', quick: true },
    { id: 'done', type: 'General', datetime: '2025-05-03', quick: false });
  let [f, ...rest] = run(input);
  assert.deepEqual(rest, []);
  assert.deepEqual([f.id, f.group, f.level, f.target],
    ['quick-entries', 'evidence', 'note', { type: 'link', href: '/activity?year=2025', label: 'Open the Activity Log' }]);
  assert.match(f.text, /^2 log entries in this report were saved as a quick photo entry and still need their details\./);
  input.report.excludedLogIds = ['q1'];
  assert.match(find(input, 'quick-entries').text, /^1 log entry in this report was saved as a quick photo entry and still needs its details\./);
  input.report.excludedLogIds = ['q1', 'q2'];
  assert.deepEqual(ids(input), ['excluded-entries']);
});

test('a practice with nothing to show gets no notes on top of its problem', async () => {
  const input = await clean();
  input.log = [{ id: 'h', type: 'Harvest', datetime: '2025-11-01' }];
  input.report.excludedLogIds = ['h'];
  assert.deepEqual(ids(input), ['no-entries:Habitat Control', 'no-entries:Supplemental Water', 'all-excluded:Census', 'excluded-entries']);
});

test('findings come form first, then problems before notes, in rule and practice order', async () => {
  const input = await blank();
  tick(input.report.qualifyingActivities, 'Supplemental Water', 'Census');
  tick(input.plan.qualifyingActivities, ...PRACTICES);
  input.log = [
    { id: 'h', type: 'Harvest', datetime: '2025-11-01' },
    { id: 'w', type: 'Supplemental Water', datetime: '2025-11-01' },
    { id: 'f', type: 'Supplemental Food', datetime: '2025-11-01' },
    { id: 'p', type: 'Predator Control', datetime: '2025-11-01' },
    { id: 'x', type: 'General', datetime: '2025-11-01' }
  ];
  input.report.excludedLogIds = ['w', 'x'];
  const found = run(input);
  assert.deepEqual(found.map((f) => f.id), [
    'owner-missing', 'too-few-practices', 'part4-empty:Census', 'part4-empty:Supplemental Water',
    'all-excluded:Supplemental Water',
    'plan-not-done:Habitat Control', 'plan-not-done:Erosion Control', 'plan-not-done:Supplemental Shelter',
    'plan-not-ticked:Predator Control', 'plan-not-ticked:Supplemental Food',
    'no-photos:Census', 'census-harvest-only', 'excluded-entries'
  ]);
  for (const f of found) assert.ok(f.text && f.target.type && !/undefined|null|NaN/.test(f.text), f.id);
});

test('every section a finding points at is on the page and has a name for its button', async () => {
  const page = fs.readFileSync(path.join(PUBLIC, 'report.html'), 'utf8') + (await app).form;
  const onPage = [...page.matchAll(/<div class="section" id="([^"]+)"/g)].map((m) => m[1]);
  // Every practice ticked with Part IV empty, then every entry excluded
  const all = await blank();
  tick(all.report.qualifyingActivities, ...PRACTICES);
  const excluded = await clean();
  excluded.report.excludedLogIds = excluded.log.map((e) => e.id);
  const found = [all, excluded, await blank()].flatMap(run).filter((f) => f.target.type === 'section');
  const names = {};
  for (const f of found) {
    assert.ok(onPage.includes(f.target.id), f.target.id);
    names[f.target.id] = partLabel(f.target.id);
  }
  assert.deepEqual(names, {
    habitat: 'Part IV', erosion: 'Part IV', predator: 'Part IV', census: 'Part IV', water: 'Part IV', food: 'Part IV',
    shelter: 'Part IV', logEntries: 'log entries', qualifying: 'Part II'
  });
});

// ── Yearly targets ──

const target = (over) => ({
  id: 't1', practice: 'Census', label: 'Spotlight counts', amount: 3, unit: 'entries', entryType: '',
  surveyType: '', windowStart: '', windowEnd: '', since: 2025, ...over
});
const AUTUMN = { windowStart: '08-01', windowEnd: '10-15' };
const count = (id, datetime) => ({ id, type: 'Census', datetime, photos: ['p.jpg'] });

test('an unmet target is a problem, a met one is not', async () => {
  const input = await clean(); // one Census entry, 2025-02-01
  input.log.push(count('c2', '2025-09-01'), count('old', '2024-09-01'));
  input.targets = [target()];
  assert.deepEqual(run(input), [{
    id: 'target-not-met:t1', group: 'evidence', level: 'problem', practice: 'Census',
    text: 'Your target “Spotlight counts” for “Making census counts to determine population” is not met: 2 of 3 entries in 2025.',
    target: { type: 'link', href: '/activity#log-Census', label: 'Add an entry' }
  }]);
  assert.deepEqual(run({ ...input, year: 2025 }), run(input));
  input.log.push(count('c3', '2025-10-01'));
  assert.deepEqual(run(input), []);
});

test('the link opens the type of entry the target counts', async () => {
  const input = await clean();
  const href = (over) => find({ ...input, targets: [target(over)] }, 'target-not-met:t1').target.href;
  assert.equal(href({ entryType: 'Harvest' }), '/activity#log-Harvest');
  assert.equal(href({ practice: 'Habitat Control', entryType: 'Purchase' }), '/activity#log-Purchase');
  assert.equal(href({ practice: 'Habitat Control', unit: 'acres', amount: 40 }), '/activity#log-Habitat%20Control');
});

test('a target with a window counts only entries inside it, and says when it is', async () => {
  const input = await clean();
  input.log.push(count('c2', '2025-08-01'), count('c3', '2025-10-16'));
  const text = (over) => find({ ...input, targets: [target({ ...AUTUMN, ...over })] }, 'target-not-met:t1').text;
  assert.match(text({ amount: 2 }), /is not met: 1 of 2 entries between Aug 1 and Oct 15, 2025\.$/);
  assert.match(text({ windowStart: '10-15' }), /0 of 3 entries on Oct 15, 2025\.$/);
  assert.match(text({ windowStart: '02-01', windowEnd: '02-29' }), /between Feb 1 and Feb 28, 2025\.$/);
  assert.deepEqual(run({ ...input, targets: [target({ ...AUTUMN, amount: 1 })] }), []);
});

test('a target unmet only because entries are excluded points at the log entries', async () => {
  const input = await clean();
  input.log.push(count('c2', '2025-09-01'), count('c3', '2025-09-08'));
  input.report.excludedLogIds = ['c3'];
  input.targets = [target()];
  assert.deepEqual(ids(input), ['target-not-met:t1', 'excluded-entries']);
  assert.deepEqual(run(input)[0], {
    id: 'target-not-met:t1', group: 'evidence', level: 'problem', practice: 'Census',
    text: 'Your target “Spotlight counts” for “Making census counts to determine population” is met in the Activity Log ' +
      'but not in this report, because of log entries excluded from it: 2 of 3 entries in 2025.',
    target: { type: 'section', id: 'logEntries' }
  });
  input.targets = [target({ ...AUTUMN, amount: 2 })];
  assert.match(run(input)[0].text, /excluded from it: 1 of 2 entries between Aug 1 and Oct 15, 2025\.$/);
  // Including it would not be enough: an entry is what is missing.
  input.targets = [target({ amount: 4 })];
  assert.match(run(input)[0].text, /is not met: 2 of 4 entries/);
  assert.equal(run(input)[0].target.type, 'link');
});

test('only targets in force that year, for a practice ticked or planned, are checked', async () => {
  const input = await clean();
  assert.deepEqual(run({ ...input, targets: [target({ since: 2026 })] }), []);
  assert.deepEqual(ids({ ...input, targets: [target({ since: 2020 })] }), ['target-not-met:t1']);

  input.log.push({ id: 's', type: 'Supplemental Shelter', datetime: '2025-05-01', photos: ['p.jpg'] });
  input.targets = [target({ practice: 'Supplemental Shelter' })];
  assert.deepEqual(run(input), []);
  tick(input.plan.qualifyingActivities, 'Supplemental Shelter');
  assert.deepEqual(ids(input), ['target-not-met:t1', 'plan-not-ticked:Supplemental Shelter']);
  input.plan.qualifyingActivities = {};
  tick(input.report.qualifyingActivities, 'Supplemental Shelter');
  assert.ok(ids(input).includes('target-not-met:t1'));
});

test('a practice with nothing to show is not reported again for its targets', async () => {
  const input = await clean();
  tick(input.plan.qualifyingActivities, 'Supplemental Shelter');
  input.log.shift();
  input.report.excludedLogIds = ['e1'];
  input.targets = ['Habitat Control', 'Census', 'Supplemental Shelter'].map((practice) => target({ id: practice, practice }));
  input.targets.push(target({ id: 'met if included', amount: 1 }));
  assert.deepEqual(ids(input), ['no-entries:Habitat Control', 'all-excluded:Census', 'plan-not-done:Supplemental Shelter', 'excluded-entries']);
});

test('unmet targets come after the other evidence problems and before the notes, in practice order', async () => {
  const input = await clean();
  tick(input.plan.qualifyingActivities, 'Supplemental Shelter');
  input.log[0].photos = [];
  input.targets = [
    target({ id: 'w', practice: 'Supplemental Water' }), target({ id: 'c1' }),
    target({ id: 'h', practice: 'Habitat Control' }), target({ id: 'c2' })
  ];
  assert.deepEqual(ids(input), ['plan-not-done:Supplemental Shelter',
    'target-not-met:h', 'target-not-met:c1', 'target-not-met:c2', 'target-not-met:w', 'no-photos:Habitat Control']);
});

test('malformed targets are ignored', async () => {
  const input = await clean();
  input.targets = [null, undefined, 5, 'x', {}, target({ practice: 'Fishing' }), target({ since: undefined }),
    target({ since: null }), target({ amount: undefined }), target({ amount: 'x' }), target({ unit: 'counts' })];
  assert.deepEqual(run(input), []);
  input.targets.push(target());
  assert.deepEqual(ids(input), ['target-not-met:t1']);
});

test('without a list of targets, or a log, the findings are as they were', async () => {
  const input = await clean();
  input.log[0].photos = [];
  for (const targets of [undefined, null, { error: 'x' }, []]) {
    assert.deepEqual(run({ ...input, targets }), run(input));
  }
  assert.deepEqual(ids(input), ['no-photos:Habitat Control']);
  assert.deepEqual(run({ ...input, log: null, targets: [target()] }), []);
});

test('targets.js is found on the page, and the rule is skipped when it is not there', async () => {
  const input = JSON.stringify({ ...(await clean()), year: YEAR, targets: [target()] });
  for (const [scripts, expected] of [[['targets.js'], ['target-not-met:t1']], [[], []]]) {
    const browser = await createBrowser({ scripts: ['report-check.js', 'practices.js', ...scripts] });
    assert.deepEqual(plain(browser.run('ReportCheck.check(' + input + ').map(function(f) { return f.id; })')), expected);
  }
});

test('without an Activity Log only the form is checked', async () => {
  for (const log of [undefined, null, { error: 'x' }]) {
    assert.deepEqual(run({ ...(await clean()), log }), []);
    assert.deepEqual(ids({ ...(await blank()), log }), ['owner-missing', 'too-few-practices']);
  }
});

test('a ticked map that would be left out is a note, and says why', async () => {
  const input = await clean();
  const image = { id: 'a', filename: 'a.jpg' };
  const data = { log: input.log, propertyImages: [] };
  const withMap = () => ({ ...input, map: ReportMap.forReport(data, input.report, YEAR) });
  assert.deepEqual(run(withMap()), [], 'not ticked');
  input.report.overviewMap = true;
  assert.deepEqual(run(withMap()), [{
    id: 'map-left-out', group: 'evidence', level: 'note',
    text: 'The map of the year’s activity is ticked in Part V, but it will be left out of the PDF: the property has no image. Add one in Settings.',
    target: { type: 'section', id: 'supplemental' }
  }]);
  data.propertyImages = [image];
  assert.match(find(withMap(), 'map-left-out').text, /left out of the PDF: no log entry in this report has a location\.$/);
  input.log[0].loc = { img: 'a', x: 0.5, y: 0.5 };
  assert.deepEqual(run(withMap()), [], 'it prints');
  input.report.overviewMap = false;
  data.propertyImages = [];
  assert.deepEqual(run(withMap()), []);
  assert.equal(partLabel('supplemental'), 'Part V');
});

test('without the map summary the map is not checked', async () => {
  const input = await clean();
  input.report.overviewMap = true;
  for (const map of [undefined, null, {}, 'x', { reason: '' }]) assert.deepEqual(run({ ...input, map }), []);
});

test('the map note points at the section that holds its tick box', () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'report.html'), 'utf8');
  const section = html.split('<div class="section" id="supplemental">')[1].split('<div class="section"')[0];
  assert.match(section, /<input type="checkbox"[^>]* data-path="overviewMap"/);
  assert.equal(html.split('data-path="overviewMap"').length, 2);
});

test('malformed input does not throw', async () => {
  const bare = ['owner-missing', 'too-few-practices'];
  assert.deepEqual(ids({}), bare);
  assert.deepEqual(ids({ report: null, plan: null, log: [], year: undefined }), bare);
  assert.deepEqual(ids({ report: { qualifyingActivities: null, excludedLogIds: 'x' }, plan: { owner: null }, log: [null] }), bare);
  const input = await clean();
  input.log.push(null, undefined, {}, { type: 'Census' }, { datetime: 5 });
  input.report.excludedLogIds = null;
  assert.deepEqual(run(input), []);
});

test('practices.js is found on the page when it is not passed in', async () => {
  const browser = await createBrowser({ scripts: ['report-check.js', 'practices.js'] });
  assert.deepEqual(plain(browser.run('ReportCheck.check({ log: [], year: "2025" }).map(function(f) { return f.id; })')),
    ['owner-missing', 'too-few-practices']);
});
