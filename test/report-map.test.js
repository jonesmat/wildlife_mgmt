// The report's map of the year: which entries and routes go on which image,
// how they are grouped, and what the legend counts.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/practices.js');
const fs = require('node:fs');
const path = require('node:path');
const { build, forReport, includedEntries, CODES, COLORS } = require('../public/report-map.js');
const { createBrowser, plain } = require('./harness');

const YEAR = '2025';
let nextId = 0;
const entry = (type, over) => ({ id: 'e' + (++nextId), type, datetime: '2025-06-01T08:00', ...over });
const at = (x, y, img = 'a') => ({ loc: { img, x, y } });
const image = (id, over) => ({ id, filename: id + '.jpg', name: 'Image ' + id, uploadedAt: '2024-01-01', ...over });
const route = (id, over) => ({ id, name: 'Route ' + id, imageId: 'a', points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }], ...over });
const map = (over) => build({ year: YEAR, propertyImages: [image('a')], currentPropertyImageId: 'a', routes: [], ...over });
const row = (m, code) => m.legend.find((g) => g.code === code);

test('a report holds the entries of its year that are not excluded', () => {
  const log = [
    entry('Census', { id: 'before', datetime: '2024-12-31T23:59' }), entry('Census', { id: 'first', datetime: '2025-01-01' }),
    entry('Census', { id: 'last', datetime: '2025-12-31T23:59' }), entry('Census', { id: 'after', datetime: '2026-01-01T00:00' }),
    entry('Census', { id: 'out' }), null, undefined, 5, {}, { id: 'n', datetime: 5 }
  ];
  const kept = (...args) => includedEntries(...args).map((e) => e.id);
  assert.deepEqual(kept(log, YEAR, ['out', 'gone']), ['first', 'last']);
  assert.deepEqual(kept(log, 2025, null), ['first', 'last', 'out']);
  assert.deepEqual(kept(log, YEAR, 'out'), ['first', 'last', 'out'], 'a malformed list excludes nothing');
  assert.deepEqual(kept(null, YEAR, []), []);
  assert.deepEqual(kept(log, undefined, []), []);
});

test('only included entries are on the map and in its counts', () => {
  const log = [entry('Census', at(0.1, 0.1)), entry('Census', { id: 'out', ...at(0.2, 0.2) }),
    entry('Census', { datetime: '2024-06-01', ...at(0.3, 0.3) }), entry('Census')];
  const r = map({ log, excludedLogIds: ['out'] });
  assert.deepEqual([r.pinned, r.unpinned, r.reason], [1, 1, '']);
  assert.deepEqual(r.maps, [{
    imageId: 'a', file: 'a.jpg', name: 'Image a', current: true, pinned: 1, routes: [],
    markers: [{ x: 0.1, y: 0.1, code: '7', practice: 'Census', count: 1 }],
    legend: [{ code: '7', practice: 'Census', label: 'Making census counts to determine population', entries: 2, shown: 1 }]
  }]);
});

test('each image with something to show has a map: the current one, then newest first', () => {
  const propertyImages = [image('old', { uploadedAt: '2020-01-01' }), image('new', { uploadedAt: '2025-01-01' }),
    image('cur', { uploadedAt: '2022-01-01' }), image('mid', { uploadedAt: '2023-01-01' }), image('empty')];
  const log = ['old', 'new', 'cur', 'mid'].map((img) => entry('Census', at(0.5, 0.5, img)));
  const r = map({ log, propertyImages, currentPropertyImageId: 'cur' });
  assert.deepEqual(r.maps.map((m) => m.imageId), ['cur', 'new', 'mid', 'old']);
  assert.deepEqual(r.maps.map((m) => m.current), [true, false, false, false]);
  assert.deepEqual(r.maps.map((m) => [m.pinned, m.legend[0].entries, m.legend[0].shown]), Array(4).fill([1, 4, 1]));
  assert.deepEqual(map({ log, propertyImages, currentPropertyImageId: 'empty' }).maps.map((m) => m.imageId), ['new', 'mid', 'cur', 'old']);
});

test('an unusable location, or one on an image that is gone, is no location', () => {
  const log = [at(0.5, 0.5, 'gone'), at('0.5', 0.5), at(NaN, 0.5), at(0.5, Infinity), at(-0.01, 0.5), at(0.5, 1.01),
    { loc: null }, { loc: 'x' }, { loc: { img: 'a' } }, {}].map((over) => entry('Census', over));
  const r = map({ log });
  assert.deepEqual([r.maps.length, r.pinned, r.unpinned, r.reason], [0, 0, log.length, 'no-pins']);
  assert.equal(map({ log: [entry('Census', at(0, 0)), entry('Census', at(1, 1))] }).pinned, 2, 'the edges are on the image');
});

test('entries of one practice at one spot share a marker; other practices there have their own', () => {
  const log = [entry('Census', at(0.12341, 0.5)), entry('Census', at(0.12342, 0.5)), entry('Census', at(0.1236, 0.5)),
    entry('Predator Control', at(0.1234, 0.5)), entry('Sighting', at(0.1234, 0.5))];
  const [m] = map({ log }).maps;
  assert.deepEqual(m.markers.map((k) => [k.code, k.x, k.y, k.count]),
    [['3', 0.1234, 0.5, 1], ['7', 0.1234, 0.5, 2], ['7', 0.1236, 0.5, 1], ['•', 0.1234, 0.5, 1]]);
  assert.equal(m.pinned, 5);
});

test('codes 1 to 7 are the numbers on the printed Part IV headings, each with its own colour', () => {
  // e.g. <div class="activity-header">5. PROVIDING SUPPLEMENTAL FOOD</div>
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'print-helpers.js'), 'utf8');
  const headings = [...source.matchAll(/class="activity-header">(\d)\. ([A-Z ]+)</g)].map((h) => [h[1], h[2]]);
  assert.equal(headings.length, 7);
  for (const p of P.PRACTICES) {
    const heading = headings.find((h) => h[1].endsWith(p.toUpperCase()));
    assert.ok(heading, 'Part IV has a heading for ' + p);
    assert.equal(CODES[p], heading[0], p);
  }
  const log = P.PRACTICES.map((p) => entry(p, at(0.5, 0.5))).reverse();
  const [m] = map({ log }).maps;
  assert.deepEqual(m.legend.map((g) => [g.code, g.practice]),
    P.PRACTICES.map((p) => [CODES[p], p]).sort((a, b) => a[0] - b[0]));
  assert.deepEqual(m.markers.map((k) => k.code), ['1', '2', '3', '4', '5', '6', '7']);
  assert.deepEqual(Object.keys(COLORS), ['1', '2', '3', '4', '5', '6', '7', '•']);
  assert.equal(new Set(Object.values(COLORS)).size, 8);
});

test('the legend uses the words of the printed Part II', async () => {
  const browser = await createBrowser({ scripts: ['ui.js', 'print-helpers.js'] });
  const printed = [...browser.run('renderQualifying({})').matchAll(/<\/span> ([^<]+)<\/div>/g)].map((m) => m[1].replace(/\.$/, ''));
  const [m] = map({ log: P.PRACTICES.map((p) => entry(p, at(0.5, 0.5))) }).maps;
  assert.deepEqual(P.PRACTICES.map((p) => m.legend.find((g) => g.practice === p).label), printed);
});

test('practices.js decides which practice an entry belongs to; the rest are other entries', () => {
  const log = [entry('Harvest', at(0.1, 0.1)), entry('Purchase', { 'pu-practice': 'Supplemental Food', ...at(0.2, 0.2) }),
    entry('Purchase', at(0.3, 0.3)), entry('General', at(0.4, 0.4)), entry('Sighting')];
  const [m] = map({ log }).maps;
  assert.deepEqual(m.legend.map((g) => [g.code, g.practice, g.entries, g.shown]),
    [['5', 'Supplemental Food', 1, 1], ['7', 'Census', 1, 1], ['•', '', 3, 2]]);
  assert.equal(row(m, '•').label, 'Other entries');
});

test('the legend lists a practice that has entries but none on the map', () => {
  const log = [entry('Census', at(0.1, 0.1)), entry('Predator Control'), entry('Predator Control', at(0.1, 0.1, 'b'))];
  const r = map({ log, propertyImages: [image('a'), image('b')] });
  assert.deepEqual(r.maps.map((m) => [row(m, '3').entries, row(m, '3').shown]), [[2, 0], [2, 1]]);
  assert.equal(row(r.maps[0], '1'), undefined);
});

test('a route is drawn on its image when an included census entry used it', () => {
  const routes = [route('r1'), route('r2', { imageId: 'b' }), route('unused'), route('excluded'), route('wrongType'),
    route('noImage', { imageId: 'gone' }), route('tooShort', { points: [{ x: 0.1, y: 0.1 }, { x: 5, y: 0 }] })];
  const used = (id, over) => entry('Census', { 'ce-routeId': id, ...over });
  const log = [used('r1'), used('r1', at(0.5, 0.5)), used('r2'), used('excluded', { id: 'x' }), used('noImage'), used('tooShort'),
    used('r2', { datetime: '2024-01-01' }), entry('Sighting', { 'ce-routeId': 'wrongType' })];
  const r = map({ log, routes, propertyImages: [image('a'), image('b')], excludedLogIds: ['x'] });
  assert.deepEqual(r.maps.map((m) => m.routes), [
    [{ id: 'r1', name: 'Route r1', code: 'A', points: routes[0].points, counts: 2 }],
    [{ id: 'r2', name: 'Route r2', code: 'A', points: routes[1].points, counts: 1 }]
  ]);
  assert.deepEqual([r.pinned, r.unpinned, r.routed], [1, 5, 2]);
  assert.deepEqual([r.maps[1].markers, r.maps[1].pinned, r.reason], [[], 0, ''], 'a route alone is enough for a map');
});

test('routes on one map are lettered', () => {
  const routes = Array.from({ length: 28 }, (_, i) => route('r' + i));
  const [m] = map({ routes, log: routes.map((r) => entry('Census', { 'ce-routeId': r.id })) }).maps;
  assert.deepEqual([0, 1, 25, 26, 27].map((i) => m.routes[i].code), ['A', 'B', 'Z', 'AA', 'AB']);
});

test('the reason says why there is no map', () => {
  const log = [entry('Census', at(0.5, 0.5))];
  assert.equal(map({ log }).reason, '');
  for (const propertyImages of [[], undefined, [null, {}, { id: 'a' }]]) {
    const r = map({ log, propertyImages });
    assert.deepEqual([r.reason, r.maps, r.pinned, r.unpinned], ['no-image', [], 0, 1]);
  }
  assert.equal(map({ log: [] }).reason, 'no-pins');
  assert.equal(map({ log, excludedLogIds: [log[0].id] }).reason, 'no-pins');
});

test('malformed data does not throw', () => {
  const unprintable = { toString: 'x', valueOf: 1 }; // can't be made a string
  const odd = [null, undefined, 5, 'x', [], {}, unprintable, { id: unprintable, name: unprintable, filename: 'f.jpg' }];
  build();
  for (const bad of [...odd, odd]) {
    build({ year: YEAR, log: bad, excludedLogIds: bad, propertyImages: bad, currentPropertyImageId: bad, routes: bad });
    map({ log: [entry('Census', { loc: bad, 'ce-routeId': bad }), entry(bad, at(0.5, 0.5))], routes: [bad, route('x', { id: bad }), route('r', { points: bad })] });
    map({ log: [entry('Census', { 'ce-routeId': 'r' })], routes: [route('r', { points: odd, name: bad })] });
  }
  const m = map({ log: [entry('Census', { ...at(0.1, 0.1, '__proto__'), 'ce-routeId': 'r' })],
    propertyImages: [image('__proto__', { name: 7 })], routes: [route('r', { imageId: '__proto__', name: {} })] }).maps[0];
  assert.deepEqual([m.name, m.routes[0].name, m.markers.length], ['Property image', 'Unnamed route', 1]);
});

test('it works as a page script, from the stored data and report', async () => {
  const b = await createBrowser({ scripts: ['report-map.js', 'report-check.js', 'practices.js'] });
  const data = { log: [entry('Census', at(0.5, 0.5)), entry('Harvest', { id: 'x' })], propertyImages: [image('a')],
    currentPropertyImageId: 'a', routes: [], practices: 'not the API' };
  const report = { excludedLogIds: ['x'] };
  const expected = map({ log: data.log, excludedLogIds: ['x'] });
  assert.deepEqual(forReport(data, report, YEAR), expected);
  assert.deepEqual(plain(b.window.ReportMap.forReport(data, report, YEAR)), expected);
});
