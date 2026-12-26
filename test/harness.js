// Loads the real, unmodified browser scripts from public/ into a fresh
// browser-like `vm` context, one per test. Holds no tests itself.
//
// The scripts are classic <script> files that talk to globals, so the context
// supplies the few they touch at load time and in the data layer. Anything
// else (building DOM, reaching the network) throws, so a test can't quietly
// depend on it. Timers are recorded but never fire.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { IDBFactory, IDBObjectStore } = require('fake-indexeddb');

const PUBLIC = path.join(__dirname, '..', 'public');
const ORIGIN = 'http://localhost:3000/';

// The parts of an <a> element store.js uses to parse URLs.
function fakeAnchor() {
  let url = new URL(ORIGIN);
  return {
    get href() { return url.href; },
    set href(v) { url = new URL(v, ORIGIN); },
    get pathname() { return url.pathname; },
    get search() { return url.search; }
  };
}

function fakeLocalStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: (k) => { m.delete(String(k)); }
  };
}

// A minimal navigator.locks: exclusive, first come first served. Share one
// between two browsers to stand in for two tabs.
function fakeLocks() {
  const tails = new Map();
  return {
    request(name, fn) {
      const run = (tails.get(name) || Promise.resolve()).then(() => fn({ name }));
      tails.set(name, run.then(() => {}, () => {}));
      return run;
    }
  };
}

// options:
//   scripts    files under public/ to load, in order (default: store.js)
//   indexedDB  share a factory between two browsers (default: a new empty one)
//   locks      navigator.locks (default: absent, so store.js uses its own queue)
//   storage    navigator.storage (default: absent)
//   data       value to put under kv/data before any script runs
//   files      { path: { b64, mime } } to put in the files store likewise
async function createBrowser(options = {}) {
  const indexedDB = options.indexedDB || new IDBFactory();
  const events = new EventTarget();
  const navigator = { onLine: true };
  if (options.locks) navigator.locks = options.locks;
  if (options.storage) navigator.storage = options.storage;

  const context = vm.createContext({
    indexedDB, navigator, Response, CustomEvent, URL, Blob,
    localStorage: fakeLocalStorage(),
    location: new URL(ORIGIN),
    console: { log() {}, info() {}, warn() {}, error() {} },
    document: {
      body: null,
      createElement(tag) {
        if (tag === 'a') return fakeAnchor();
        throw new Error('harness: <' + tag + '> is not available in tests');
      }
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    setTimeout: () => 0,
    clearTimeout() {},
    fetch(url) { return Promise.reject(new Error('harness: no network in tests (' + url + ')')); }
  });
  vm.runInContext('var window = globalThis, self = globalThis;', context);

  const browser = {
    window: context,
    indexedDB,
    // Run source text in the page's realm.
    run: (code) => vm.runInContext(code, context),
    // Call the data API. `body` is sent as JSON.
    async api(method, url, body) {
      const init = { method };
      if (body !== undefined) init.body = JSON.stringify(body);
      const res = await context.fetch(url, init);
      return { ok: res.ok, status: res.status, body: await res.json() };
    },
    // Everything stored: { kv: { key: value }, files: { path: { b64, mime } } }
    dump: () => dumpDb(indexedDB)
  };

  if (options.data !== undefined || options.files) await seedDb(indexedDB, options.data, options.files);
  for (const file of options.scripts || ['store.js']) {
    const full = path.join(PUBLIC, file);
    vm.runInContext(fs.readFileSync(full, 'utf8'), context, { filename: full });
  }
  return browser;
}

function openDb(indexedDB) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('wildlife-mgmt', 1);
    req.onupgradeneeded = () => {
      for (const name of ['kv', 'files']) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function seedDb(indexedDB, data, files) {
  const db = await openDb(indexedDB);
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['kv', 'files'], 'readwrite');
    if (data !== undefined) tx.objectStore('kv').put(data, 'data');
    for (const [name, rec] of Object.entries(files || {})) tx.objectStore('files').put(rec, name);
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  db.close();
}

async function dumpDb(indexedDB) {
  const db = await openDb(indexedDB);
  const out = {};
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['kv', 'files'], 'readonly');
    for (const name of ['kv', 'files']) {
      const records = out[name] = {};
      tx.objectStore(name).openCursor().onsuccess = (ev) => {
        const cursor = ev.target.result;
        if (!cursor) return;
        records[cursor.key] = cursor.value;
        cursor.continue();
      };
    }
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  db.close();
  return out;
}

// Make the next write of the data blob fail when it commits, as a full disk does.
function failNextDataWrite() {
  const proto = IDBObjectStore.prototype;
  const put = proto.put;
  proto.put = function(value, key) {
    const req = put.apply(this, arguments);
    if (key === 'data') {
      proto.put = put;
      req.addEventListener('success', () => this.transaction.abort());
    }
    return req;
  };
}

// Copy a value out of the page's realm: assert's strict deep equality compares
// prototypes, and the page has its own Object and Array.
const plain = (v) => JSON.parse(JSON.stringify(v));

// Let already-settled promise chains (e.g. fire-and-forget calls) run.
const settle = () => new Promise((resolve) => setImmediate(resolve));

module.exports = { PUBLIC, createBrowser, failNextDataWrite, fakeLocks, plain, settle };
