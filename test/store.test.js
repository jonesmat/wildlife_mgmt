// The data API that store.js serves in place of the network.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { createBrowser, failNextDataWrite, fakeLocks, settle } = require('./harness');

const FROZEN_CLOCK = 'Date.now = function() { return 1750000000000; };';

test('first read of an empty database returns the default data', async () => {
  const b = await createBrowser();
  const { ok, body } = await b.api('GET', '/api/data');
  assert.equal(ok, true);
  assert.deepEqual(Object.keys(body).sort(), [
    'activities', 'assets', 'bucks', 'censusCampaigns', 'customEvents', 'log', 'plan', 'pois',
    'propertyImages', 'reminders', 'reports', 'reportsMeta', 'routes', 'settings'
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
    const before = (await b.api('GET', '/api/data')).body;

    const res = await b.api('POST', url, {
      plan: { goals: 'new' }, activities: { census: { standCounts: true } },
      log: [], reports: {}, settings: { photoQuality: 'low' }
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
