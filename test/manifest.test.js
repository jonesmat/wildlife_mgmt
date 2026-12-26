// Installing to the home screen: the web app manifest, its place in the
// service worker's offline shell, and the appInstall helper in ui.js.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PUBLIC, createBrowser } = require('./harness');

const ORIGIN = 'http://localhost:3000';
const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'manifest.webmanifest'), 'utf8'));
const pathOf = (url) => new URL(url, ORIGIN).pathname;

// sw.js in a bare worker scope that is offline, with `cached` in its cache.
function loadWorker(cached = {}) {
  const handlers = {};
  const context = vm.createContext({
    URL, Response,
    addEventListener: (type, fn) => { handlers[type] = fn; },
    location: new URL(ORIGIN),
    fetch: () => Promise.reject(new TypeError('offline')),
    // Exact match, query string included, as the real Cache API does it.
    caches: { match: async (r) => cached[typeof r === 'string' ? r : r.url.slice(ORIGIN.length)] }
  });
  vm.runInContext('var self = globalThis;', context);
  vm.runInContext(fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8'), context, { filename: 'sw.js' });
  return {
    shell: [...context.SHELL],
    open(url) {
      let answer;
      handlers.fetch({
        request: { url: ORIGIN + url, method: 'GET', mode: 'navigate' },
        respondWith: (p) => { answer = p; }
      });
      return answer;
    }
  };
}

test('the manifest has what a browser needs to install the app', () => {
  for (const key of ['name', 'short_name', 'description', 'lang', 'background_color']) assert.ok(manifest[key], key);
  assert.ok(manifest.short_name.length <= 12, 'short_name is cut off under the icon past 12 characters');
  assert.match(manifest.name, /unofficial/i);
  assert.deepEqual([manifest.id, manifest.start_url, manifest.scope, manifest.display], ['/', '/', '/', 'standalone']);
  assert.ok(!('orientation' in manifest), 'the map and tables need landscape');
  for (const key of ['theme_color', 'background_color']) assert.match(manifest[key], /^#[0-9a-f]{6}$/i);
  const has = (sizes, purpose) => manifest.icons.some((i) => i.sizes === sizes && i.purpose === purpose);
  assert.ok(has('192x192', 'any') && has('512x512', 'any') && has('512x512', 'maskable'));
  for (const icon of manifest.icons) assert.equal(icon.type, 'image/png');
});

test('the manifest and its icons are kept for offline use', () => {
  const { shell } = loadWorker();
  for (const url of ['/manifest.webmanifest', ...manifest.icons.map((i) => i.src)]) {
    assert.ok(shell.includes(url), url + ' is not in SHELL in sw.js');
  }
});

test('the start page and every shortcut open a page that exists and works offline', () => {
  const server = fs.readFileSync(path.join(PUBLIC, '..', 'server.js'), 'utf8');
  const served = [...server.matchAll(/app\.get\('([^']+)'[^{]*\{\s*res\.sendFile\(path\.join\(STATIC_DIR,\s*'([^']+)'/g)]
    .filter((m) => fs.existsSync(path.join(PUBLIC, m[2]))).map((m) => m[1]);
  assert.ok(served.length >= 10, 'found the page routes in server.js');
  served.push('/'); // index.html, from express.static
  const { shell } = loadWorker();
  for (const url of [manifest.start_url, ...manifest.shortcuts.map((s) => s.url)]) {
    assert.ok(served.includes(pathOf(url)), url + ' is not a page');
    assert.ok(shell.includes(pathOf(url)), url + ' is not in SHELL in sw.js');
  }
});

test('opening the app offline shows the home page, with or without a query string', async () => {
  const home = new Response('home');
  const sw = loadWorker({ '/': home });
  assert.equal(await sw.open('/'), home);
  assert.equal(await sw.open('/?source=pwa'), home);
});

test('every icon is a PNG of the size the manifest gives', () => {
  for (const icon of manifest.icons) {
    const png = fs.readFileSync(path.join(PUBLIC, icon.src));
    assert.equal(png.toString('latin1', 1, 4), 'PNG', icon.src);
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), icon.sizes, icon.src);
  }
});

// ── window.appInstall ──

const load = async (options) => (await createBrowser({ scripts: ['store.js', 'ui.js'], ...options })).window;

function installOffer(outcome) {
  const ev = new Event('beforeinstallprompt', { cancelable: true });
  ev.prompt = () => (outcome ? Promise.resolve() : Promise.reject(new Error('no')));
  ev.userChoice = Promise.resolve({ outcome });
  return ev;
}

test('appInstall tells the browsers apart', async () => {
  const w = await load();
  assert.equal(w.appInstall.state(), 'unsupported');
  const as = (props) => { Object.assign(w.navigator, { userAgent: '', maxTouchPoints: 0 }, props); return w.appInstall.state(); };
  assert.equal(as({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }), 'ios');
  assert.equal(as({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }), 'ios');
  assert.equal(as({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }), 'unsupported');
  assert.equal(as({ userAgent: 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Firefox/130.0' }), 'menu');
  assert.equal(as({ standalone: true }), 'installed');
  w.navigator.standalone = false;
  w.matchMedia = (q) => ({ matches: q === '(display-mode: standalone)' });
  assert.equal(w.appInstall.state(), 'installed');
});

test('an install offer is held for the button, then the browser is asked to keep the data', async () => {
  let asked = 0;
  const w = await load({ storage: { persisted: async () => false, persist: async () => { asked++; return true; } } });
  const seen = [];
  const stop = w.appInstall.onChange((s) => seen.push(s));
  assert.equal(await w.appInstall.prompt(), 'unavailable');

  const offer = installOffer('accepted');
  w.dispatchEvent(offer);
  assert.ok(offer.defaultPrevented);
  assert.equal(await w.appInstall.prompt(), 'accepted');
  assert.equal(await w.appInstall.prompt(), 'unavailable'); // an offer works once
  const answered = new Promise((resolve) => w.addEventListener('wm-storage-persistence', (ev) => resolve(ev.detail)));
  w.dispatchEvent(new Event('appinstalled'));
  assert.equal(await answered, 'persisted');
  assert.equal(asked, 1);
  assert.deepEqual(seen, ['available', 'installing', 'installed']);

  stop();
  w.dispatchEvent(installOffer('accepted'));
  assert.equal(seen.length, 3);
});

test('turning the install down, or a browser error, is reported and never throws', async () => {
  const w = await load();
  w.dispatchEvent(installOffer('dismissed'));
  assert.equal(await w.appInstall.prompt(), 'dismissed');
  assert.equal(w.appInstall.state(), 'unsupported');
  w.dispatchEvent(installOffer(null));
  assert.equal(await w.appInstall.prompt(), 'unavailable');
});

test('loading ui.js twice keeps the offer', async () => {
  const w = await load({ scripts: ['ui.js'] });
  w.dispatchEvent(installOffer('accepted'));
  vm.runInContext(fs.readFileSync(path.join(PUBLIC, 'ui.js'), 'utf8'), w);
  assert.equal(w.appInstall.state(), 'available');
});
