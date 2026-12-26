// The one definition of which Activity Log entries are evidence for which of
// the seven qualifying practices, shared by every page as window.Practices.
//
// Pure functions only: no DOM and no dependency on other scripts, so Node can
// require() it too. Evidence means "something was logged", never that a
// practice met the level the plan or TPWD guidelines call for.
(function() {
  // The seven qualifying practices, in the order pages list them.
  var PRACTICES = [
    'Habitat Control', 'Erosion Control', 'Predator Control',
    'Census', 'Supplemental Water', 'Supplemental Food', 'Supplemental Shelter'
  ];

  // Practice name → short label for chips.
  var PRACTICE_SHORT = {
    'Habitat Control': 'Habitat', 'Erosion Control': 'Erosion', 'Predator Control': 'Predator',
    'Census': 'Census', 'Supplemental Water': 'Water', 'Supplemental Food': 'Food',
    'Supplemental Shelter': 'Shelter'
  };

  // Practice name → its key in the qualifyingActivities object of a plan or report.
  var PRACTICE_PLAN_KEYS = {
    'Habitat Control': 'habitatControl', 'Erosion Control': 'erosionControl',
    'Predator Control': 'predatorControl', 'Census': 'censusCountsPopulation',
    'Supplemental Water': 'supplementalWater', 'Supplemental Food': 'supplementalFood',
    'Supplemental Shelter': 'supplementalShelter'
  };

  // Practice name → entry field holding its acres, for the practices that record
  // them. Same as PRACTICE_ACRES_FIELD in store.js; keep the two in step.
  var ACRES_FIELD = {
    'Habitat Control': 'hc-acres', 'Erosion Control': 'ec-acres',
    'Supplemental Food': 'sf-acres', 'Supplemental Shelter': 'ss-acres'
  };

  // True when the entry is dated in the given 4-digit year (string or number).
  function entryInYear(entry, year) {
    var y = String(year);
    return /^\d{4}$/.test(y) && !!entry && typeof entry.datetime === 'string' &&
      entry.datetime.startsWith(y);
  }

  // Names of the practices one entry is evidence for, whatever its date; [] when
  // there are none or the entry is malformed.
  function entryPractices(entry) {
    if (!entry) return [];
    var name = entry.type;
    if (name === 'Activity') name = entry['ac-category']; // legacy
    else if (name === 'Purchase') name = entry['pu-practice'];
    else if (name === 'Harvest') name = 'Census'; // TPWD's forms list harvest data under census
    return PRACTICES.indexOf(name) >= 0 ? [name] : [];
  }

  // Acres an entry records for a practice. Purchases record none.
  function entryAcres(entry, practice) {
    var field = ACRES_FIELD[practice];
    if (!field) return 0;
    if (entry.type === practice) return parseFloat(entry[field]) || 0;
    if (entry.type === 'Activity') return parseFloat(entry[field] || entry['ac-acres']) || 0; // legacy
    return 0;
  }

  // The year's evidence, keyed by all seven practice names:
  //   entries    the matching log entries, in log order
  //   count      how many there are
  //   photos     how many of them have at least one photo
  //   last       latest datetime string, or ''
  //   acres      total acres recorded (0 for practices that don't record acres)
  //   harvests   how many are Harvest records (Census only)
  //   purchases  how many are Purchase records
  //   counts     how many are entries of type Census (Census only)
  function practiceEvidence(log, year) {
    var out = {};
    PRACTICES.forEach(function(p) {
      out[p] = {
        entries: [], count: 0, photos: 0, last: '', acres: 0,
        harvests: 0, purchases: 0, counts: 0
      };
    });
    (Array.isArray(log) ? log : []).forEach(function(e) {
      if (!entryInYear(e, year)) return;
      entryPractices(e).forEach(function(p) {
        var s = out[p];
        s.entries.push(e);
        s.count++;
        if (e.photos && e.photos.length) s.photos++;
        if (e.datetime > s.last) s.last = e.datetime;
        s.acres += entryAcres(e, p);
        if (e.type === 'Harvest') s.harvests++;
        if (e.type === 'Purchase') s.purchases++;
        if (e.type === 'Census') s.counts++;
      });
    });
    return out;
  }

  // Names of the practices ticked in a plan's or report's qualifyingActivities
  // object; [] when none are, or it is missing or malformed.
  function planPracticeNames(qualifyingActivities) {
    var qa = qualifyingActivities || {};
    return PRACTICES.filter(function(p) { return qa[PRACTICE_PLAN_KEYS[p]]; });
  }

  var api = {
    PRACTICES: PRACTICES,
    PRACTICE_SHORT: PRACTICE_SHORT,
    PRACTICE_PLAN_KEYS: PRACTICE_PLAN_KEYS,
    entryInYear: entryInYear,
    entryPractices: entryPractices,
    practiceEvidence: practiceEvidence,
    planPracticeNames: planPracticeNames
  };
  if (typeof window !== 'undefined') window.Practices = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
