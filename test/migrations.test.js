// Data stored by older versions of the app, as a read returns it today.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBrowser } = require('./harness');

async function migrated(data) {
  const b = await createBrowser({ data });
  const { ok, body } = await b.api('GET', '/api/data');
  assert.equal(ok, true);
  return body;
}

async function migratedEntry(entry) {
  return (await migrated({ log: [entry] })).log[0];
}

// ── Missing sections ──

test('data from before the newer sections existed gets each of them', async () => {
  const plan = { goals: 'Keep quail' };
  const { settings, ...rest } = await migrated({ plan });
  assert.deepEqual(rest, {
    plan, log: [], propertyImages: [], routes: [], bucks: [], censusCampaigns: [], assets: [],
    pois: [], reminders: [], customEvents: [], targets: [], reportsMeta: {}
  });
  assert.deepEqual(settings, { photoQuality: 'balanced' });
});

test('sections that already exist are left as they are', async () => {
  const data = { plan: {}, activities: {}, reports: { 2024: { goals: 'x' } }, reportsMeta: { 2024: { updatedAt: 'u' } } };
  for (const k of ['log', 'propertyImages', 'routes', 'bucks', 'censusCampaigns', 'assets', 'pois', 'reminders', 'customEvents', 'targets']) {
    data[k] = [{ id: '1', name: k }];
  }
  data.settings = { photoQuality: 'high' };
  assert.deepEqual(await migrated(data), data);
});

test('a damaged targets section is repaired', async () => {
  for (const targets of [null, 'x', 5, { a: 1 }]) assert.deepEqual((await migrated({ targets })).targets, []);
  assert.deepEqual((await migrated({ targets: [null, 'x', 5, [1], { id: '1' }] })).targets, [{ id: '1' }]);
});

test('a damaged calibration is dropped from its image, a sound one is left alone', async () => {
  const geo = { aspect: 1.6, points: [{ id: '1', x: 5 }] };
  const images = [null, 'x', 5, [], {}, { points: {} }].map((bad, i) => ({ id: String(i), geo: bad }));
  assert.deepEqual((await migrated({ propertyImages: [...images, null, { id: 'ok', geo }] })).propertyImages,
    [...images.map(({ id }) => ({ id })), null, { id: 'ok', geo }]);
});

test('settings without a photo quality get the default and keep the rest', async () => {
  assert.deepEqual((await migrated({ settings: { theme: 'dark' } })).settings,
    { theme: 'dark', photoQuality: 'balanced' });
});

// ── Legacy "Activity" entries ──

for (const [practice, acresField, notesField] of [
  ['Habitat Control', 'hc-acres', 'hc-notes'],
  ['Erosion Control', 'ec-acres', 'ec-notes'],
  ['Supplemental Food', 'sf-acres', 'sf-notes'],
  ['Supplemental Shelter', 'ss-acres', 'ss-notes']
]) {
  test('a legacy ' + practice + ' activity becomes its own type', async () => {
    assert.deepEqual(
      await migratedEntry({ id: '1', type: 'Activity', datetime: '2024-02-01', 'ac-category': practice,
        'ac-name': 'North side', 'ac-acres': '12', 'ac-notes': 'Went well' }),
      { id: '1', type: practice, datetime: '2024-02-01', [acresField]: '12', [notesField]: 'North side — Went well' });
  });
}

test('a legacy Supplemental Water activity keeps its acres in the notes', async () => {
  assert.deepEqual(
    await migratedEntry({ type: 'Activity', 'ac-category': 'Supplemental Water',
      'ac-name': 'Trough', 'ac-acres': '3', 'ac-notes': 'Filled' }),
    { type: 'Supplemental Water', 'sw-notes': 'Trough — 3 acres — Filled' });
});

for (const [category, notesField] of [['Predator Control', 'pc-notes'], ['Census', 'ce-notes']]) {
  test('a legacy ' + category + ' activity keeps everything in its notes', async () => {
    const legacy = { type: 'Activity', 'ac-category': category, 'ac-name': 'Spring', 'ac-acres': '40', 'ac-notes': 'Two nights' };
    assert.deepEqual(await migratedEntry(legacy),
      { type: category, [notesField]: 'Spring — 40 acres — Two nights' });
    assert.deepEqual(await migratedEntry({ ...legacy, [notesField]: 'Existing' }),
      { type: category, [notesField]: 'Spring — 40 acres — Two nights\nExisting' });
    assert.deepEqual(await migratedEntry({ type: 'Activity', 'ac-category': category }), { type: category });
  });
}

test('a legacy activity with no usable category is kept as a General note', async () => {
  for (const category of [undefined, '', 'Something Else']) {
    const legacy = { type: 'Activity', 'ac-name': 'Fence', 'ac-acres': '5', 'ac-notes': 'Fixed' };
    if (category !== undefined) legacy['ac-category'] = category;
    const text = 'Fence — 5 acres — Fixed';
    assert.deepEqual(await migratedEntry(legacy),
      { type: 'General', 'f-name': 'Fence', name: 'Fence', 'f-description': text, description: text });
  }
  assert.equal((await migratedEntry({ type: 'Activity' })).name, 'Activity');
});

test('generic fields left on a practice entry fold into its own fields', async () => {
  assert.deepEqual(
    await migratedEntry({ type: 'Habitat Control', 'hc-acres': '10', 'hc-notes': 'Mine', 'ac-name': 'Burn', 'ac-acres': '99', 'ac-notes': '' }),
    { type: 'Habitat Control', 'hc-acres': '10', 'hc-notes': 'Burn\nMine' },
    'the entry\'s own acres win and its notes are kept');
  assert.deepEqual(
    await migratedEntry({ type: 'Erosion Control', 'ec-notes': 'Mine', 'ac-name': '', 'ac-acres': '', 'ac-notes': '' }),
    { type: 'Erosion Control', 'ec-notes': 'Mine' },
    'blank generic fields are only removed');
});

test('entries of other types, and empty ones, are left alone', async () => {
  const log = [null, { type: 'Harvest', 'hv-species': 'Deer' }, { type: 'Habitat Control', 'hc-notes': 'x' }, {}];
  assert.deepEqual((await migrated({ log })).log, log);
});

// ── Report edits stranded under '' ──

test('report edits stored under an empty key are folded into the report', async () => {
  const { reports } = await migrated({ reports: { 2024: {
    goals: 'x',
    census: { standCounts: true, standCountInfo: 'old', aerialInfo: 'kept', harvestTypes: ['Deer'] },
    predatorControl: 'not an object',
    '': {
      census: { standCountInfo: 'new', aerialInfo: '', standCounts: false, harvestTypes: [], trackCountTypes: ['Deer'], n: 0, z: null },
      supplementalFood: { feeders: true, feedType: '' },
      predatorControl: { coyotes: true },
      junk: 'text', list: [1]
    }
  } } });
  assert.deepEqual(reports, { 2024: {
    goals: 'x',
    census: { standCounts: true, standCountInfo: 'new', aerialInfo: 'kept', harvestTypes: ['Deer'], trackCountTypes: ['Deer'], n: 0 },
    supplementalFood: { feeders: true },
    predatorControl: { coyotes: true }
  } });
});

test('an empty key that holds no edits is not touched', async () => {
  const reports = { 2022: { '': 'text' }, 2023: { '': [1] }, 2024: { goals: 'x' }, 2025: null };
  assert.deepEqual((await migrated({ reports })).reports, reports);
});

test('stranded edits cannot reach object prototypes', async (t) => {
  t.after(() => { delete Object.prototype.polluted; });
  const reports = JSON.parse('{"2024":{"":{' +
    '"__proto__":{"polluted":1},"constructor":{"polluted":1},"prototype":{"polluted":1},' +
    '"census":{"__proto__":{"polluted":1},"constructor":"x","standCounts":true}}}}');
  assert.deepEqual((await migrated({ reports })).reports, { 2024: { census: { standCounts: true } } });
  assert.equal({}.polluted, undefined);
});
