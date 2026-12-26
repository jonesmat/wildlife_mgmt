// The three-way merge Google Drive sync uses when both copies have changed.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBrowser, plain } = require('./harness');

const COLLECTIONS = ['log', 'bucks', 'routes', 'censusCampaigns', 'propertyImages', 'assets', 'pois', 'reminders', 'customEvents', 'targets'];

let gsync;
test.before(async () => {
  gsync = (await createBrowser({ scripts: ['store.js', 'ui.js', 'google-sync.js'] })).window.gsync;
});

const baseData = () => ({
  plan: { goals: 'g', owner: { name: 'Ann', phone: '1' } },
  reports: { 2024: { goals: 'r', census: { standCounts: false, aerialInfo: '' } } },
  reportsMeta: { 2024: { updatedAt: '2024-01-01' } },
  settings: { photoQuality: 'balanced' },
  log: [
    { id: '1', type: 'Census', notes: 'n1', count: 1 },
    { id: '2', type: 'General', notes: 'n2' }
  ]
});

// `local` and `remote` edit a copy of the base data; files are photo names.
function merge(local, remote, prefer, files = {}) {
  const archive = (edit, names) => {
    const data = baseData();
    edit(data);
    return {
      format: 'wildlife-mgmt-export', version: 1, data,
      files: { photos: Object.fromEntries((names || []).map((n) => [n, 'b64-' + n])), 'property-images': {} }
    };
  };
  const base = { data: baseData(), fileKeys: { photos: files.base || [], 'property-images': [] } };
  return plain(gsync._mergeArchives(base, archive(local, files.local), archive(remote, files.remote), prefer));
}
const none = () => {};
const ids = (list) => list.map((x) => x.id).sort();

test('nothing changed merges to the same data', () => {
  const { conflicts, archive } = merge(none, none);
  assert.deepEqual(conflicts, []);
  const { data } = archive;
  assert.deepEqual([archive.format, archive.version], ['wildlife-mgmt-export', 1]);
  for (const k of COLLECTIONS) assert.deepEqual(data[k], baseData()[k] || [], k);
  for (const k of ['plan', 'reports', 'reportsMeta', 'settings']) assert.deepEqual(data[k], baseData()[k], k);
});

test('a change on one side only is kept, whichever side made it', () => {
  const edit = (d) => {
    d.plan.goals = 'new';
    d.reports[2024].goals = 'new';
    d.reports[2025] = { goals: 'added' };
    d.settings.photoQuality = 'high';
    d.log[0].notes = 'new';
    d.log.splice(1, 1);
    d.calendar = { groups: [] };
  };
  const expected = baseData();
  edit(expected);
  for (const [l, r] of [[edit, none], [none, edit]]) {
    const { conflicts, archive } = merge(l, r);
    assert.deepEqual(conflicts, []);
    for (const k of ['plan', 'reports', 'settings', 'log', 'calendar']) {
      assert.deepEqual(archive.data[k], expected[k], k);
    }
  }
});

test('records added on each side are both kept, in every collection', () => {
  const add = (id) => (d) => COLLECTIONS.forEach((k) => { d[k] = [...(d[k] || []), { id, name: id }]; });
  const { conflicts, archive } = merge(add('L'), add('R'));
  assert.deepEqual(conflicts, []);
  for (const k of COLLECTIONS) {
    assert.deepEqual(ids(archive.data[k]).filter((id) => /[LR]/.test(id)), ['L', 'R'], k);
  }
});

test('different fields of the same record, report and plan combine', () => {
  const { conflicts, archive } = merge(
    (d) => { d.log[0].notes = 'L'; d.plan.owner.name = 'L'; d.reports[2024].census.standCounts = true; },
    (d) => { d.log[0].count = 5; d.plan.owner.phone = 'R'; d.reports[2024].census.aerialInfo = 'R'; });
  assert.deepEqual(conflicts, []);
  assert.deepEqual(archive.data.log[0], { id: '1', type: 'Census', notes: 'L', count: 5 });
  assert.deepEqual(archive.data.plan.owner, { name: 'L', phone: 'R' });
  assert.deepEqual(archive.data.reports[2024].census, { standCounts: true, aerialInfo: 'R' });
});

test('the same change on both sides is not a clash', () => {
  const edit = (d) => {
    d.plan.goals = 'same'; d.log[0].notes = 'same'; d.log.splice(1, 1); d.log.push({ id: '3', type: 'General' });
    d.reports[2025] = { goals: 'same' }; delete d.reports[2024];
  };
  const { conflicts, archive } = merge(edit, edit);
  assert.deepEqual(conflicts, []);
  const expected = baseData();
  edit(expected);
  for (const k of ['plan', 'log', 'reports']) assert.deepEqual(archive.data[k], expected[k], k);
});

test('the same field changed differently is a clash; prefer settles only that', () => {
  const local = (d) => { d.log[0].notes = 'L'; d.plan.goals = 'L'; d.reports[2024].goals = 'L'; d.plan.owner.name = 'L'; d.log.push({ id: 'L' }); };
  const remote = (d) => { d.log[0].notes = 'R'; d.plan.goals = 'R'; d.reports[2024].goals = 'R'; d.log[0].count = 9; d.log.push({ id: 'R' }); };

  for (const [prefer, winner] of [[undefined, 'L'], ['local', 'L'], ['remote', 'R']]) {
    const { conflicts, archive } = merge(local, remote, prefer);
    assert.equal(conflicts.length, 3, 'reported with prefer = ' + prefer);
    for (const [what, field] of [['log entry', 'notes'], ['2024 annual report', 'goals'], ['field', 'plan.goals']]) {
      assert.ok(conflicts.some((c) => c.includes(what) && c.includes('“' + field + '”')), what);
    }
    const { data } = archive;
    assert.deepEqual([data.log[0].notes, data.plan.goals, data.reports[2024].goals], [winner, winner, winner]);
    // Changes that don't clash survive from both sides either way.
    assert.equal(data.plan.owner.name, 'L');
    assert.equal(data.log[0].count, 9);
    assert.deepEqual(ids(data.log), ['1', '2', 'L', 'R']);
  }
});

test('the same id or report year added differently on both sides is a clash', () => {
  const add = (v) => (d) => { d.log.push({ id: '9', name: v }); d.reports[2025] = { goals: v }; };
  for (const [prefer, winner] of [['local', 'L'], ['remote', 'R']]) {
    const { conflicts, archive } = merge(add('L'), add('R'), prefer);
    assert.equal(conflicts.length, 2);
    assert.equal(archive.data.log.find((e) => e.id === '9').name, winner);
    assert.equal(archive.data.reports[2025].goals, winner);
  }
});

test('an edit against a delete follows prefer, and is never lost without it', () => {
  const edit = (d) => { d.log[0].notes = 'edited'; d.reports[2024].goals = 'edited'; };
  const remove = (d) => { d.log.shift(); delete d.reports[2024]; };
  for (const [local, remote, editor] of [[edit, remove, 'local'], [remove, edit, 'remote']]) {
    for (const prefer of [undefined, 'local', 'remote']) {
      const { conflicts, archive } = merge(local, remote, prefer);
      const label = editor + ' edited, prefer ' + prefer;
      assert.equal(conflicts.length, 2, label);
      const kept = !prefer || prefer === editor;
      assert.deepEqual(ids(archive.data.log), kept ? ['1', '2'] : ['2'], label);
      assert.deepEqual(archive.data.reports, kept ? { 2024: { ...baseData().reports[2024], goals: 'edited' } } : {}, label);
    }
  }
});

test('plan targets: additions, clashing edits and an edit against a delete', () => {
  const target = { id: 't', practice: 'Census', label: 'Counts', amount: 3, unit: 'entries', updatedAt: '1' };
  const base = { data: { targets: [target] } };
  const side = (...targets) => ({ data: { targets } });
  const run = (l, r, prefer) => plain(gsync._mergeArchives(base, l, r, prefer));
  const L = { ...target, amount: 4, updatedAt: '2' }, R = { ...target, amount: 5, updatedAt: '3' };

  const added = run(side(target, { ...target, id: 'l' }), side(target, { ...target, id: 'r' }));
  assert.deepEqual(added.conflicts, []);
  assert.deepEqual(ids(added.archive.data.targets), ['l', 'r', 't']);

  for (const [prefer, winner] of [[undefined, L], ['local', L], ['remote', R]]) {
    const { conflicts, archive } = run(side(L), side(R), prefer);
    assert.ok(conflicts.includes('plan target “Census: Counts” — “amount”'), conflicts.join());
    assert.deepEqual(archive.data.targets, [winner]);
  }
  for (const [prefer, kept] of [[undefined, [L]], ['local', [L]], ['remote', []]]) {
    const { conflicts, archive } = run(side(L), side(), prefer);
    assert.deepEqual(conflicts, ['plan target “Census: Counts” edited here but deleted in the Drive copy']);
    assert.deepEqual(archive.data.targets, kept);
  }
  assert.deepEqual(run(side(), side(R), 'local').archive.data.targets, []);
  assert.deepEqual(run(side(), side(R), 'remote').archive.data.targets, [R]);
});

test('reference points on an image: one side\'s are kept, both sides\' clash as a list', () => {
  const img = { id: 'p1', filename: 'map.png', name: 'Map' };
  const geo = (...ids) => ({ aspect: 1.6, points: ids.map((id) => ({ id, x: 0.1, y: 0.2, lat: 30, lon: -98 })) });
  const run = (b, l, r, prefer) => plain(gsync._mergeArchives({ data: { propertyImages: [b] } },
    { data: { propertyImages: [l] } }, { data: { propertyImages: [r] } }, prefer));

  const added = { ...img, geo: geo('a', 'b') };
  for (const [l, r] of [[added, img], [img, added], [added, { ...img, name: 'New' }]]) {
    const { conflicts, archive } = run(img, l, r);
    assert.deepEqual(conflicts, []);
    assert.deepEqual(archive.data.propertyImages, [{ ...added, name: r.name }]);
  }
  assert.deepEqual(run(added, img, added).archive.data.propertyImages, [img], 'clearing them is kept too');

  const L = { ...img, geo: geo('a', 'l') }, R = { ...img, name: 'New', geo: geo('a', 'r') };
  for (const base of [img, added]) {
    for (const [prefer, winner] of [['local', L], ['remote', R]]) {
      const { conflicts, archive } = run(base, L, R, prefer);
      assert.deepEqual(conflicts, ['property image “Map” — “geo.points”']);
      assert.deepEqual(archive.data.propertyImages, [{ ...winner, name: 'New' }]);
    }
  }
});

test('the whole-copy comparison names a plan target', () => {
  const target = { id: 't', practice: 'Census', label: 'Counts' };
  assert.deepEqual(plain(gsync._diffArchives({ data: { targets: [target] } }, { data: {} })),
    { device: ['1 plan target — “Census: Counts”'], drive: [], both: [] });
});

test('photos: additions are kept, deletions are honoured', () => {
  const files = { base: ['old.jpg', 'gone.jpg'], local: ['old.jpg', 'l.jpg'], remote: ['old.jpg', 'gone.jpg', 'r.jpg'] };
  assert.deepEqual(Object.keys(merge(none, none, undefined, files).archive.files.photos).sort(),
    ['l.jpg', 'old.jpg', 'r.jpg']);
});

test('an entry kept from an edit-against-delete clash keeps its photos', () => {
  const edit = (d) => { d.log[0].photos = ['a.jpg']; };
  const remove = (d) => { d.log.shift(); };
  const both = ['a.jpg', 'thumb-a.jpg'];
  const photos = (r) => Object.keys(r.archive.files.photos).sort();
  assert.deepEqual(photos(merge(edit, remove, 'local', { base: both, local: both, remote: [] })), both);
  assert.deepEqual(photos(merge(remove, edit, 'remote', { base: both, local: [], remote: both })), both);
  assert.deepEqual(photos(merge(edit, remove, 'remote', { base: both, local: both, remote: [] })), []);
});
