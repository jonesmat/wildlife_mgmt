// Every script in public/ parses, and no page script breaks the SPA realm rule.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PUBLIC } = require('./harness');

const CLASSIC = ['', 'text/javascript', 'application/javascript'];
const DATA = ['application/json', 'application/ld+json', 'importmap', 'speculationrules'];

// The inline scripts of a page: [{ code, line }], `line` being where it starts.
function inlineScripts(html) {
  const out = [];
  // HTML comments are matched too, so a commented-out script is skipped. End
  // tags are matched the way a browser reads them: `--!>` also closes a
  // comment, and `</script` may be followed by anything up to the next `>`.
  const re = /<!--[\s\S]*?--!?>|<script\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/script\b[^>]*>/gi;
  for (let m; (m = re.exec(html));) {
    if (m[1] === undefined || /\ssrc\s*=/i.test(m[1])) continue;
    const type = (/\stype\s*=\s*["']?([^"'\s>]*)/i.exec(m[1]) || [])[1] || '';
    if (DATA.includes(type.toLowerCase())) continue;
    if (!CLASSIC.includes(type.toLowerCase())) throw new Error('unexpected inline script type "' + type + '"');
    const start = m.index + m[0].indexOf('>', m[1].length) + 1;
    out.push({ code: m[2], line: html.slice(0, start).split('\n').length });
  }
  return out;
}

// Names a script declares with a top-level let, const or class.
//
// Nothing is run. JavaScript forbids `var x` in the same scope as a lexical
// `x`, so appending `var` declarations for every word in the script makes the
// parser itself point out the top-level ones; declarations inside functions
// and blocks have their own scope and don't clash.
function topLevelLexicals(code) {
  let names = [...new Set(code.match(/[\p{ID_Start}$_][\p{ID_Continue}$]*/gu))].filter((name) => {
    try { new vm.Script('"use strict"; var ' + name); return true; } catch (e) { return false; }
  });
  const found = [];
  while (names.length) {
    try { new vm.Script(code + '\n;var ' + names.join(',') + ';'); break; } catch (e) {
      const m = /^Identifier '(.+)' has already been declared$/.exec(e.message);
      if (!m || !names.includes(m[1])) throw e;
      found.push(m[1]);
      names = names.filter((n) => n !== m[1]);
    }
  }
  return found.sort();
}

const files = fs.readdirSync(PUBLIC);
const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const pages = files.filter((f) => f.endsWith('.html')).map((f) => ({ name: f, scripts: inlineScripts(read(f)) }));

for (const f of files.filter((name) => name.endsWith('.js'))) {
  test('public/' + f + ' parses', () => { new vm.Script(read(f), { filename: f }); });
}

for (const { name, scripts } of pages.filter((p) => p.scripts.length)) {
  test('public/' + name + ' inline scripts parse', () => {
    for (const { code, line } of scripts) new vm.Script(code, { filename: name, lineOffset: line - 1 });
  });

  // Pages are soft-navigated within one realm (spa.js) and their scripts run
  // again on each visit, where redeclaring a let, const or class throws.
  test('public/' + name + ' declares no top-level let, const or class', () => {
    assert.deepEqual(scripts.flatMap(({ code }) => topLevelLexicals(code)), []);
  });
}

test('the inline script finder sees every page script', () => {
  assert.ok(pages.filter((p) => p.scripts.length).length >= 10);
  assert.deepEqual(inlineScripts(
    '<script src="/a.js"></script>\n<!-- <script>no</script> -->\n<script type="application/json">{}</script>\n' +
    '<script data-x="a>b">one</script>\n<SCRIPT type="text/javascript">two</SCRIPT>\n' +
    '<!-- <script>no</script> --!>\n<script>three</script\t\n bar>\n<script>four</script>'),
    [{ code: 'one', line: 4 }, { code: 'two', line: 5 }, { code: 'three', line: 7 }, { code: 'four', line: 9 }]);
});

test('the realm rule check finds top-level declarations and only those', () => {
  assert.deepEqual(topLevelLexicals(
    'let a = 1, b; const { c, d: [e] } = {}, f = `${a}`; class G {} // end'), ['G', 'a', 'b', 'c', 'e', 'f']);
  assert.deepEqual(topLevelLexicals(
    '"use strict"; var a = "let x"; /* const y */ function f(p) { let q; const r = /class z/; class S {} }\n' +
    'for (let i = 0; i < 1; i++) { const k = i; } if (a) { let m; } var t = `${(() => { let u; })()} let v`;'), []);
});

// App pages are the ones the router moves between, i.e. those that load
// spa.js. The print, yearbook and legal pages are plain documents nobody
// installs from, so they don't need the tags.
test('every app page can be installed to the home screen', () => {
  const app = pages.map((p) => p.name).filter((name) => read(name).includes('<script src="/spa.js">'));
  assert.ok(app.length >= 10);
  const missing = app.filter((name) => {
    const head = read(name).split(/<\/head>/i)[0];
    return !head.includes('<link rel="manifest" href="/manifest.webmanifest">') ||
      !head.includes('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">') ||
      !head.includes('<meta name="theme-color" content="#1a4a1a">');
  });
  assert.deepEqual(missing, []);
});
