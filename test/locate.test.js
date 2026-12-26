// Reading the device's position: which reading is kept, and how it can fail.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/locate.js');
const { createBrowser, settle } = require('./harness');

// A stand-in for navigator.geolocation, driven by hand.
function fakeGps() {
  const gps = {
    watching: 0, cleared: [], options: null,
    watchPosition(ok, fail, options) {
      gps.options = options;
      gps.fix = (accuracy, latitude = 30.2, longitude = -98.4) => ok({ coords: { latitude, longitude, accuracy }, timestamp: 0 });
      gps.fail = (code) => fail({ code, message: 'raw browser text' });
      gps.watching++;
      return 0; // a valid id that is easy to mistake for "none"
    },
    clearWatch(id) { gps.cleared.push(id); gps.watching--; }
  };
  return gps;
}

// Start a read under mock timers and record how it ends.
function start(t, opts = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-03-02T15:00:00Z') });
  const gps = fakeGps();
  const run = { gps, progress: [], result: null, error: null };
  run.job = L.get({ geolocation: gps, onProgress: (r) => run.progress.push(r.acc), ...opts });
  run.job.then((r) => { run.result = r; }, (e) => { run.error = e; });
  run.after = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  run.ended = () => !!(run.result || run.error);
  return run;
}

function assertFailed(run, code) {
  assert.equal(run.result, null);
  assert.deepEqual(Object.keys(run.error), ['code', 'message']);
  assert.equal(run.error.code, code);
  assert.match(run.error.message, /^[A-Z].*\.$/);
  assert.doesNotMatch(run.error.message, /raw browser text/);
  assert.deepEqual(run.gps.cleared, [0]);
}

test('a good reading after a poor one ends it at once', async (t) => {
  const run = start(t);
  assert.deepEqual(run.gps.options, { enableHighAccuracy: true, maximumAge: 0 });
  run.gps.fix(60, 1, 2);
  await run.after(1000);
  assert.equal(run.ended(), false);
  run.gps.fix(10, 30.25, -98.5);
  await run.after(0);
  assert.deepEqual(run.result, { lat: 30.25, lon: -98.5, acc: 10, at: '2026-03-02T15:00:01.000Z' });
  assert.deepEqual(run.progress, [60, 10]);
  assert.deepEqual(run.gps.cleared, [0]);
});

test('only poor readings: the best one, settleMs after the first', async (t) => {
  const run = start(t);
  await run.after(5000);
  for (const acc of [90, 40, 70, 40]) run.gps.fix(acc);
  assert.deepEqual(run.progress, [90, 40], 'only improvements are reported');
  await run.after(7999);
  assert.equal(run.ended(), false);
  await run.after(1);
  assert.equal(run.result.acc, 40);
  assert.deepEqual(run.gps.cleared, [0]);
});

test('a late first reading does not stretch the overall limit', async (t) => {
  const run = start(t);
  await run.after(20000);
  run.gps.fix(80);
  await run.after(5000);
  assert.equal(run.result.acc, 80);
});

test('goodEnough, settleMs and timeoutMs can be set', async (t) => {
  const run = start(t, { goodEnough: 50 });
  run.gps.fix(50);
  await run.after(0);
  assert.equal(run.result.acc, 50);

  t.mock.timers.reset();
  const quick = start(t, { settleMs: 100 });
  quick.gps.fix(50);
  await quick.after(100);
  assert.equal(quick.result.acc, 50);

  t.mock.timers.reset();
  const brief = start(t, { timeoutMs: 100 });
  await brief.after(100);
  assertFailed(brief, 'timeout');
});

test('nothing at all: timeout', async (t) => {
  const run = start(t);
  await run.after(24999);
  assert.equal(run.ended(), false);
  await run.after(1);
  assertFailed(run, 'timeout');
});

test('permission refused: denied, at once', async (t) => {
  const run = start(t);
  run.gps.fail(1);
  await run.after(0);
  assertFailed(run, 'denied');
});

test('no position: unavailable, unless one still comes', async (t) => {
  const run = start(t);
  run.gps.fail(2);
  run.gps.fail(2);
  await run.after(7999);
  assert.equal(run.ended(), false);
  await run.after(1);
  assertFailed(run, 'unavailable');

  t.mock.timers.reset();
  const later = start(t);
  later.gps.fail(2);
  await later.after(5000);
  later.gps.fix(30);
  later.gps.fail(2);
  await later.after(8000);
  assert.equal(later.result.acc, 30);
});

test('an error after a reading keeps the reading', async (t) => {
  const run = start(t);
  run.gps.fix(30);
  run.gps.fail(1);
  await run.after(0);
  assert.equal(run.result.acc, 30);
});

test('cancel turns the GPS off and nothing follows', async (t) => {
  const run = start(t);
  run.gps.fix(60);
  run.job.cancel();
  run.job.cancel();
  assert.deepEqual(run.gps.cleared, [0]);
  run.gps.fix(5);
  run.gps.fail(1);
  await run.after(60000);
  assert.equal(run.ended(), false);
  assert.deepEqual(run.progress, [60]);
});

test('a callback inside watchPosition still clears the watch', async () => {
  for (const [send, code] of [[(ok) => ok({ coords: { latitude: 30, longitude: -98, accuracy: 4 } })], [(ok, fail) => fail({ code: 1 }), 'denied']]) {
    const cleared = [];
    const job = L.get({ geolocation: { watchPosition(ok, fail) { send(ok, fail); return 7; }, clearWatch: (id) => cleared.push(id) } });
    if (code) await assert.rejects(job, { code });
    else assert.equal((await job).acc, 4);
    assert.deepEqual(cleared, [7]);
  }
});

test('an unusable reading is ignored', async (t) => {
  const run = start(t);
  run.gps.fix(NaN);
  run.gps.fix(5, NaN);
  await run.after(25000);
  assertFailed(run, 'timeout');
});

test('describe', () => {
  assert.equal(L.describe({ acc: 8 }), 'accurate to about 26 ft');
  for (const r of [null, {}, { acc: null }]) assert.equal(L.describe(r), '');
});

test('as a page script: support, and loading it twice', async () => {
  const b = await createBrowser({ scripts: ['locate.js', 'geo.js', 'locate.js'] });
  const w = b.window;
  assert.equal(w.Locate.supported(), false);
  const err = await w.Locate.get().then(() => null, (e) => e);
  assert.equal(err.code, 'unsupported');
  w.navigator.geolocation = fakeGps();
  assert.equal(w.Locate.supported(), false, 'not without https');
  w.isSecureContext = true;
  assert.equal(w.Locate.supported(), true);
  assert.equal(w.Locate.describe({ acc: 8 }), 'accurate to about 26 ft');
});

test('describe without geo.js', async () => {
  const b = await createBrowser({ scripts: ['locate.js'] });
  assert.equal(b.window.Locate.describe({ acc: 8 }), '');
});
