// What "Check this plan" finds, and what it leaves alone.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const practices = require('../public/practices.js');
const reportCheck = require('../public/report-check.js');
const { check, partLabel, FORM, SCOPE_NOTE } = require('../public/plan-check.js');
const { PUBLIC, createBrowser, plain } = require('./harness');

const { PRACTICES, PRACTICE_PLAN_KEYS } = practices;
const run = (input) => check({ practices, ...input });
const ids = (input) => run(input).map((f) => f.id);
const find = (input, id) => run(input).find((f) => f.id === id);

// What the app itself holds and prints: a new user's data, Part VIII's markup,
// and Part VIII as the PDF shows it.
const app = (async () => {
  const browser = await createBrowser({ scripts: ['store.js', 'ui.js', 'print-helpers.js', 'activities-form.js'] });
  const { plan, activities } = plain((await browser.api('GET', '/api/data')).body);
  const form = browser.run("getActivitiesHTML('activities')");
  // section key → field → an answer to it
  const fields = {};
  for (const tag of form.match(/<(?:input|textarea|select)\b[^>]*>/g)) {
    const [, key, field] = /data-path="activities\.([^."]+)\.([^"]+)"/.exec(tag);
    fields[key] = fields[key] || {};
    if (field in fields[key]) continue; // a radio's later choices
    fields[key][field] = tag.includes('type="checkbox"') ? true :
      tag.includes('type="radio"') ? /value="([^"]*)"/.exec(tag)[1] : 'zz9';
  }
  const print = (activities) => browser.run('renderActivitiesPrint(' + JSON.stringify(activities) + ", '')");
  return { plan, activities, form, fields, print };
})();

async function blank() {
  const { plan, activities } = await app;
  return { plan: plain(plan), activities: plain(activities) };
}

// Everything the check looks at filled in; nothing to find.
async function clean() {
  const input = await blank();
  const { plan, activities } = input;
  plan.years = '2026';
  Object.assign(plan.owner, {
    name: 'Pat Doe', address: '1 Ranch Rd', cityStateZip: 'Mason, TX 76856', majorityCounty: 'Mason',
    accountNumber: 'R1', phone: '325-555-0100', tractName: 'Home Place'
  });
  Object.assign(plan.property, { legalDescription: 'Abstract 1', location: '5 mi N of Mason', totalAcreage: '100', ecoregion: 'Edwards Plateau' });
  Object.assign(plan.property.habitatTypes, { cropland: true, croplandAcres: '40', nativeRangeBrush: true, nativeRangeBrushAcres: '60' });
  Object.assign(plan.species, { deer: true, reptiles: true, reptiles_list: 'Texas horned lizard' });
  plan.goals = 'Goal: more quail.';
  for (const p of ['Habitat Control', 'Census', 'Predator Control']) plan.qualifyingActivities[PRACTICE_PLAN_KEYS[p]] = true;
  Object.assign(plan.deerManagement, { huntingIncluded: 'true', huntingType: 'family', targetDensity: '1 deer/30 ac' });
  Object.assign(plan.association, { managementAssociation: 'true', associationName: 'Mason Co-op' });
  Object.assign(activities.habitatControl, { brushManagement: true, brushAcres: '20' });
  Object.assign(activities.census, { spotlightCounts: true, spotlightSpecies: 'Deer' });
  activities.predatorControl.feralHogs = true;
  return input;
}

// The only finding once `change` is made to a clean plan.
async function only(change) {
  const input = await clean();
  change(input.plan, input.activities);
  const found = run(input);
  assert.equal(found.length, 1, JSON.stringify(found));
  return found[0];
}
const brief = (f) => [f.id, f.level, f.target.id];
const nothing = async (change) => {
  const input = await clean();
  change(input.plan, input.activities);
  assert.deepEqual(run(input), []);
};

test('a filled-in plan has no findings', async () => {
  assert.deepEqual(run(await clean()), []);
  assert.match(SCOPE_NOTE, /can’t tell/);
});

test('an untouched plan lists what is missing in the order of the form', async () => {
  const input = await blank();
  assert.deepEqual(ids(input), ['years-missing', 'owner-missing', 'owner-optional', 'legal-missing', 'location-missing',
    'acreage', 'ecoregion-missing', 'habitat-missing', 'species-missing', 'goals-missing', 'too-few-practices']);
  assert.match(find(input, 'too-few-practices').text, /^No practices are ticked in Part V\. At least three are needed\.$/);
});

test('the order holds when every kind of finding is there', async () => {
  const { plan, activities } = await blank();
  Object.assign(plan.property, { highFence: 'partial', totalAcreage: '100' });
  Object.assign(plan.property.habitatTypes, { other: true, wetlandsAcres: '5' });
  Object.assign(plan.species, { quail: true, insects: true });
  plan.deerManagement.huntingIncluded = 'true';
  plan.association.propertyAssociation = 'true';
  plan.qualifyingActivities.censusCountsPopulation = true;
  plan.qualifyingActivities.supplementalWater = true;
  activities.habitatControl.riparian = true;
  activities.census.trackCounts = true;
  const input = { plan, activities };
  assert.deepEqual(ids(input), ['years-missing', 'owner-missing', 'owner-optional', 'legal-missing', 'location-missing',
    'fence-description', 'ecoregion-missing', 'habitat-no-acres', 'habitat-not-ticked', 'habitat-other', 'species-no-list',
    'goals-missing', 'too-few-practices', 'deer-not-ticked', 'hunting-type', 'deer-empty', 'association-name',
    'not-ticked:Habitat Control', 'part8-empty:Supplemental Water', 'no-details:Census']);
  const groups = run(input).map((f) => f.group);
  assert.deepEqual([...groups].sort().reverse(), groups); // all of 'form', then all of 'activities'
});

test('every finding points at a section that is on the page', async () => {
  const page = fs.readFileSync(path.join(PUBLIC, 'plan.html'), 'utf8') + (await app).form;
  const sections = [...page.matchAll(/<div class="section" id="([^"]+)"/g)].map((m) => m[1]);
  const all = await blank();
  for (const p of PRACTICES) all.plan.qualifyingActivities[PRACTICE_PLAN_KEYS[p]] = true;
  all.plan.deerManagement.huntingIncluded = 'true';
  all.plan.association.managementAssociation = 'true';
  const found = run(all).concat(run(await blank()));
  assert.equal(new Set(found.map((f) => f.target.id)).size, 14);
  for (const f of found) {
    assert.equal(f.target.type, 'section');
    assert.ok(sections.includes(f.target.id), f.target.id);
  }
});

test('every section a finding can point at has a name for its button', () => {
  const sections = ['owner', 'property', 'species', 'goals', 'qualifying', 'deer', 'association', ...FORM.map((f) => f.section)];
  assert.equal(new Set(sections).size, 14); // as many as the test above finds
  assert.deepEqual(sections.map(partLabel), ['Part I', 'Part II', 'Part III', 'Part IV', 'Part V', 'Part VI', 'Part VII',
    'Part VIII', 'Part VIII', 'Part VIII', 'Part VIII', 'Part VIII', 'Part VIII', 'Part VIII']);
});

test('blank plan years are a problem', async () => {
  for (const v of ['', '  ', null, undefined]) {
    assert.deepEqual(brief(await only((p) => { p.years = v; })), ['years-missing', 'problem', 'owner']);
  }
  await nothing((p) => { p.years = 2026; });
});

test('missing owner fields give one finding that lists them', async () => {
  const f = await only((p) => { p.owner.address = ' '; p.owner.accountNumber = ''; });
  assert.deepEqual(brief(f), ['owner-missing', 'problem', 'owner']);
  assert.equal(f.text, 'Part I is missing your mailing address and account number.');
});

test('the owner fields asked for are the ones the report check asks for', async () => {
  const listed = (text) => /^Part I is missing your ([^.]*)\./.exec(text)[1];
  const fromReport = (plan) => {
    const f = reportCheck.check({ practices, plan, report: {}, year: '2026' }).find((x) => x.id === 'owner-missing');
    return f && listed(f.text);
  };
  const base = await clean();
  for (const field of [null, ...Object.keys(base.plan.owner)]) {
    const input = await clean();
    if (field) input.plan.owner[field] = ''; else input.plan.owner = {};
    const f = find(input, 'owner-missing');
    assert.equal(f && listed(f.text), fromReport(input.plan), field);
  }
});

test('a blank phone number or tract name is a note', async () => {
  const one = await only((p) => { p.owner.phone = ''; });
  assert.deepEqual(brief(one), ['owner-optional', 'note', 'owner']);
  assert.equal(one.text, 'Part I has no phone number. The form has a line for it.');
  const both = await only((p) => { p.owner.phone = ''; p.owner.tractName = ' '; });
  assert.equal(both.text, 'Part I has no phone number or tract name. The form has a line for each.');
  await nothing((p) => { p.owner.additionalCounties = ''; });
});

test('Part II: legal description, location and ecoregion', async () => {
  assert.deepEqual(brief(await only((p) => { p.property.legalDescription = ' '; })), ['legal-missing', 'problem', 'property']);
  assert.deepEqual(brief(await only((p) => { p.property.location = ''; })), ['location-missing', 'note', 'property']);
  assert.deepEqual(brief(await only((p) => { p.property.ecoregion = ''; })), ['ecoregion-missing', 'problem', 'property']);
});

test('Part II: the total acreage has to be a number above zero', async () => {
  for (const v of ['0', '-5', 'abc', 'Infinity', true]) {
    const f = await only((p) => { p.property.totalAcreage = v; });
    assert.deepEqual(brief(f), ['acreage', 'problem', 'property']);
    assert.match(f.text, /not a number above zero/);
  }
  for (const v of ['', ' ', null]) assert.match((await only((p) => { p.property.totalAcreage = v; })).text, /is blank/);
  await nothing((p) => { p.property.totalAcreage = 100; });
});

test('Part II: a partial high fence needs a description; the form asks for none otherwise', async () => {
  assert.deepEqual(brief(await only((p) => { p.property.highFence = 'partial'; })), ['fence-description', 'note', 'property']);
  await nothing((p) => { p.property.highFence = 'partial'; p.property.highFenceDescription = 'North pasture'; });
  await nothing((p) => { p.property.highFence = 'yes'; });
});

test('Part II: habitat types', async () => {
  const none = await only((p) => { p.property.habitatTypes = {}; });
  assert.deepEqual(brief(none), ['habitat-missing', 'problem', 'property']);

  const noAcres = await only((p) => { p.property.habitatTypes.wetlands = true; p.property.habitatTypes.croplandAcres = '0'; });
  assert.deepEqual(brief(noAcres), ['habitat-no-acres', 'note', 'property']);
  assert.match(noAcres.text, /^“Cropland” and “Wetlands” are ticked/);

  const stray = await only((p) => { p.property.habitatTypes.timberlandsAcres = '7'; });
  assert.deepEqual(brief(stray), ['habitat-not-ticked', 'note', 'property']);
  assert.match(stray.text, /^“Timberlands” has acres .* isn’t ticked/);

  const other = { cropland: false, croplandAcres: '', other: true, otherAcres: '40' };
  assert.deepEqual(brief(await only((p) => { Object.assign(p.property.habitatTypes, other); })), ['habitat-other', 'note', 'property']);
  await nothing((p) => { Object.assign(p.property.habitatTypes, other, { otherDescription: 'Orchard' }); });
});

test('Part II: the ticked acres should add up to the total, give or take', async () => {
  const f = await only((p) => { p.property.totalAcreage = '1250.5'; });
  assert.deepEqual(brief(f), ['habitat-sum', 'note', 'property']);
  assert.equal(f.text, 'The habitat types ticked in Part II add up to 100 acres, but the total acreage is 1,250.5. Correct whichever is wrong.');
  // An acre either way on a small place, 1% on a large one
  await nothing((p) => { p.property.totalAcreage = '101'; });
  await nothing((p) => { p.property.totalAcreage = '99'; });
  await only((p) => { p.property.totalAcreage = '101.1'; });
  const large = (total) => (p) => { p.property.totalAcreage = total; p.property.habitatTypes.croplandAcres = 940; };
  await nothing(large('1010'));
  await only(large('1011'));
  // Not when a ticked type has no number
  assert.equal((await only((p) => { p.property.habitatTypes.croplandAcres = ''; })).id, 'habitat-no-acres');
});

test('Part III: no species is a problem', async () => {
  const f = await only((p) => { p.species = {}; p.deerManagement = {}; });
  assert.deepEqual(brief(f), ['species-missing', 'problem', 'species']);
  assert.match(f.text, /^No species are ticked/);
  // Only a list prints for these, so a tick alone leaves Part III empty
  const bare = await only((p) => { p.species = { insects: true, insects_list: ' ' }; p.deerManagement = {}; });
  assert.deepEqual(brief(bare), ['species-missing', 'problem', 'species']);
  assert.match(bare.text, /^“Insects” is ticked in Part III, but its list is blank, so the PDF will show no species/);
  await nothing((p) => { p.species = { insects_list: 'Monarch' }; p.deerManagement = {}; });
});

test('Part III: a ticked group with a blank list is a note, for every group', async () => {
  for (const g of ['neotropical', 'reptiles', 'amphibians', 'smallMammals', 'insects', 'speciesOfConcern', 'other']) {
    const f = await only((p) => { p.species[g] = true; p.species[g + '_list'] = ' '; });
    assert.deepEqual(brief(f), ['species-no-list', 'note', 'species']);
    await nothing((p) => { p.species[g] = true; p.species[g + '_list'] = 'x'; });
  }
  assert.match((await only((p) => { p.species.reptiles_list = ''; p.species.other = true; })).text, /^“Reptiles” and “Other” are ticked/);
});

test('Part IV: blank goals are a problem', async () => {
  assert.deepEqual(brief(await only((p) => { p.goals = '\n '; })), ['goals-missing', 'problem', 'goals']);
});

test('Part V: fewer than three practices is a problem, exactly three is not', async () => {
  const f = await only((p, a) => { p.qualifyingActivities.predatorControl = false; a.predatorControl = {}; });
  assert.deepEqual(brief(f), ['too-few-practices', 'problem', 'qualifying']);
  assert.equal(f.text, 'Only 2 practices are ticked in Part V. At least three are needed.');
  const one = await only((p, a) => { p.qualifyingActivities = { habitatControl: true }; a.predatorControl = a.census = {}; });
  assert.match(one.text, /^Only 1 practice is ticked/);
});

test('Part VI: hunting without a type, and deer with nothing filled in', async () => {
  assert.deepEqual(brief(await only((p) => { p.deerManagement.huntingType = ''; })), ['hunting-type', 'note', 'deer']);
  await nothing((p) => { p.deerManagement.huntingIncluded = 'false'; p.deerManagement.huntingType = ''; });

  const f = await only((p) => { p.deerManagement.targetDensity = ''; });
  assert.deepEqual(brief(f), ['deer-empty', 'note', 'deer']);
  assert.match(f.text, /^“Deer” is ticked in Part III/);
  // A season with no harvest is entered as 0, which is an answer
  await nothing((p) => { p.deerManagement.targetDensity = ''; p.deerManagement.harvestHistory[0].bucks = '0'; });

  const input = await clean();
  input.plan.species.deer = false;
  input.plan.deerManagement = { huntingIncluded: true, huntingType: 'lease' };
  assert.deepEqual(ids(input), ['deer-not-ticked', 'deer-empty']);
  assert.match(find(input, 'deer-empty').text, /^Part VI says hunting/);
});

test('Part VI filled in without deer in Part III is a note', async () => {
  assert.deepEqual(brief(await only((p) => { p.species.deer = false; })), ['deer-not-ticked', 'note', 'species']);
  await nothing((p) => { p.species.deer = false; p.deerManagement = { huntingIncluded: 'false' }; });
});

test('Part VII: membership without a name is a note', async () => {
  for (const [m, w] of [['true', 'false'], ['false', 'true'], [true, false]]) {
    const set = (p) => { Object.assign(p.association, { managementAssociation: m, propertyAssociation: w, associationName: '' }); };
    assert.deepEqual(brief(await only(set)), ['association-name', 'note', 'association']);
  }
  await nothing((p) => { p.association = { managementAssociation: 'false', propertyAssociation: false }; });
});

// ── Part VIII ──

test('the map of Part VIII is what the form asks and the PDF prints', async () => {
  const { form, fields, print } = await app;
  const nothingPrinted = print({});
  assert.deepEqual(FORM.map((f) => f.key), Object.keys(fields));
  assert.deepEqual(FORM.map((f) => f.practice).sort(), [...PRACTICES].sort());
  for (const f of FORM) {
    const printed = (...names) => print({ [f.key]: Object.fromEntries(names.map((n) => [n, fields[f.key][n]])) });
    const all = Object.keys(fields[f.key]);
    const always = f.always ? f.always.split(' ') : [];
    const boxes = Object.keys(f.activities);
    assert.deepEqual(all.filter((n) => printed(n) !== nothingPrinted).sort(), [...always, ...boxes].sort(), f.key);
    for (const box of boxes) {
      const [name, details] = f.activities[box];
      const own = all.filter((n) => n !== box && !always.includes(n) && !boxes.includes(n) && printed(box, n) !== printed(box));
      assert.deepEqual(details.split(' ').sort(), own.sort(), box);
      assert.ok(form.includes('data-path="activities.' + f.key + '.' + box + '"> <strong>' + name + '</strong>'), name);
    }
    assert.equal(always.length + boxes.length + boxes.flatMap((b) => f.activities[b][1].split(' ')).length, all.length, f.key);
    assert.ok(form.includes('id="' + f.section + '"'), f.section);
  }
});

// All seven ticked in Part V, so that only Part VIII is left to complain about.
async function allTicked(key, answers) {
  const input = await clean();
  for (const p of PRACTICES) input.plan.qualifyingActivities[PRACTICE_PLAN_KEYS[p]] = true;
  input.activities[key] = answers;
  return input;
}

test('a ticked practice with nothing in Part VIII is a problem, for every practice', async () => {
  const { activities, fields } = await app;
  for (const { practice, key, section, always, activities: boxes } of FORM) {
    const id = 'part8-empty:' + practice;
    const noes = Object.fromEntries(Object.keys(fields[key]).map((n) => [n, 'false']).filter(([n]) => !(n in boxes) && !always.includes(n)));
    for (const empty of [undefined, null, 'text', 5, [], {}, activities[key], noes]) {
      const f = find(await allTicked(key, empty), id);
      assert.deepEqual([f.group, f.level, f.practice, f.target.id], ['activities', 'problem', practice, section]);
      assert.match(f.text, /nothing is filled in for it in Part VIII\.$/);
    }
    for (const n of [...Object.keys(boxes), ...always.split(' ').filter(Boolean)]) {
      assert.ok(!ids(await allTicked(key, { [n]: fields[key][n] })).includes(id), n);
    }
  }
});

test('details typed under an activity that is not ticked do not print, so they do not count', async () => {
  const f = find(await allTicked('supplementalWater', { facilityInfo: '2 guzzlers' }), 'part8-empty:Supplemental Water');
  assert.equal(f.level, 'problem');
  assert.match(f.text, /no activity is ticked for it in Part VIII, so the details typed there won’t print/);
});

test('a ticked activity with none of its own details is a note', async () => {
  const f = await only((p, a) => { a.habitatControl = { riparian: true, burnAcres: '5', prescribedBurning: false }; });
  assert.deepEqual(brief(f), ['no-details:Habitat Control', 'note', 'habitat']);
  assert.equal(f.text, '“Riparian Management and Enhancement” is ticked in Part VIII with no details. Fill in what you plan to do.');
  const two = await only((p, a) => { a.census = { trackCounts: true, aerialCounts: true, standCounts: true, standCountStands: '2' }; });
  assert.match(two.text, /^“Aerial Counts” and “Track Counts” are ticked/);
  await nothing((p, a) => { a.census = { trackCounts: true, trackDeer: true }; });
});

test('Part VIII filled in for a practice not ticked in Part V is a note, if it prints', async () => {
  const f = await only((p, a) => { a.supplementalShelter.nestBoxes = true; });
  assert.deepEqual(brief(f), ['not-ticked:Supplemental Shelter', 'note', 'qualifying']);
  assert.match(f.text, /^“Provide shelters” isn’t ticked in Part V, .* that will print/);
  // A choice left behind under an unticked activity can't be cleared and isn't printed
  await nothing((p, a) => { a.supplementalShelter.brushPileType = 'slash'; });
});

test('malformed input does not throw', async () => {
  const missing = ids({ plan: {}, activities: {} });
  assert.equal(missing.length, 11);
  const odd = { toString: 1, valueOf: 1 };
  for (const input of [{}, { plan: null, activities: null }, { plan: 'x', activities: 'x' }, { plan: 5, activities: [] },
    { plan: { owner: 'x', property: 7, species: null, goals: odd, years: [], qualifyingActivities: null, deerManagement: [], association: 'x' } },
    { plan: { owner: { name: odd }, property: { totalAcreage: odd, habitatTypes: 'x' } } }]) {
    assert.deepEqual(ids(input), missing);
  }
  assert.equal(check.call(null, { practices }).length, 11);
  const input = await clean();
  Object.assign(input.plan.deerManagement, { harvestHistory: [null, 'x', { bucks: 0 }] });
  Object.assign(input.activities, { habitatControl: 'text', census: { spotlightCounts: 'yes', spotlightSpecies: null } });
  assert.deepEqual(ids(input), ['part8-empty:Habitat Control', 'no-details:Census']);
});

test('practices.js is found on the page when it is not passed in', async () => {
  const browser = await createBrowser({ scripts: ['plan-check.js', 'practices.js'] });
  assert.equal(browser.run('PlanCheck.check({}).length'), 11);
});
