// What "Check this report" finds, and what it leaves alone.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const practices = require('../public/practices.js');
const { check, SCOPE_NOTE } = require('../public/report-check.js');
const { createBrowser, plain } = require('./harness');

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

test('without an Activity Log only the form is checked', async () => {
  for (const log of [undefined, null, { error: 'x' }]) {
    assert.deepEqual(run({ ...(await clean()), log }), []);
    assert.deepEqual(ids({ ...(await blank()), log }), ['owner-missing', 'too-few-practices']);
  }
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
