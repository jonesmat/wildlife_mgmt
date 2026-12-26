// The wording the "Check this report" and "Check this plan" panels share.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { countLabel, dialogTitle } = require('../public/check-panel.js');
const { createBrowser } = require('./harness');

test('the sidebar count is put in words, and is empty when there is nothing', () => {
  assert.deepEqual([0, 1, 2].map(countLabel), ['', '1 problem', '2 problems']);
});

test('the dialog title counts what it lists', () => {
  assert.equal(dialogTitle(1), 'Before you print: 1 thing to look at');
  assert.equal(dialogTitle(4), 'Before you print: 4 things to look at');
});

// ── The dialog on a page without the panel ──

// Just enough of an element for the dialog: attributes, children, focus.
function fakeDocument() {
  const doc = { activeElement: null, querySelector: () => null };
  const all = (el) => [el, ...el.children.flatMap(all)];
  doc.createElement = (tag) => ({
    tag, attrs: {}, children: [], parent: null, textContent: '', className: '',
    setAttribute(name, value) { this.attrs[name] = String(value); },
    append(...els) { for (const el of els) { el.parent = this; this.children.push(el); } },
    appendChild(el) { this.append(el); },
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); },
    focus() { doc.activeElement = this; }
  });
  doc.head = doc.createElement('head');
  doc.body = doc.createElement('body');
  doc.all = () => [...all(doc.head), ...all(doc.body)];
  doc.getElementById = (id) => doc.all().find((el) => el.attrs.id === id) || null;
  doc.button = (text) => doc.all().find((el) => el.tag === 'button' && el.textContent === text);
  return doc;
}

// A page that has a button and the dialog, but none of the panel's elements.
async function dialogPage() {
  const browser = await createBrowser({ scripts: ['check-panel.js'] });
  const { window } = browser;
  const document = window.document = fakeDocument();
  const calls = [];
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
  let onKey;
  window.spaListen = (target, type, fn) => { onKey = fn; };
  const dialog = window.CheckPanel.dialog({
    scopeNote: 'What it can’t tell.', keyboard: true,
    goLabel: (id) => 'Go to ' + id,
    goTo: (id, doc) => calls.push(['goTo', id, doc]),
    print: (doc) => calls.push(['print', doc])
  });
  return {
    document, dialog, calls, opener,
    press: (key) => onKey({ key, preventDefault() {} }),
    isOpen: () => document.getElementById('checkDialog') !== null
  };
}
const finding = (level, id) => ({ level, text: level + ' in ' + id, target: { type: 'section', id } });

test('dialog: without a problem the document prints at once', async () => {
  const page = await dialogPage();
  page.dialog.print([], '2025');
  page.dialog.print([finding('note', 'owner')], '2024');
  assert.deepEqual(page.calls, [['print', '2025'], ['print', '2024']]);
  assert.equal(page.isOpen(), false);
});

test('dialog: problems are shown first, and it prints or goes to the document it was opened for', async () => {
  const page = await dialogPage();
  const findings = [finding('problem', 'owner'), finding('note', 'goals')];
  page.dialog.print(findings, '2025');
  assert.deepEqual(page.calls, []);
  assert.equal(page.document.getElementById('checkDialogTitle').textContent, 'Before you print: 1 thing to look at');
  assert.equal(page.document.getElementById('checkDialogScope').textContent, 'What it can’t tell.');
  assert.equal(page.document.button('Go to goals'), undefined); // notes are not listed
  page.document.button('Generate PDF anyway').onclick();
  assert.deepEqual(page.calls, [['print', '2025']]);
  assert.equal(page.isOpen(), false);

  page.dialog.print(findings, '2024');
  page.document.button('Go to owner').onclick();
  assert.deepEqual(page.calls[1], ['goTo', 'owner', '2024']);
  assert.equal(page.isOpen(), false);
});

test('dialog: Escape and "Go back" close it and give the focus back', async () => {
  const page = await dialogPage();
  for (const close of [() => page.press('Escape'), () => page.document.button('Go back').onclick()]) {
    page.dialog.print([finding('problem', 'owner')]);
    assert.equal(page.document.activeElement, page.document.button('Go back'));
    close();
    assert.equal(page.isOpen(), false);
    assert.equal(page.document.activeElement, page.opener);
  }
  assert.deepEqual(page.calls, []);
});
