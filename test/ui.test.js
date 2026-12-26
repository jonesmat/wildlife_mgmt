// Shared page helpers.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBrowser } = require('./harness');

let w;
test.before(async () => { w = (await createBrowser({ scripts: ['store.js', 'ui.js'] })).window; });

test('escHtml escapes the five special characters', () => {
  assert.equal(w.escHtml('<a href="x" title=\'y\'>&</a>'),
    '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(w.escAttr('"'), '&quot;');
});

test('escHtml shows 0 but nothing for empty values', () => {
  assert.equal(w.escHtml(0), '0');
  for (const v of [null, undefined, false, NaN, '']) assert.equal(w.escHtml(v), '');
});

for (const zone of ['America/Chicago', 'America/Los_Angeles', 'UTC', 'Pacific/Auckland']) {
  test('a date without a time is that calendar day in ' + zone, (t) => {
    const old = process.env.TZ;
    t.after(() => { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; });
    process.env.TZ = zone;
    assert.equal(new Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
    const d = w.parseDate('2026-03-02');
    assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2026, 2, 2, 12]);
    assert.equal(w.fmtDate('2026-03-02'), 'Mar 2, 2026');
    assert.equal(w.fmtDateShort('2026-03-02'), 'Mar 2');
    assert.equal(w.fmtDate('2026-03-02T23:30'), 'Mar 2, 2026');
  });
}

test('anything that is not a date formats as an empty string', () => {
  for (const v of ['', null, undefined, 'soon', '<img src=x>', '2026-13-45']) {
    assert.equal(w.parseDate(v), null);
    assert.equal(w.fmtDate(v), '');
    assert.equal(w.fmtDateShort(v), '');
  }
});

test('apiSend resolves with the response and rejects when nothing was saved', async () => {
  assert.equal((await w.apiSend('POST', '/api/log', { type: 'General' })).type, 'General');
  await assert.rejects(w.apiSend('POST', '/api/plan', {}), { message: 'plan required', status: 400 });
});
