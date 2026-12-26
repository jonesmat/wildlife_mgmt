// Tying a property image to the ground: coordinates as text, the fit, and using it.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../public/geo.js');
const { createBrowser } = require('./harness');

const RAD = Math.PI / 180;
const M_PER_DEG = 6371008.8 * RAD;

// A made-up image whose true position is known: `width` metres across, its top
// pointing to compass bearing `rotation`, its centre at `lat`, `lon`. Worked
// out with a bearing and a distance, separately from the way geo.js does it.
function truth({ aspect = 1.6, width = 2400, rotation = 23, lat = 30.2672, lon = -98.4 } = {}) {
  const height = width / aspect;
  return {
    aspect, width, rotation,
    ground(x, y) {
      const right = (x - 0.5) * width, up = (0.5 - y) * height;
      const bearing = Math.atan2(right, up) + rotation * RAD, d = Math.hypot(right, up);
      return {
        lat: lat + d * Math.cos(bearing) / M_PER_DEG,
        lon: lon + d * Math.sin(bearing) / (M_PER_DEG * Math.cos(lat * RAD))
      };
    },
    point(x, y, east = 0, north = 0) {
      return { x, y, ...shift(this.ground(x, y), east, north) };
    }
  };
}

function shift({ lat, lon }, east, north) {
  return { lat: lat + north / M_PER_DEG, lon: lon + east / (M_PER_DEG * Math.cos(lat * RAD)) };
}

const SPOTS = [[0.1, 0.15], [0.9, 0.8], [0.85, 0.1], [0.15, 0.9], [0.5, 0.45]];
const CHECKS = [[0, 0], [1, 0], [0, 1], [1, 1], [0.3, 0.6], [0.7, 0.25], [0.5, 0.95]];
const codes = (f) => f.warnings.map((w) => w.code);
const near = (actual, expected, within, label) =>
  assert.ok(Math.abs(actual - expected) <= within, (label || '') + ' ' + actual + ' is not within ' + within + ' of ' + expected);

// The largest error in metres, over CHECKS, of placing a known ground point.
function worstError(t, model) {
  return Math.max(...CHECKS.map(([x, y]) => {
    const g = t.ground(x, y), p = G.toImage(model, g.lat, g.lon);
    return Math.hypot((p.x - x) * t.width, (p.y - y) * t.width / t.aspect);
  }));
}

test('it works as a page script', async () => {
  const b = await createBrowser({ scripts: ['store.js', 'geo.js'] });
  assert.deepEqual(Object.keys(b.window.GeoFit), Object.keys(G));
  assert.equal(b.window.GeoFit.status(undefined).calibrated, false);
});

// ── Coordinates and distances ──

test('parseCoords reads the forms people paste', () => {
  const austin = { lat: 30.2672, lon: -97.7431 };
  const cases = {
    '30.2672, -97.7431': austin,
    '30.2672,-97.7431': austin,
    '  30.2672   -97.7431 ': austin,
    '30.2672\u00a0-97.7431': austin,
    '30.2672, \u221297.7431': austin,
    '30.2672°, -97.7431°': austin,
    '30.2672° -97.7431°': austin,
    '30.2672° N, 97.7431° W': austin,
    '30.2672°N 97.7431°W': austin,
    '30.2672n 97.7431w': austin,
    'N 30.2672 W 97.7431': austin,
    'N30.2672, W97.7431': austin,
    'W 97.7431 N 30.2672': austin,
    '97.7431 W, 30.2672 N': austin,
    '30.2672 N, -97.7431 W': austin,
    '30.2672 N, -97.7431 E': { lat: 30.2672, lon: 97.7431 },
    '-30.5 S, 20 E': { lat: -30.5, lon: 20 },
    '30, -97': { lat: 30, lon: -97 },
    '90, -180': { lat: 90, lon: -180 },
    '30°16\'01.9"N 97°44\'35.2"W': { lat: 30 + 16 / 60 + 1.9 / 3600, lon: -(97 + 44 / 60 + 35.2 / 3600) },
    '30°16\u203201.9\u2033N 97°44\u203235.2\u2033W': { lat: 30 + 16 / 60 + 1.9 / 3600, lon: -(97 + 44 / 60 + 35.2 / 3600) },
    '30° 16\u2019 01.9\u201d N, 97° 44\u2019 35.2\u201d W': { lat: 30 + 16 / 60 + 1.9 / 3600, lon: -(97 + 44 / 60 + 35.2 / 3600) },
    '30°16\'01.9\'\'N 97°44\'35.2\'\'W': { lat: 30 + 16 / 60 + 1.9 / 3600, lon: -(97 + 44 / 60 + 35.2 / 3600) },
    '30°16\'01.9" -97°44\'35.2"': { lat: 30 + 16 / 60 + 1.9 / 3600, lon: -(97 + 44 / 60 + 35.2 / 3600) },
    '30 16 1.9 N 97 44 35.2 W': { lat: 30 + 16 / 60 + 1.9 / 3600, lon: -(97 + 44 / 60 + 35.2 / 3600) },
    '30 16.032 N, 97 44.586 W': { lat: 30 + 16.032 / 60, lon: -(97 + 44.586 / 60) },
    'N 30° 16.032\' W 97° 44.586\'': { lat: 30 + 16.032 / 60, lon: -(97 + 44.586 / 60) },
    '30 16.032, -97 44.586': { lat: 30 + 16.032 / 60, lon: -(97 + 44.586 / 60) },
    '-0 30, 10': { lat: -0.5, lon: 10 }
  };
  for (const [text, expected] of Object.entries(cases)) {
    const got = G.parseCoords(text);
    assert.ok(got, text);
    near(got.lat, expected.lat, 1e-9, text);
    near(got.lon, expected.lon, 1e-9, text);
  }
});

test('parseCoords refuses anything else', () => {
  for (const text of [
    '', '   ', 'Austin', '30.2672', '30.2672,', ', -97.7431', '91, 0', '-90.1, 0', '30, 181', '95 N, 97 W', '30 N, 181 W',
    '30 60 N, 97 44 W', '30 16 60 N, 97 44 35 W', '30 16 01 N, 97 61 35 W', '30.5 16 N, 97 44 W', '30 16.5 10 N, 97 44 35 W',
    '30 N, 97 N', '30 W, 97 W', '30.2672 N, 97.7431', '30.2672, 97.7431 W', 'N 30 N, 97 W', 'N 30.2672 97.7431',
    '30 16 97 44', '30 97 44', '30, -97, 200', '30,2672 -97,7431', '30.2672 -97.7431 here', 'at 30.2672, -97.7431',
    '30.2672, -97.7431, 15z', '30.26.72, -97.7431', '--30, -97', '30.2672\', -97.7431', '30°16"N 97°44"W', '1e1, 2', '30.2672° -97',
    '9'.repeat(200), null, undefined, 30, {}
  ]) assert.equal(G.parseCoords(text), null, String(text));
});

test('formatCoords gives five decimals, and parses back', () => {
  assert.equal(G.formatCoords(30.2672, -97.7431), '30.26720, -97.74310');
  assert.deepEqual(G.parseCoords(G.formatCoords(30.2672, -97.7431)), { lat: 30.2672, lon: -97.7431 });
});

test('distance', () => {
  near(G.distance({ lat: 30, lon: -98 }, { lat: 31, lon: -98 }), 111195, 1);
  // Austin to San Antonio city halls, about 118 km.
  near(G.distance({ lat: 30.2649, lon: -97.7470 }, { lat: 29.4246, lon: -98.4951 }), 118000, 1000);
  assert.equal(G.distance({ lat: 30, lon: -98 }, { lat: 30, lon: -98 }), 0);
});

test('formatDistance rounds to suit the size', () => {
  const feet = (ft) => G.formatDistance(ft * 0.3048);
  assert.equal(G.formatDistance(8), 'about 26 ft');
  assert.equal(G.formatDistance(0), 'less than 1 ft');
  assert.equal(feet(0.4), 'less than 1 ft');
  assert.equal(feet(0.6), 'about 1 ft');
  assert.deepEqual([0, 99.4, 99.6, 104, 106, 994, 999].map(feet),
    ['less than 1 ft', 'about 99 ft', 'about 100 ft', 'about 100 ft', 'about 110 ft', 'about 990 ft', 'about 1,000 ft']);
  assert.deepEqual([1001, 2112, 5280, 52800, 5280000].map(feet),
    ['about 0.2 mi', 'about 0.4 mi', 'about 1 mi', 'about 10 mi', 'about 1,000 mi']);
  for (const v of [NaN, Infinity, null, undefined, '5']) assert.equal(G.formatDistance(v), '', String(v));
});

test('validPoint', () => {
  const p = { x: 0, y: 1, lat: 30, lon: -98 };
  assert.equal(G.validPoint(p), true);
  for (const bad of [null, {}, { ...p, x: -0.01 }, { ...p, y: 1.01 }, { ...p, x: '0' }, { ...p, lat: 91 }, { ...p, lon: -181 }, { ...p, lat: NaN }]) {
    assert.equal(G.validPoint(bad), false, JSON.stringify(bad));
  }
});

// ── The fit ──

for (const [name, options] of [
  ['rotated 23°', {}],
  ['north-up', { rotation: 0 }],
  ['turned well anticlockwise', { rotation: -140 }],
  ['very wide', { aspect: 3, rotation: 40 }],
  ['tall', { aspect: 0.5, width: 900, rotation: 5 }]
]) {
  for (const n of [2, 3, 5]) {
    test('exact points recover the image: ' + name + ', ' + n + ' points', () => {
      const t = truth(options);
      const f = G.fit(SPOTS.slice(0, n).map(([x, y]) => t.point(x, y)), t.aspect);
      assert.equal(f.ok, true);
      assert.equal(f.n, n);
      near(f.metersPerWidth, t.width, 0.5);
      near(f.rotationDeg, t.rotation, 0.02);
      near(f.rms, 0, 0.1);
      assert.equal(f.residuals.length, n);
      assert.equal(f.worst === null, n === 2);
      assert.deepEqual(codes(f), n === 2 ? ['two-points'] : []);

      const model = JSON.parse(JSON.stringify(f.model));
      const error = worstError(t, model);
      assert.ok(error < 0.5, 'error ' + error + ' m');
      for (const [x, y] of CHECKS) {
        const g = G.toGround(model, x, y), back = G.toImage(model, g.lat, g.lon);
        near(back.x, x, 1e-6);
        near(back.y, y, 1e-6);
        assert.equal(back.inside, true, 'the edge counts as inside');
        assert.ok(G.distance(g, t.ground(x, y)) < 0.5);
      }
    });
  }
}

test('readings a few metres out place things a few metres out', () => {
  const t = truth();
  const noise = [[3, -2], [-4, 1], [2, 4], [-1, -3], [1, 2]];
  for (const n of [2, 3, 5]) {
    const f = G.fit(SPOTS.slice(0, n).map(([x, y], i) => t.point(x, y, ...noise[i])), t.aspect);
    const error = worstError(t, f.model);
    assert.ok(error > 0.5 && error < 8, n + ' points: ' + error + ' m');
    if (n === 2) near(f.rms, 0, 1e-6);
    else assert.ok(f.rms > 0.5 && f.rms < 5, 'rms ' + f.rms);
    assert.ok(!codes(f).includes('point-off'));
  }
});

test('a wrong point is reported by number and distance', () => {
  const t = truth();
  const spots = [[0.1, 0.5], [0.9, 0.5], [0.5, 0.4], [0.5, 0.9], [0.2, 0.1]];
  const pts = (n, east) => spots.slice(0, n).map(([x, y], i) => t.point(x, y, i === 2 ? east : 0));

  const three = G.fit(pts(3, 200), t.aspect);
  assert.equal(three.worst.index, 2);
  assert.equal(three.worst.metres, Math.max(...three.residuals));
  const first = three.warnings.find((w) => w.code === 'point-off');
  assert.equal(first.message, 'Point 3 is ' + G.formatDistance(three.worst.metres) + ' away from where the points together put it. ' +
    'With three points any one of them could be the wrong one, so check all three or add a fourth.');

  const five = G.fit(pts(5, 200), t.aspect);
  assert.equal(five.worst.index, 2);
  assert.match(five.warnings.find((w) => w.code === 'point-off').message, /^Point 3 is about .* Check its spot on the image and its coordinates\.$/);
});

test('point-off allows for a point\'s own reported accuracy', () => {
  const t = truth();
  const pts = [t.point(0.1, 0.5), t.point(0.9, 0.5), t.point(0.5, 0.4, 60)];
  const off = (list) => G.fit(list, t.aspect).warnings.filter((w) => w.code === 'point-off').map((w) => w.message.slice(0, 7));
  assert.equal(off(pts)[0], 'Point 3');
  assert.equal(off(pts.map((p) => ({ ...p, acc: 5 })))[0], 'Point 3', 'a good accuracy does not lower the limit below 15 m');
  assert.deepEqual(off(pts.map((p) => ({ ...p, acc: 40 }))), []);
});

// Three points share an error out by the triangle's shape alone, so the point
// that looks worst need not be the wrong one. Hence the message for three.
test('three points cannot say which of them is wrong', () => {
  const t = truth();
  const spots = [[0.1, 0.5], [0.9, 0.5], [0.5, 0.4]];
  for (const wrong of [0, 1, 2]) {
    const f = G.fit(spots.map(([x, y], i) => t.point(x, y, i === wrong ? 200 : 0)), t.aspect);
    assert.equal(f.worst.index, 2, 'point ' + (wrong + 1) + ' is wrong');
  }
});

test('points close together on the image work, with a warning', () => {
  const t = truth();
  const f = G.fit([t.point(0.5, 0.5), t.point(0.6, 0.5)], t.aspect);
  assert.equal(f.ok, true);
  assert.deepEqual(codes(f), ['two-points', 'short-baseline']);
  assert.deepEqual(codes(G.fit([t.point(0.4, 0.5), t.point(0.6, 0.5)], t.aspect)), ['two-points']);
});

test('points that cannot be fitted say why', () => {
  const t = truth();
  const a = t.point(0.1, 0.1), b = t.point(0.9, 0.9);
  const mirrored = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => ({ x, y, ...truth({ aspect: 1, rotation: 0 }).ground(1 - x, y) }));
  const cases = [
    ['too-few', [], 1.6], ['too-few', [a], 1.6], ['too-few', undefined, 1.6],
    ['no-aspect', [a, b], undefined], ['no-aspect', [a, b], 0], ['no-aspect', [a, b], NaN], ['no-aspect', [a, b], '1.6'],
    ['bad-point', [a, { ...b, x: 1.2 }], 1.6], ['bad-point', [a, null], 1.6], ['bad-point', [a, b, { ...b, lat: null }], 1.6],
    ['bad-point', mirrored, 1],
    ['too-close', [a, a], 1.6],
    ['too-close', [a, { ...b, ...shift(a, 3, 0) }], 1.6],
    ['too-close', [a, { ...b, x: 0.11, y: 0.11 }], 1.6]
  ];
  for (const [reason, points, aspect] of cases) {
    const f = G.fit(points, aspect);
    assert.deepEqual([f.ok, f.reason], [false, reason], JSON.stringify(points));
    assert.match(f.message, /^[A-Z].*\.$/);
  }
});

// ── Using it ──

test('a spot outside the image reports how far and which way', () => {
  const t = truth({ rotation: 0, width: 1600 }); // 1600 m x 1000 m
  const { model } = G.fit(SPOTS.map(([x, y]) => t.point(x, y)), t.aspect);
  for (const [x, y, metres, bearing] of [
    [0.5, -0.1, 100, 'north'], [1.1, 0.5, 160, 'east'], [0.5, 1.2, 200, 'south'], [-0.05, 0.5, 80, 'west'],
    [1.1, -0.16, Math.hypot(160, 160), 'north-east'], [-0.1, 1.16, Math.hypot(160, 160), 'south-west'],
    [1.1, 1.16, Math.hypot(160, 160), 'south-east'], [-0.1, -0.16, Math.hypot(160, 160), 'north-west']
  ]) {
    const g = t.ground(x, y), p = G.toImage(model, g.lat, g.lon);
    assert.deepEqual([p.inside, p.bearing], [false, bearing], x + ',' + y);
    near(p.outsideMetres, metres, 0.5, bearing);
    near(p.x, x, 1e-3);
    near(p.y, y, 1e-3);
  }
  const g = t.ground(0.5, 0.5), inside = G.toImage(model, g.lat, g.lon);
  assert.deepEqual([inside.inside, inside.outsideMetres, inside.bearing], [true, 0, '']);
});

test('the direction outside a turned image is the compass one', () => {
  const t = truth({ rotation: 90 }); // the top of the image faces east
  const { model } = G.fit(SPOTS.map(([x, y]) => t.point(x, y)), t.aspect);
  const g = t.ground(0.5, -0.1);
  assert.equal(G.toImage(model, g.lat, g.lon).bearing, 'east');
});

test('accuracyFraction is a share of the width', () => {
  const t = truth({ width: 2000 });
  const { model } = G.fit(SPOTS.map(([x, y]) => t.point(x, y)), t.aspect);
  near(G.accuracyFraction(model, 20), 0.01, 1e-5);
  for (const v of [NaN, Infinity, null, undefined]) assert.equal(G.accuracyFraction(model, v), 0);
});

test('nearest finds the closest spot on a turned image', () => {
  const t = truth({ aspect: 1.7, rotation: 37 });
  const { model } = G.fit(SPOTS.map(([x, y]) => t.point(x, y)), t.aspect);
  const spots = [{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.51 }, { x: 0.52, y: 0.5 }, { x: 0.8, y: 0.8 }];
  const here = t.ground(0.5, 0.5);
  // Spot 1 is 1% of the height away (14 m), spot 2 is 2% of the width (48 m).
  const got = G.nearest(model, spots, here.lat, here.lon);
  assert.equal(got.index, 1);
  assert.equal(got.metres, G.distance(G.toGround(model, 0.5, 0.51), here));
  near(got.metres, 0.01 * t.width / t.aspect, 0.5);
  assert.equal(G.nearest(model, [spots[3], spots[0], spots[2]], here.lat, here.lon).index, 2);
  assert.equal(G.nearest(model, [spots[0], spots[1], { ...spots[1] }], here.lat, here.lon).index, 1, 'the first of a tie');

  const outside = t.ground(0.5, 1.01);
  const edge = G.nearest(model, [{ x: 0.5, y: 1 }], outside.lat, outside.lon);
  near(edge.metres, 0.01 * t.width / t.aspect, 0.5, 'a reading off the image');
});

test('nearest ignores spots it cannot use', () => {
  const t = truth();
  const { model } = G.fit(SPOTS.map(([x, y]) => t.point(x, y)), t.aspect);
  const here = t.ground(0, 0);
  const bad = [null, undefined, {}, 'x', { x: NaN, y: 0 }, { x: 0, y: Infinity }, { x: '0', y: 0 }, { x: -0.01, y: 0 }, { x: 0, y: 1.01 }];
  for (const spots of [[], undefined, null, bad]) assert.equal(G.nearest(model, spots, here.lat, here.lon), null);
  assert.equal(G.nearest(model, [...bad, { x: 0.9, y: 0.9 }], here.lat, here.lon).index, bad.length, 'index is into the list given');
  assert.equal(G.nearest(model, [{ x: 0, y: 0 }], NaN, here.lon), null);
});

test('nearRange grows with a rougher reading, up to a point', () => {
  assert.deepEqual([G.NEAR_MIN_M, G.NEAR_MAX_M, G.NEAR_DEFAULT_M], [30, 100, 30]);
  for (const acc of [undefined, null, NaN, Infinity, -5, 0, '45']) assert.equal(G.nearRange(acc), G.NEAR_DEFAULT_M, String(acc));
  assert.deepEqual([5, 30, 45, 100, 400].map(G.nearRange), [G.NEAR_MIN_M, 30, 45, 100, G.NEAR_MAX_M]);
});

test('status sums up what is stored', () => {
  const t = truth();
  const a = t.point(0.1, 0.1), b = t.point(0.9, 0.9);
  for (const geo of [undefined, null, 'x', {}, { aspect: 1.6 }, { aspect: 1.6, points: 'x' }]) {
    const s = G.status(geo);
    assert.deepEqual([s.calibrated, s.n, s.fit.ok, s.fit.reason], [false, 0, false, 'too-few']);
  }
  assert.deepEqual([G.status({ aspect: 1.6, points: [a] }).calibrated, G.status({ aspect: 1.6, points: [a] }).n], [false, 1]);
  const s = G.status({ aspect: 1.6, points: [a, null, { ...b, x: 9 }, b] });
  assert.deepEqual([s.calibrated, s.n, s.fit.ok], [true, 2, true]);
  assert.equal(G.status({ points: [a, b] }).fit.reason, 'no-aspect');
});

test('carry moves a calibration onto a replacement image', () => {
  const t = truth();
  const extra = (i) => ({ id: 'p' + i, acc: i, source: 'gps', at: '2026-01-0' + (i + 1) });
  const geo = { aspect: t.aspect, points: SPOTS.map(([x, y], i) => ({ ...t.point(x, y), ...extra(i) })) };
  assert.deepEqual(G.carry(geo, [1, 0, 0, 0, 1, 0], t.aspect), geo);

  // The new image is the old one's left 70%, so it loses the points at 0.9 and 0.85.
  const m = [1 / 0.7, 0, 0, 0, 1, 0], aspect = t.aspect * 0.7;
  const carried = G.carry(geo, m, aspect);
  assert.equal(carried.aspect, aspect);
  assert.deepEqual(carried.points.map((p) => p.id), ['p0', 'p3', 'p4']);
  assert.deepEqual(carried.points[0], { ...geo.points[0], x: 0.143 });
  const g = t.ground(0.35, 0.3), p = G.toImage(G.status(carried).fit.model, g.lat, g.lon);
  near(p.x, 0.5, 0.002);
  near(p.y, 0.3, 0.002);

  assert.equal(G.carry(geo, [1 / 0.12, 0, 0, 0, 1, 0], 0.2), null, 'one point left');
  assert.deepEqual(G.carry(geo, [1, 0, 0.1015, 0, 1, 0], 1.6).points.map((q) => q.x), [0.202, 1, 0.952, 0.252, 0.602], 'just past the edge is forgiven');
  for (const bad of [0, -1, NaN, undefined, '1.6']) assert.equal(G.carry(geo, m, bad), null, String(bad));
  assert.equal(G.carry(undefined, m, 1.6), null);
  assert.equal(G.carry(geo, [1, 0, 0], 1.6), null);
});
