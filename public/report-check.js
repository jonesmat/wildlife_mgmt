// The "Check this report" rules: what an annual report (PWD 888) is missing
// before it is filed. Attached as window.ReportCheck.
//
// Pure functions only: no DOM, so Node can require() it too. Which log entries
// count for which practice comes from practices.js, and progress toward the
// owner's yearly targets from targets.js; both are looked up when check() runs.
(function() {
  var SCOPE_NOTE = 'This checks the paperwork: what is filled in on this report and what your ' +
    'Activity Log holds. It can’t tell whether each practice met the level that your plan ' +
    'and TPWD’s regional guidelines call for.';

  var MIN_PRACTICES = 3;

  // Practice name → its Part II wording, its Part IV section on the page, and
  // the key of that section's answers in the report.
  var FORM = {
    'Habitat Control': { label: 'Habitat control', section: 'habitat', key: 'habitatControl' },
    'Erosion Control': { label: 'Erosion control', section: 'erosion', key: 'erosionControl' },
    'Predator Control': { label: 'Predator control', section: 'predator', key: 'predatorControl' },
    'Census': { label: 'Making census counts to determine population', section: 'census', key: 'census' },
    'Supplemental Water': { label: 'Provide supplemental supplies of water', section: 'water', key: 'supplementalWater' },
    'Supplemental Food': { label: 'Provide supplemental supplies of food', section: 'food', key: 'supplementalFood' },
    'Supplemental Shelter': { label: 'Provide shelters', section: 'shelter', key: 'supplementalShelter' }
  };

  var OWNER_FIELDS = [
    ['name', 'owner name'], ['address', 'mailing address'], ['cityStateZip', 'city/state/ZIP'],
    ['majorityCounty', 'majority county'], ['accountNumber', 'account number']
  ];

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function isBlank(v) {
    return v === null || v === undefined || String(v).trim() === '';
  }

  // "a", "a and b", "a, b and c"
  function joinWords(words) {
    if (words.length < 2) return words.join('');
    return words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
  }

  // True when a Part IV value holds an answer. Unanswered checkboxes are false
  // and text fields ''. An unanswered Yes/No is false or '' (or absent), and
  // one answered "No" is the string 'false', which describes no work either.
  function hasAnswer(v) {
    if (v === true) return true;
    if (typeof v === 'string') return v.trim() !== '' && v.trim() !== 'false';
    if (typeof v === 'number') return !isNaN(v) && v !== 0;
    if (v && typeof v === 'object') {
      return Object.keys(v).some(function(k) { return hasAnswer(v[k]); });
    }
    return false;
  }

  // What a section the findings point at is called: anything not named here is
  // one of Part IV's.
  function partLabel(id) {
    return id === 'qualifying' ? 'Part II' : id === 'supplemental' ? 'Part V' :
      id === 'logEntries' ? 'log entries' : 'Part IV';
  }

  // What Part II of the form calls a practice.
  function practiceLabel(practice) {
    return Object.prototype.hasOwnProperty.call(FORM, practice) ? FORM[practice].label : practice;
  }

  function section(id) { return { type: 'section', id: id }; }
  function link(href, label) { return { type: 'link', href: href, label: label }; }
  function addEntry(type, label) {
    return link('/activity#log-' + encodeURIComponent(type), label || 'Add an entry');
  }

  // Census backed by harvest records and no count. A legacy Activity entry
  // tagged Census is a census record under its old name, so it does count as
  // one. A Purchase is not a count (a new spotlight is not a survey), so harvest
  // records plus purchases still qualify; purchases alone don't, because there
  // would be no harvest record to talk about.
  function harvestOnly(ev) {
    return ev.harvests > 0 && ev.harvests + ev.purchases === ev.count;
  }

  // targets.js's API: the page's copy, or in Node the module itself. Undefined
  // on a page that hasn't loaded it.
  function targetsApi() {
    if (typeof window !== 'undefined') return window.Targets;
    return require('./targets.js');
  }

  // '2025-08-01' → 'Aug 1', the app's short date style
  function dayMonth(date) {
    return MONTHS[date.slice(5, 7) - 1] + ' ' + +date.slice(8, 10);
  }

  // When a target's entries have to be dated: "in 2025", or its window in that
  // year (from progress()), "between Aug 1 and Oct 15, 2025".
  function period(win, year) {
    if (!win) return 'in ' + year;
    if (win.start === win.end) return 'on ' + dayMonth(win.start) + ', ' + year;
    return 'between ' + dayMonth(win.start) + ' and ' + dayMonth(win.end) + ', ' + year;
  }

  // The findings for one report, in display order; [] when there are none.
  //   report     data.reports[year]
  //   plan       data.plan
  //   log        the Activity Log (any years). When it isn't an array there is
  //              nothing to judge, so no 'evidence' findings are made: the
  //              caller must say those checks did not run.
  //   year       the report's year
  //   targets    the owner's yearly targets (any years). When it isn't an array
  //              they are not checked: the caller must say so.
  //   map        what ReportMap.build() (report-map.js) returns for this report.
  //              Without it the map of the year is not checked.
  //   practices  practices.js's API (default: window.Practices)
  //   targetsApi targets.js's API (default: window.Targets)
  // Each finding: { id, group: 'form'|'evidence', level: 'problem'|'note', text,
  //   practice (when it is about one), target: { type: 'section', id } |
  //   { type: 'link', href, label } }
  function check(input) {
    input = input || {};
    var P = input.practices || window.Practices;
    var report = input.report || {};
    var plan = input.plan || {};
    var year = input.year;
    var ticked = P.planPracticeNames(report.qualifyingActivities);
    var findings = [];

    function add(group, level, id, text, target, practice) {
      var f = { id: id, group: group, level: level, text: text, target: target };
      if (practice) f.practice = practice;
      findings.push(f);
    }
    function quoted(p) { return '“' + FORM[p].label + '”'; }

    // ── Will the form be rejected or look wrong? ──
    var owner = plan.owner || {};
    var missing = OWNER_FIELDS.filter(function(f) { return isBlank(owner[f[0]]); })
      .map(function(f) { return f[1]; });
    if (missing.length) {
      add('form', 'problem', 'owner-missing',
        'Part I is missing your ' + joinWords(missing) + '. Owner information comes from your management plan.',
        link('/plan', 'Open the plan'));
    }

    if (ticked.length < MIN_PRACTICES) {
      add('form', 'problem', 'too-few-practices',
        (ticked.length === 0 ? 'No practices are' : ticked.length === 1 ? 'Only 1 practice is' :
          'Only ' + ticked.length + ' practices are') +
          ' ticked in Part II. At least three are needed.',
        section('qualifying'));
    }

    ticked.forEach(function(p) {
      if (hasAnswer(report[FORM[p].key])) return;
      add('form', 'problem', 'part4-empty:' + p,
        quoted(p) + ' is ticked in Part II, but nothing is filled in for it in Part IV.',
        section(FORM[p].section), p);
    });

    if (!Array.isArray(input.log)) return findings;

    // ── Is the evidence there? ──
    var excludedIds = Array.isArray(report.excludedLogIds) ? report.excludedLogIds : [];
    var entries = input.log.filter(function(e) { return P.entryInYear(e, year); });
    var included = entries.filter(function(e) { return excludedIds.indexOf(e.id) === -1; });
    var all = P.practiceEvidence(entries, year);
    var printed = P.practiceEvidence(included, year);
    var planned = P.planPracticeNames(plan.qualifyingActivities)
      .filter(function(p) { return ticked.indexOf(p) === -1; });
    // Ticked practices with something to show in the report. The others have a
    // problem below already, so the notes leave them alone.
    var supported = ticked.filter(function(p) { return printed[p].count > 0; });

    ticked.forEach(function(p) {
      if (all[p].count) return;
      add('evidence', 'problem', 'no-entries:' + p,
        quoted(p) + ' is ticked, but the Activity Log has nothing for it in ' + year + '.',
        addEntry(p), p);
    });

    ticked.forEach(function(p) {
      if (!all[p].count || printed[p].count) return;
      add('evidence', 'problem', 'all-excluded:' + p,
        quoted(p) + ' is ticked, but ' + (all[p].count === 1 ?
          'its only ' + year + ' log entry is' : 'all ' + all[p].count + ' of its ' + year + ' log entries are') +
          ' excluded from the report, so the PDF will show no log entries for it.',
        section('logEntries'), p);
    });

    planned.forEach(function(p) {
      if (all[p].count) return;
      add('evidence', 'problem', 'plan-not-done:' + p,
        'Your plan commits to ' + quoted(p) + ', but it isn’t ticked in Part II and nothing is logged for it in ' + year + '.',
        addEntry(p), p);
    });

    // Yearly targets, for the practices that have no evidence problem above.
    var T = Array.isArray(input.targets) ? input.targetsApi || targetsApi() : null;
    if (T) {
      var troubled = findings.filter(function(f) { return f.group === 'evidence'; })
        .map(function(f) { return f.practice; });
      P.PRACTICES.forEach(function(p) {
        if (ticked.indexOf(p) === -1 && planned.indexOf(p) === -1) return;
        if (troubled.indexOf(p) !== -1) return;
        input.targets.forEach(function(t) {
          if (!t || t.practice !== p || !T.appliesTo(t, year)) return;
          var prog = T.progress(t, included, year);
          // Without a usable amount and unit there is nothing to measure.
          if (prog.met || !(prog.amount > 0) || !T.unitLabel(prog.unit, 1)) return;
          var name = 'Your target “' + t.label + '” for ' + quoted(p);
          var numbers = T.summary(t, prog) + ' ' + period(prog.window, year) + '.';
          if (T.progress(t, entries, year).met) {
            add('evidence', 'problem', 'target-not-met:' + t.id,
              name + ' is met in the Activity Log but not in this report, because of log entries excluded from it: ' + numbers,
              section('logEntries'), p);
          } else {
            add('evidence', 'problem', 'target-not-met:' + t.id,
              name + ' is not met: ' + numbers, addEntry(t.entryType || p), p);
          }
        });
      });
    }

    planned.forEach(function(p) {
      if (!all[p].count) return;
      add('evidence', 'note', 'plan-not-ticked:' + p,
        'Your plan commits to ' + quoted(p) + ' and the Activity Log has ' +
          (all[p].count === 1 ? '1 entry' : all[p].count + ' entries') + ' for it in ' + year +
          ', but it isn’t ticked in Part II. Tick it there, or use “Update from Activity Log” at the top of this page.',
        section('qualifying'), p);
    });

    supported.forEach(function(p) {
      if (printed[p].photos) return;
      add('evidence', 'note', 'no-photos:' + p,
        quoted(p) + ' has no photos: ' + (printed[p].count === 1 ?
          'the 1 log entry for it in this report doesn’t have one.' :
          'none of the ' + printed[p].count + ' log entries for it in this report has one.'),
        link('/activity', 'Open the Activity Log'), p);
    });

    if (supported.indexOf('Census') !== -1 && harvestOnly(printed.Census)) {
      add('evidence', 'note', 'census-harvest-only',
        quoted('Census') + ' is ticked, but this report has only harvest records' +
          (printed.Census.purchases ? ' and purchases' : '') + ' to back it up, not a count or survey.',
        addEntry('Census', 'Add a Census entry'), 'Census');
    }

    // Entries saved from a photo alone (quick entry) print as they are, so say
    // how many still wait for their details.
    var quick = included.filter(function(e) { return e && e.quick === true; }).length;
    if (quick) {
      add('evidence', 'note', 'quick-entries',
        (quick === 1 ? '1 log entry in this report was' : quick + ' log entries in this report were') +
          ' saved as a quick photo entry and still ' + (quick === 1 ? 'needs its' : 'need their') +
          ' details. Look for “Add details” on the entry in the Activity Log.',
        link('/activity?year=' + year, 'Open the Activity Log'));
    }

    var left = entries.length - included.length;
    if (left) {
      add('evidence', 'note', 'excluded-entries',
        (entries.length === 1 ? 'The only log entry for ' + year + ' is' :
          left + ' of the ' + entries.length + ' log entries for ' + year + (left === 1 ? ' is' : ' are')) +
          ' excluded from the report and won’t print.',
        section('logEntries'));
    }

    var why = input.map && input.map.reason;
    if (report.overviewMap === true && (why === 'no-image' || why === 'no-pins')) {
      add('evidence', 'note', 'map-left-out',
        'The map of the year’s activity is ticked in Part V, but it will be left out of the PDF: ' +
          (why === 'no-image' ? 'the property has no image. Add one in Settings.' :
            'no log entry in this report has a location.'),
        section('supplemental'));
    }

    return findings;
  }

  var api = { SCOPE_NOTE: SCOPE_NOTE, partLabel: partLabel, practiceLabel: practiceLabel, check: check };
  if (typeof window !== 'undefined') window.ReportCheck = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
