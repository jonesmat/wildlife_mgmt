// Backup export and import.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBrowser, failNextDataWrite, plain } = require('./harness');

const COLLECTIONS = ['log', 'propertyImages', 'routes', 'bucks', 'censusCampaigns', 'assets', 'pois', 'reminders', 'customEvents', 'targets'];
const jpeg = (b64) => ({ b64, mime: 'image/jpeg' });

function sampleData() {
  const data = {
    plan: { goals: 'Keep quail' },
    activities: { census: { standCounts: true } },
    reports: { 2024: { goals: 'r24' } },
    reportsMeta: { 2024: { updatedAt: '2024-12-01T00:00:00.000Z' } },
    settings: { photoQuality: 'high' },
    currentPropertyImageId: 'p1',
    planUpdatedAt: '2024-11-01T00:00:00.000Z',
    calendar: { meta: { season_year: 2026 }, groups: [] }
  };
  for (const k of COLLECTIONS) data[k] = [{ id: '1', name: k }];
  data.log = [{ id: '1', type: 'Census', datetime: '2024-10-01', photos: ['a.jpg'] }];
  data.propertyImages = [{ id: 'p1', filename: 'map.png' }];
  return data;
}

function sampleFiles() {
  return {
    '/photos/a.jpg': jpeg('QUFB'),
    '/photos/thumb-a.jpg': jpeg('YWFh'),
    '/property-images/map.png': { b64: 'TUFQ', mime: 'image/png' }
  };
}

const sampleBrowser = () => createBrowser({ data: sampleData(), files: sampleFiles() });

// Importing is itself an edit, so its stamp is expected to move.
function withoutStamp(dump) {
  delete dump.kv.data.lastModifiedAt;
  return dump;
}

const archiveOf = (data, files) => ({ format: 'wildlife-mgmt-export', version: 1, data, files });

test('export, clear, import restores the same data and files', async () => {
  const b = await sampleBrowser();
  const before = withoutStamp(await b.dump());
  const archive = (await b.api('GET', '/api/export')).body;

  await b.api('POST', '/api/clear-data');
  assert.deepEqual(await b.dump(), { kv: {}, files: {} });

  const res = await b.api('POST', '/api/import', { archive, mode: 'replace' });
  assert.deepEqual(res.body, {
    ok: true, mode: 'replace', summary: { log: 1, reports: 1, propertyImages: 1, routes: 1 }
  });
  assert.deepEqual(withoutStamp(await b.dump()), before);
});

// Uploads store every thumbnail as image/jpeg (pages encode them that way).
// An import used to guess from the file name instead, so the thumbnail of a
// PNG came back labelled image/png and sw.js served it with the wrong type.
test('a thumbnail keeps its content type through a backup', async () => {
  const b = await createBrowser();
  await b.api('POST', '/api/photos', {
    filename: 'a.png', dataUrl: 'data:image/png;base64,QUFB', thumbUrl: 'data:image/jpeg;base64,YWFh'
  });
  const before = (await b.dump()).files;
  const archive = (await b.api('GET', '/api/export')).body;
  await b.api('POST', '/api/import', { archive, mode: 'replace' });
  assert.deepEqual((await b.dump()).files, before);
});

test('replace removes data and files the backup does not have', async () => {
  const b = await sampleBrowser();
  const data = { plan: { goals: 'other' }, activities: {}, reports: { 2020: {} }, log: [{ id: '9', type: 'General' }] };
  const res = await b.api('POST', '/api/import', {
    archive: archiveOf(data, { photos: { 'b.jpg': 'QkJC' } }), mode: 'replace'
  });
  assert.equal(res.ok, true);
  const { kv, files } = await b.dump();
  assert.deepEqual(kv.data.log, data.log);
  assert.deepEqual(kv.data.reports, { 2020: {} });
  assert.deepEqual(kv.data.plan, { goals: 'other' });
  assert.deepEqual(kv.data.bucks, []);
  assert.equal(kv.data.calendar, undefined);
  assert.deepEqual(files, { '/photos/b.jpg': jpeg('QkJC') });
});

test('replace migrates an older backup and fills in missing sections', async () => {
  const b = await createBrowser();
  await b.api('POST', '/api/import', {
    archive: archiveOf({ log: [{ id: '1', type: 'Activity', 'ac-category': 'Habitat Control', 'ac-acres': '4' }] }), mode: 'replace'
  });
  const { data } = (await b.dump()).kv;
  assert.deepEqual(data.log, [{ id: '1', type: 'Habitat Control', 'hc-acres': '4' }]);
  assert.ok(data.plan.owner && data.activities.census);
  assert.deepEqual(data.reports, {});
});

test('merge adds what is missing and keeps what is already here', async () => {
  const b = await sampleBrowser();
  const before = await b.dump();
  const inc = { plan: { goals: 'theirs' }, reports: { 2024: { goals: 'theirs' }, 2023: { goals: 'r23' } }, reportsMeta: { 2023: { updatedAt: 'u' } } };
  for (const k of COLLECTIONS) inc[k] = [{ id: '1', name: 'theirs' }, { id: '2', name: 'added' }];
  inc.propertyImages[0].id = 'p1';
  const res = await b.api('POST', '/api/import', {
    archive: archiveOf(inc, { photos: { 'a.jpg': 'WFhY', 'b.jpg': 'QkJC' } }), mode: 'merge'
  });
  assert.deepEqual(res.body.summary, { log: 1, reports: 1, propertyImages: 1, routes: 1 });

  const after = await b.dump();
  const old = before.kv.data;
  for (const k of COLLECTIONS) {
    assert.deepEqual(after.kv.data[k], [...old[k], { id: '2', name: 'added' }], k);
  }
  assert.deepEqual(after.kv.data.plan, old.plan);
  assert.deepEqual(after.kv.data.reports, { 2023: { goals: 'r23' }, 2024: { goals: 'r24' } });
  assert.deepEqual(after.kv.data.reportsMeta, { ...old.reportsMeta, 2023: { updatedAt: 'u' } });
  assert.deepEqual(after.files, { ...before.files, '/photos/b.jpg': jpeg('QkJC') });
});

test('targets come back from a backup, and merging adds only new ones', async () => {
  const b = await createBrowser();
  const target = { practice: 'Census', label: 'Counts', amount: 3, unit: 'entries' };
  const saved = (await b.api('POST', '/api/targets', { ...target, since: 2024 })).body;
  const archive = (await b.api('GET', '/api/export')).body;
  assert.deepEqual(archive.data.targets, [saved]);

  await b.api('POST', '/api/clear-data');
  assert.deepEqual((await b.api('GET', '/api/targets')).body, []);
  await b.api('POST', '/api/import', { archive, mode: 'replace' });
  assert.deepEqual((await b.api('GET', '/api/targets')).body, [saved]);

  const added = { ...saved, id: 'new', label: 'Added' };
  archive.data.targets = [{ ...saved, label: 'Theirs' }, null, added];
  assert.equal((await b.api('POST', '/api/import', { archive, mode: 'merge' })).ok, true);
  assert.deepEqual((await b.api('GET', '/api/targets')).body, [saved, added]);
});

test('reference points and GPS readings come back from a backup', async () => {
  const geo = { aspect: 1.6, points: [{ id: '1', x: 0.1, y: 0.2, lat: 30.27, lon: -98.41, acc: null, source: 'typed', at: 'u' }] };
  const gps = { lat: 30.27, lon: -98.41, acc: 5, at: 'u' };
  const data = sampleData();
  data.propertyImages[0].geo = geo;
  data.log[0].gps = gps;
  const b = await createBrowser({ data, files: sampleFiles() });
  const archive = (await b.api('GET', '/api/export')).body;
  for (const mode of ['replace', 'merge']) {
    await b.api('POST', '/api/clear-data');
    assert.equal((await b.api('POST', '/api/import', { archive, mode })).ok, true, mode);
    assert.deepEqual((await b.api('GET', '/api/property-images')).body.images, data.propertyImages, mode);
    assert.deepEqual((await b.api('GET', '/api/log')).body, data.log, mode);
  }
  // Like any record already here, the image is not changed by a merge import.
  archive.data.propertyImages[0].geo = { ...geo, aspect: 2 };
  await b.api('POST', '/api/import', { archive, mode: 'merge' });
  assert.deepEqual((await b.api('GET', '/api/property-images')).body.images[0].geo, geo);
});

test('a backup from before targets existed imports in both modes', async () => {
  const b = await sampleBrowser();
  const archive = (await b.api('GET', '/api/export')).body;
  const { targets } = archive.data;
  assert.equal(targets.length, 1);
  delete archive.data.targets;
  for (const [mode, expected] of [['merge', targets], ['replace', []]]) {
    assert.equal((await b.api('POST', '/api/import', { archive, mode })).ok, true, mode);
    assert.deepEqual((await b.api('GET', '/api/targets')).body, expected, mode);
  }
});

test('a file that is not a sound backup is refused and nothing changes', async (t) => {
  const b = await sampleBrowser();
  const before = await b.dump();
  const good = { log: [], plan: {} };
  const cases = {
    'no archive': undefined,
    'another format': { ...archiveOf(good), format: 'other' },
    'a newer version': { ...archiveOf(good), version: 2 },
    'no data': archiveOf(undefined),
    'data is a list': archiveOf([]),
    'a null log entry': archiveOf({ log: [null] }),
    'targets is text': archiveOf({ targets: 'x' }),
    'a text log entry': archiveOf({ log: ['x'] }),
    'files is a list': archiveOf(good, []),
    'photos is a list': archiveOf(good, { photos: [] }),
    'a photo is not text': archiveOf(good, { photos: { 'a.jpg': 1 } }),
    'a property image is not text': archiveOf(good, { photos: {}, 'property-images': { 'm.png': null } })
  };
  for (const k of COLLECTIONS) cases[k + ' is not a list'] = archiveOf({ [k]: {} });
  for (const k of ['plan', 'activities', 'reports', 'reportsMeta', 'settings']) cases[k + ' is a list'] = archiveOf({ [k]: [] });

  for (const [name, archive] of Object.entries(cases)) {
    for (const mode of ['replace', 'merge']) {
      await t.test(name + ' (' + mode + ')', async () => {
        const res = await b.api('POST', '/api/import', { archive, mode });
        assert.equal(res.status, 400);
        assert.equal(typeof res.body.error, 'string');
        assert.deepEqual(await b.dump(), before);
      });
    }
  }
});

test('a replace that fails to save has deleted nothing', { timeout: 5000 }, async () => {
  const b = await sampleBrowser();
  const before = await b.dump();
  failNextDataWrite();
  const res = await b.api('POST', '/api/import', {
    archive: archiveOf({ log: [] }, { photos: { 'b.jpg': 'QkJC' } }), mode: 'replace'
  });
  assert.equal(res.status, 500);
  const after = await b.dump();
  assert.deepEqual(after.kv, before.kv);
  for (const [name, rec] of Object.entries(before.files)) assert.deepEqual(after.files[name], rec, name);
});

test('image names in a backup cannot escape their folder', async () => {
  const b = await createBrowser();
  await b.api('POST', '/api/import', {
    archive: archiveOf({}, { photos: { '../property-images\\x.svg': 'QUFB' } }), mode: 'replace'
  });
  assert.deepEqual(plain((await b.dump()).files), { '/photos/..property-imagesx.svg': jpeg('QUFB') });
});
