// The wording the "Check this report" and "Check this plan" panels share.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { countLabel, dialogTitle } = require('../public/check-panel.js');

test('the sidebar count is put in words, and is empty when there is nothing', () => {
  assert.deepEqual([0, 1, 2].map(countLabel), ['', '1 problem', '2 problems']);
});

test('the dialog title counts what it lists', () => {
  assert.equal(dialogTitle(1), 'Before you print: 1 thing to look at');
  assert.equal(dialogTitle(4), 'Before you print: 4 things to look at');
});
