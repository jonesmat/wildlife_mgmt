// The data API that store.js serves in place of the network.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { createBrowser, failNextDataWrite, fakeLocks, settle } = require('./harness');

const FROZEN_CLOCK = 'Date.now = function() { return 1750000000000; };';
const TARGET = {
  practice: 'Census', label: 'Spotlight counts', amount: 3, unit: 'entries',
  entryType: 'Census', surveyType: 'Spotlight Count', windowStart: '08-01', windowEnd: '10-15'
};

test('first read of an empty database returns the default data', async () => {
  const b = await createBrowser();
  const { ok, body } = await b.api('GET', '/api/data');
  assert.equal(ok, true);
  assert.deepEqual(Object.keys(body).sort(), [
    'activities', 'assets', 'bucks', 'censusCampaigns', 'customEvents', 'log', 'plan', 'pois',
    'propertyImages', 'reminders', 'reports', 'reportsMeta', 'routes', 'settings', 'targets'
  ]);
  assert.deepEqual(Object.keys(body.plan).sort(), [
    'association', 'deerManagement', 'goals', 'owner', 'property', 'qualifyingActivities', 'species', 'years'
  ]);
  assert.deepEqual(Object.keys(body.activities).sort(), [
    'census', 'erosionControl', 'habitatControl', 'predatorControl',
    'supplementalFood', 'supplementalShelter', 'supplementalWater'
  ]);
  assert.deepEqual(body.log, []);
  assert.deepEqual(body.reports, {});
  assert.deepEqual(body.settings, { photoQuality: 'balanced' });
  assert.equal(body.lastModifiedAt, undefined, 'reading is not an edit');
});

test('a posted log entry reads back, and can be changed and deleted', async () => {
  const b = await createBrowser();
  const entry = { type: 'Sighting', datetime: '2026-03-02T08:00', name: 'Covey', photos: [] };
  const posted = (await b.api('POST', '/api/log', entry)).body;
  assert.match(posted.id, /^\d+$/);
  assert.deepEqual((await b.api('GET', '/api/log')).body, [{ ...entry, id: posted.id }]);

  await b.api('PUT', '/api/log/' + posted.id, { ...entry, name: 'Two coveys' });
  assert.deepEqual((await b.api('GET', '/api/log')).body, [{ ...entry, name: 'Two coveys', id: posted.id }]);

  await b.api('DELETE', '/api/log/' + posted.id);
  assert.deepEqual((await b.api('GET', '/api/log')).body, []);
});

test('a report is saved, listed under its year and deleted', async () => {
  const b = await createBrowser();
  await b.api('POST', '/api/reports/2025', { owner: { name: 'A' } });
  assert.deepEqual((await b.api('GET', '/api/data')).body.reports, { 2025: { owner: { name: 'A' } } });
  const { years } = (await b.api('GET', '/api/years')).body;
  assert.deepEqual(years.map((y) => y.year), ['2025']);
  assert.ok(years[0].updatedAt);
  await b.api('DELETE', '/api/reports/2025');
  const { reports, reportsMeta } = (await b.api('GET', '/api/data')).body;
  assert.deepEqual([reports, reportsMeta], [{}, {}]);
});

test('parallel posts are all stored, with unique ids', async () => {
  const b = await createBrowser();
  b.run(FROZEN_CLOCK); // worst case: every entry created in the same millisecond
  const posted = await Promise.all(
    Array.from({ length: 20 }, (_, i) => b.api('POST', '/api/log', { type: 'General', n: i })));
  assert.equal(new Set(posted.map((r) => r.body.id)).size, 20);
  const log = (await b.api('GET', '/api/log')).body;
  assert.deepEqual(log.map((e) => e.n).sort((x, y) => x - y), Array.from({ length: 20 }, (_, i) => i));
});

test('two tabs writing at once keep each other\'s entries', async () => {
  const shared = { indexedDB: new IDBFactory(), locks: fakeLocks() };
  const tabs = [await createBrowser(shared), await createBrowser(shared)];
  tabs.forEach((t) => t.run(FROZEN_CLOCK));
  await Promise.all(Array.from({ length: 10 }, (_, i) =>
    tabs[i % 2].api('POST', '/api/log', { type: 'General', n: i })));
  const log = (await tabs[0].api('GET', '/api/log')).body;
  assert.equal(log.length, 10);
  assert.equal(new Set(log.map((e) => e.id)).size, 10);
});

for (const url of ['/api/plan', '/api/data']) {
  test('POST ' + url + ' changes only the plan and activities', async () => {
    const b = await createBrowser();
    await b.api('POST', '/api/log', { type: 'General', name: 'keep me' });
    await b.api('POST', '/api/reports/2025', { goals: 'keep me' });
    assert.equal((await b.api('POST', '/api/targets', TARGET)).ok, true);
    const before = (await b.api('GET', '/api/data')).body;

    const res = await b.api('POST', url, {
      plan: { goals: 'new' }, activities: { census: { standCounts: true } },
      log: [], reports: {}, targets: [], settings: { photoQuality: 'low' }
    });
    assert.equal(res.ok, true);
    const after = (await b.api('GET', '/api/data')).body;
    assert.deepEqual(after.plan, { goals: 'new' });
    assert.deepEqual(after.activities, { census: { standCounts: true } });
    assert.ok(after.planUpdatedAt);
    for (const d of [before, after]) {
      for (const k of ['plan', 'activities', 'planUpdatedAt', 'lastModifiedAt']) delete d[k];
    }
    assert.deepEqual(after, before);
  });
}

test('a plan save without activities leaves the activities alone', async () => {
  const b = await createBrowser({ data: { plan: {}, activities: { census: { standCounts: true } } } });
  await b.api('POST', '/api/plan', { plan: { goals: 'new' } });
  assert.deepEqual((await b.api('GET', '/api/data')).body.activities, { census: { standCounts: true } });
});

test('rejected calls return an error and store nothing', async (t) => {
  const b = await createBrowser();
  await b.api('POST', '/api/log', { type: 'General' });
  const before = await b.dump();
  const month = { year: 2025, month: 1, inches: 1 };
  const cases = [
    ['POST', '/api/plan', {}],
    ['POST', '/api/plan', { plan: 'text' }],
    ['POST', '/api/data', { log: [] }],
    ['PUT', '/api/log/nope', { type: 'General' }],
    ['DELETE', '/api/reports/1999', undefined],
    ['PUT', '/api/routes/nope', { name: 'x' }],
    ['PUT', '/api/bucks/nope', { name: 'x' }],
    ['PUT', '/api/census-campaigns/nope', { name: 'x' }],
    ['PUT', '/api/assets/nope', { name: 'x' }],
    ['PUT', '/api/pois/nope', { name: 'x' }],
    ['PUT', '/api/reminders/nope', { text: 'x' }],
    ['PUT', '/api/custom-events/nope', { name: 'x' }],
    ['PUT', '/api/targets/nope', { label: 'x' }],
    ['POST', '/api/property-images/nope/activate', undefined],
    ['POST', '/api/calendar', { groups: [] }],
    ['POST', '/api/calendar', { meta: { season_year: 2026 }, groups: [{ group: 'Deer' }] }],
    ['POST', '/api/rainfall', { format: 'other', monthly: [] }],
    ['POST', '/api/rainfall', { format: 'wildlife-rainfall-history', monthly: [{ ...month, month: 13 }] }],
    ['POST', '/api/rainfall', { format: 'wildlife-rainfall-history', monthly: [month, { ...month, inches: -1 }] }],
    ['POST', '/api/no-such-thing', {}]
  ];
  for (const [method, url, body] of cases) {
    await t.test(method + ' ' + url + ' ' + (JSON.stringify(body) || ''), async () => {
      const res = await b.api(method, url, body);
      assert.equal(res.ok, false);
      assert.ok(res.status >= 400 && res.status < 500, 'status ' + res.status);
      assert.equal(typeof res.body.error, 'string');
      assert.deepEqual(await b.dump(), before);
    });
  }
});

test('a write the browser cannot store fails cleanly and the next one works', { timeout: 5000 }, async () => {
  const b = await createBrowser();
  await b.api('POST', '/api/log', { type: 'General', name: 'first' });
  failNextDataWrite();
  const failed = await b.api('POST', '/api/log', { type: 'General', name: 'lost' });
  assert.equal(failed.status, 500);
  assert.equal(typeof failed.body.error, 'string');
  assert.equal((await b.api('POST', '/api/log', { type: 'General', name: 'third' })).ok, true);
  assert.deepEqual((await b.api('GET', '/api/log')).body.map((e) => e.name), ['first', 'third']);
});

test('requests outside /api/ go to the real fetch', async () => {
  const b = await createBrowser();
  await assert.rejects(b.window.fetch('/plan'), /no network in tests \(\/plan\)/);
});

// ── Plan targets ──

test('a target reads back, and can be changed and deleted', async () => {
  const b = await createBrowser();
  const res = await b.api('POST', '/api/targets', { ...TARGET, label: '  Spotlight counts ', id: 'mine', junk: 1 });
  assert.equal(res.ok, true);
  const { id, createdAt, updatedAt, ...rest } = res.body;
  assert.match(id, /^\d+$/);
  assert.ok(createdAt && createdAt === updatedAt);
  assert.deepEqual(rest, { ...TARGET, since: new Date().getFullYear() });
  assert.deepEqual((await b.api('GET', '/api/targets')).body, [res.body]);

  const put = await b.api('PUT', '/api/targets/' + id,
    { amount: 4, windowStart: '', windowEnd: '', since: 1999, id: 'other', createdAt: 'x', junk: 1 });
  const { updatedAt: changed, ...stored } = put.body;
  assert.ok(changed >= updatedAt);
  assert.deepEqual(stored, { ...rest, id, createdAt, amount: 4, windowStart: '', windowEnd: '' });
  assert.deepEqual((await b.api('GET', '/api/targets')).body, [put.body]);

  assert.deepEqual((await b.api('DELETE', '/api/targets/' + id)).body, { ok: true });
  assert.deepEqual((await b.api('GET', '/api/targets')).body, []);
});

test('a new target needs only its required fields, and takes a valid since', async () => {
  const b = await createBrowser();
  const required = { practice: 'Supplemental Food', label: 'Food plots', amount: 2.5, unit: 'acres' };
  const { id, createdAt, updatedAt, ...rest } = (await b.api('POST', '/api/targets', { ...required, since: 2024 })).body;
  assert.deepEqual(rest, { ...required, entryType: '', surveyType: '', windowStart: '', windowEnd: '', since: 2024 });
  for (const [since, stored] of [['2023', 2023], ['24', null], [20245, null], [2024.5, null], [null, null]]) {
    const { body } = await b.api('POST', '/api/targets', { ...required, since });
    assert.equal(body.since, stored || new Date().getFullYear(), String(since));
  }
});

test('an invalid target is refused, created or edited, and stores nothing', async (t) => {
  const b = await createBrowser();
  const { id } = (await b.api('POST', '/api/targets', TARGET)).body;
  const before = await b.dump();
  const cases = {
    'unknown practice': { practice: 'Fishing' },
    'no practice': { practice: '' },
    'blank label': { label: '   ' },
    'null label': { label: null },
    'zero amount': { amount: 0 },
    'negative amount': { amount: -1 },
    'text amount': { amount: '3' },
    'null amount (what NaN becomes in JSON)': { amount: null },
    'unknown unit': { unit: 'counts' },
    'window without an end': { windowEnd: '' },
    'window without a start': { windowStart: '' },
    'window with no such day': { windowStart: '02-30' },
    'window with no such month': { windowEnd: '13-01' },
    'window with a full date': { windowStart: '2026-08-01' },
    'window past New Year': { windowStart: '11-01', windowEnd: '02-01' }
  };
  for (const [name, change] of Object.entries(cases)) {
    await t.test(name, async () => {
      for (const [method, url, body] of [
        ['POST', '/api/targets', { ...TARGET, ...change }], ['PUT', '/api/targets/' + id, change]
      ]) {
        const res = await b.api(method, url, body);
        assert.equal(res.status, 400, method);
        assert.equal(typeof res.body.error, 'string');
        assert.deepEqual(await b.dump(), before);
      }
    });
  }
});

test('store.js accepts exactly the practices practices.js lists', async () => {
  const b = await createBrowser();
  for (const practice of require('../public/practices.js').PRACTICES) {
    assert.equal((await b.api('POST', '/api/targets', { ...TARGET, practice })).ok, true, practice);
  }
});

test('targets posted in parallel get unique ids', async () => {
  const b = await createBrowser();
  b.run(FROZEN_CLOCK);
  await Promise.all(Array.from({ length: 10 }, () => b.api('POST', '/api/targets', TARGET)));
  const targets = (await b.api('GET', '/api/targets')).body;
  assert.equal(targets.length, 10);
  assert.equal(new Set(targets.map((x) => x.id)).size, 10);
});

// ── Property image reference points and GPS readings ──

const GEO_POINTS = [
  { x: 0.1, y: 0.2, lat: 30.27, lon: -98.41, acc: 4.5, source: 'gps', at: '2026-01-02T03:04:05.000Z' },
  { x: 0.9, y: 0.8, lat: 30.26, lon: -98.39 },
  { x: 0.4, y: 0.7, lat: 30.262, lon: -98.402, acc: null, source: 'typed' }
];
const upload = async (b, more) =>
  (await b.api('POST', '/api/property-images', { filename: 'map.png', dataUrl: 'data:image/png;base64,QUFB', ...more })).body;
const image = async (b, id) => (await b.api('GET', '/api/property-images')).body.images.find((i) => i.id === id);

test('reference points are stored on their image, tidied, and can be cleared', async () => {
  const b = await createBrowser();
  b.run(FROZEN_CLOCK);
  const { id, geoCarried } = await upload(b);
  assert.equal(geoCarried, 0);
  const url = '/api/property-images/' + id + '/geo';
  const points = [{ ...GEO_POINTS[0], junk: 1 }, GEO_POINTS[1], { ...GEO_POINTS[2], id: '1750000000000' }, { ...GEO_POINTS[2], id: '1750000000000' }];
  const res = await b.api('PUT', url, { aspect: 1.6, points, junk: 1 });
  assert.equal(res.ok, true);
  assert.deepEqual((await image(b, id)).geo, res.body.geo);
  const { geo } = res.body;
  assert.deepEqual(Object.keys(geo), ['aspect', 'points']);
  assert.equal(geo.points[2].id, '1750000000000', 'an id is kept');
  assert.equal(new Set(geo.points.map((p) => p.id)).size, 4);
  assert.ok(geo.points.every((p) => typeof p.id === 'string' && p.id));
  assert.deepEqual(geo.points[0], { ...GEO_POINTS[0], id: geo.points[0].id });
  const { id: pid, at, ...rest } = geo.points[1];
  assert.deepEqual(rest, { ...GEO_POINTS[1], acc: null, source: 'typed' });
  assert.ok(!isNaN(Date.parse(at)));

  assert.deepEqual((await b.api('PUT', url, geo)).body.geo, geo, 'saving again changes nothing');
  assert.deepEqual((await b.api('PUT', url, { points: [] })).body, { ok: true, geo: null });
  assert.equal('geo' in (await image(b, id)), false);
});

test('invalid reference points are refused and change nothing', async (t) => {
  const b = await createBrowser();
  const { id } = await upload(b);
  const good = { aspect: 1.6, points: GEO_POINTS };
  assert.equal((await b.api('PUT', '/api/property-images/' + id + '/geo', good)).ok, true);
  const before = await b.dump();
  const cases = {
    'no points': { points: undefined }, 'points is an object': { points: {} },
    'nine points': { points: Array(9).fill(GEO_POINTS[0]) },
    'no aspect': { aspect: undefined }, 'zero aspect': { aspect: 0 }, 'text aspect': { aspect: '1.6' }, 'null aspect': { aspect: null },
    'a null point': { points: [GEO_POINTS[0], null] }
  };
  for (const [k, v] of [['x', -0.1], ['x', '0.5'], ['y', 1.1], ['y', null], ['lat', 90.1], ['lat', undefined], ['lon', -180.1], ['lon', '5'],
    ['acc', -1], ['acc', '5'], ['source', 'map'], ['source', null]]) {
    cases[k + ' = ' + v] = { points: [GEO_POINTS[1], { ...GEO_POINTS[0], [k]: v }] };
  }
  for (const [name, change] of Object.entries(cases)) {
    await t.test(name, async () => {
      const res = await b.api('PUT', '/api/property-images/' + id + '/geo', { ...good, ...change });
      assert.equal(res.status, 400);
      assert.equal(typeof res.body.error, 'string');
      assert.deepEqual(await b.dump(), before);
    });
  }
  assert.equal((await b.api('PUT', '/api/property-images/nope/geo', good)).status, 404);
  assert.deepEqual(await b.dump(), before);
  assert.equal((await b.api('PUT', '/api/property-images/' + id + '/geo', { ...good, points: Array(8).fill(GEO_POINTS[0]) })).ok, true);
});

test('replacing an image carries its reference points over, as GeoFit.carry does', async () => {
  const { carry } = require('../public/geo.js');
  for (const [m, kept] of [
    [[1, 0, 0, 0, 1, 0], 3],
    [[0.7, 0.05, 0.1, -0.04, 0.8, 0.123456], 3],
    [[1.4, 0, 0, 0, 1, 0], 2],
    [[1, 0, 0.1015, 0, 1, 0], 3],
    [[1.4, 0, 0, 0, 1.6, 0], 0],
    [[1, 0, 0], 0]
  ]) {
    const b = await createBrowser();
    const { id } = await upload(b);
    const { geo } = (await b.api('PUT', '/api/property-images/' + id + '/geo', { aspect: 1.6, points: GEO_POINTS })).body;
    const next = await upload(b, { aspect: 1.2, realign: { fromId: id, m } });
    const expected = carry(geo, m, 1.2);
    assert.equal(next.geoCarried, kept, JSON.stringify(m));
    assert.equal(expected ? expected.points.length : 0, kept);
    assert.deepEqual((await image(b, next.id)).geo, expected || undefined);
    assert.deepEqual((await image(b, id)).geo, geo, 'the old image keeps its own');
    await b.api('POST', '/api/property-images/' + id + '/activate');
    assert.deepEqual((await image(b, id)).geo, geo);
  }
});

test('nothing is carried without an aspect, a realignment or a calibrated image', async () => {
  const b = await createBrowser();
  const m = [1, 0, 0, 0, 1, 0];
  const plainImage = await upload(b);
  const { id } = await upload(b);
  await b.api('PUT', '/api/property-images/' + id + '/geo', { aspect: 1.6, points: GEO_POINTS });
  for (const more of [
    { realign: { fromId: id, m } }, { aspect: 0, realign: { fromId: id, m } }, { aspect: '1.6', realign: { fromId: id, m } },
    { aspect: 1.6 }, { aspect: 1.6, realign: { fromId: plainImage.id, m } }, { aspect: 1.6, realign: { fromId: 'nope', m } }
  ]) {
    const next = await upload(b, more);
    assert.equal(next.geoCarried, 0, JSON.stringify(more));
    assert.equal('geo' in (await image(b, next.id)), false);
  }
});

test('an entry keeps its GPS reading when created and changed', async () => {
  const b = await createBrowser();
  const gps = { lat: 30.2672, lon: -98.4, acc: 6, at: '2026-01-02T03:04:05.000Z' };
  const entry = { type: 'Sighting', loc: { img: 'p', x: 0.5, y: 0.5 }, gps };
  const { id } = (await b.api('POST', '/api/log', { ...entry, gps: { ...gps, junk: 1 } })).body;
  const stored = async () => (await b.api('GET', '/api/log')).body.find((e) => e.id === id);
  const put = (change) => b.api('PUT', '/api/log/' + id, { ...entry, ...change });
  assert.deepEqual(await stored(), { ...entry, id });

  await put({ notes: 'x' });
  assert.deepEqual(await stored(), { ...entry, id, notes: 'x' });
  await put({ gps: { lat: 1, lon: 2, acc: -1 } });
  assert.deepEqual((await stored()).gps, { lat: 1, lon: 2, acc: null, at: null });

  for (const junk of [null, 'x', 5, [], {}, { lat: 91, lon: 0 }, { lat: '30', lon: -98 }, { lat: 30 }]) {
    await put({});
    const res = await put({ gps: junk, loc: null });
    assert.equal(res.ok, true);
    assert.deepEqual(await stored(), { type: 'Sighting', loc: null, id }, JSON.stringify(junk));
    const posted = (await b.api('POST', '/api/log', { type: 'General', gps: junk })).body;
    assert.equal('gps' in posted, false);
  }
});

// ── Persistent storage ──

function fakeStorage(overrides) {
  const storage = {
    asked: 0,
    persisted: async () => false,
    persist: async () => { storage.asked++; return true; },
    ...overrides
  };
  return storage;
}

test('persistent storage is requested once, after the first successful write', async () => {
  const storage = fakeStorage();
  const b = await createBrowser({ storage });
  await b.api('GET', '/api/data');
  await settle();
  assert.equal(storage.asked, 0, 'not on a read');

  await b.api('POST', '/api/plan', {});
  await settle();
  assert.equal(storage.asked, 0, 'not on a failed write');

  await b.api('POST', '/api/clear-data?background=1');
  await settle();
  assert.equal(storage.asked, 0, 'not on a background write');

  await Promise.all([1, 2, 3].map(() => b.api('POST', '/api/log', { type: 'General' })));
  await b.api('POST', '/api/log', { type: 'General' });
  await settle();
  assert.equal(storage.asked, 1, 'once for any number of writes');
});

test('persistent storage is not requested when already granted', async () => {
  const storage = fakeStorage({ persisted: async () => true });
  const b = await createBrowser({ storage });
  await b.api('POST', '/api/log', { type: 'General' });
  await settle();
  assert.equal(storage.asked, 0);
  assert.equal(await b.window.storagePersistence.status(), 'persisted');
});

for (const [name, storage] of [
  ['is refused', fakeStorage({ persist: async () => false })],
  ['rejects', fakeStorage({ persist: () => Promise.reject(new Error('no')) })],
  ['throws', fakeStorage({ persist: () => { throw new Error('no'); } })],
  ['never answers', fakeStorage({ persist: () => new Promise(() => {}) })],
  ['status check rejects', fakeStorage({ persisted: () => Promise.reject(new Error('no')) })],
  ['status check throws', fakeStorage({ persisted: () => { throw new Error('no'); } })],
  ['is unsupported', undefined]
]) {
  test('a write succeeds when persistent storage ' + name, { timeout: 5000 }, async () => {
    const b = await createBrowser({ storage });
    assert.equal((await b.api('POST', '/api/log', { type: 'General' })).ok, true);
    await settle(); // an unhandled rejection here would fail the test
    assert.equal((await b.api('GET', '/api/log')).body.length, 1);
  });
}
