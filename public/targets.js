// Plan targets: the owner's own yearly commitments ("3 spotlight counts, August
// to October") and how far the Activity Log has got with each. Attached as
// window.Targets.
//
// Pure functions only: no DOM, so Node can require() it too. Which log entries
// count for which practice comes from practices.js, looked up when it is needed.
//
// A target: { id, practice, label, amount, unit, entryType, surveyType,
//   windowStart, windowEnd, since, createdAt, updatedAt }. It applies to every
// year from `since` on. windowStart/windowEnd are 'MM-DD', both or neither.
(function() {
  var UNITS = ['entries', 'acres', 'months'];
  var UNIT_WORDS = {
    entries: ['entry', 'entries'], acres: ['acre', 'acres'], months: ['month', 'months']
  };

  // The survey types of a Census entry. Same as the options of #ce-surveyType in
  // activity.html, minus the blank one; keep the two in step.
  var SURVEY_TYPES = [
    'Spotlight Count', 'Stand Count', 'Aerial Count', 'Track Count', 'Browse Utilization',
    'Incidental Observation', 'Camera Survey', 'Harvest Data', 'Other'
  ];

  // The practices whose entries record acres. Same as the keys of
  // PRACTICE_ACRES_FIELD in store.js; keep the two in step.
  var ACRES_PRACTICES = ['Habitat Control', 'Erosion Control', 'Supplemental Food', 'Supplemental Shelter'];

  var MAX_LABEL = 80;
  var CLOSING_SOON_DAYS = 14;
  var DAY_MS = 86400000;
  var MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  // practices.js's API: the page's copy, or in Node the module itself.
  function practicesApi() {
    if (typeof window !== 'undefined') return window.Practices;
    return require('./practices.js');
  }

  function isPractice(name) {
    return practicesApi().PRACTICES.indexOf(name) >= 0;
  }

  function text(v) {
    return v === null || v === undefined ? '' : String(v).trim();
  }

  // A number from a number or a form field's text; NaN when it is neither.
  function toNumber(v) {
    if (typeof v === 'number') return v;
    return typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function pad(n) {
    return (n < 10 ? '0' : '') + n;
  }

  // True for a real 'MM-DD' (29 February included).
  function isMonthDay(v) {
    var m = /^(\d{2})-(\d{2})$/.exec(v);
    return !!m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= MONTH_DAYS[m[1] - 1];
  }

  // 'YYYY-MM-DD' for a date string or Date (its local day); today when it is neither.
  function dayOf(v) {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
    var d = v && typeof v.getFullYear === 'function' && !isNaN(v.getTime()) ? v : new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  // Whole days from one 'YYYY-MM-DD' to another.
  function daysBetween(from, to) {
    function utc(s) { return Date.UTC(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8, 10)); }
    return Math.round((utc(to) - utc(from)) / DAY_MS);
  }

  // The word for a unit: "entry" for 1, "entries" for anything else.
  function unitLabel(unit, n) {
    var words = UNIT_WORDS[unit];
    return words ? words[Number(n) === 1 ? 0 : 1] : '';
  }

  // [{ value, label }] for "which entries count"; [] for an unknown practice.
  function entryTypeOptions(practice) {
    if (!isPractice(practice)) return [];
    var census = practice === 'Census';
    var out = [
      { value: '', label: 'Any entry for this practice' },
      { value: practice, label: census ? 'Counts and surveys' : practice + ' entries' }
    ];
    if (census) out.push({ value: 'Harvest', label: 'Harvest records' });
    out.push({ value: 'Purchase', label: 'Purchases' });
    return out;
  }

  // The units a practice can be measured in; [] for an unknown practice.
  function unitOptions(practice) {
    if (!isPractice(practice)) return [];
    return UNITS.filter(function(u) {
      return u !== 'acres' || ACRES_PRACTICES.indexOf(practice) >= 0;
    });
  }

  // A clean copy of the editable fields. It drops a window that has only one
  // usable end, so validate() what the user typed before normalizing it. An
  // amount that isn't a number becomes NaN, which validate() rejects.
  function normalize(input) {
    input = input || {};
    var entryType = text(input.entryType);
    var start = text(input.windowStart), end = text(input.windowEnd);
    var windowed = isMonthDay(start) && isMonthDay(end);
    var unit = text(input.unit);
    var amount = toNumber(input.amount);
    // Progress in acres is measured to two decimals, so the amount is held to
    // the same precision; otherwise 12.344 of 12.344 acres would read as unmet.
    if (unit === 'acres' && isFinite(amount)) amount = Math.round(amount * 100) / 100;
    return {
      practice: text(input.practice),
      label: text(input.label),
      amount: amount,
      unit: unit,
      entryType: entryType,
      surveyType: entryType === 'Census' ? text(input.surveyType) : '',
      windowStart: windowed ? start : '',
      windowEnd: windowed ? end : ''
    };
  }

  // '' when the target (a stored one, or raw form values) is valid, else one
  // sentence saying what to fix.
  function validate(target) {
    target = target || {};
    var t = normalize(target);
    if (!isPractice(t.practice)) return 'Choose one of the seven practices.';
    if (!t.label) return 'Give the target a short label.';
    if (t.label.length > MAX_LABEL) return 'Shorten the label to ' + MAX_LABEL + ' characters or fewer.';
    if (UNITS.indexOf(t.unit) < 0) return 'Choose entries, acres or months as the unit.';
    if (unitOptions(t.practice).indexOf(t.unit) < 0) {
      return t.practice + ' entries don’t record acres, so choose entries or months as the unit.';
    }
    if (!isFinite(t.amount) || t.amount <= 0) return 'Enter an amount greater than zero.';
    if (t.unit === 'entries' && t.amount % 1 !== 0) return 'Enter a whole number of entries.';
    if (t.unit === 'months' && (t.amount % 1 !== 0 || t.amount > 12)) {
      return 'Enter a whole number of months from 1 to 12.';
    }
    if (!entryTypeOptions(t.practice).some(function(o) { return o.value === t.entryType; })) {
      return 'Choose a type of entry that counts toward ' + t.practice + '.';
    }
    // The two combinations that could never be met
    if (t.unit === 'acres' && t.entryType && t.entryType !== t.practice) {
      return 'Purchases don’t record acres, so count any entry or ' + t.practice +
        ' entries, or choose entries or months as the unit.';
    }
    var start = text(target.windowStart), end = text(target.windowEnd);
    if (!start && !end) return '';
    if (!start || !end) return 'Give the window both a start and an end, or leave both blank.';
    if (!isMonthDay(start) || !isMonthDay(end)) return 'Enter the window’s start and end as a month and day.';
    if (start > end) return 'The window must start on or before the day it ends, within one calendar year.';
    var span = +end.slice(0, 2) - +start.slice(0, 2) + 1;
    if (t.unit === 'months' && t.amount > span) {
      return 'That window covers only ' + span + (span === 1 ? ' month' : ' months') +
        ', so the target can’t be more than ' + span + '.';
    }
    return '';
  }

  // True when the target is in force in the given year (string or number).
  function appliesTo(target, year) {
    return !!target && toNumber(target.since) <= toNumber(year);
  }

  // Whether an entry is of the kind the target counts, whatever its date.
  function matches(target, entry) {
    if (!target || practicesApi().entryPractices(entry).indexOf(target.practice) < 0) return false;
    if (!target.entryType) return true;
    if (entry.type !== target.entryType) return false;
    return target.entryType !== 'Census' || !target.surveyType ||
      entry['ce-surveyType'] === target.surveyType;
  }

  // The target's window in one year as real dates, or null when it has none.
  // 29 February becomes the 28th in a year without one.
  function windowFor(target, year) {
    if (!target || !isMonthDay(target.windowStart) || !isMonthDay(target.windowEnd)) return null;
    var leap = new Date(Date.UTC(+year, 1, 29)).getUTCMonth() === 1;
    function date(md) { return year + '-' + (md === '02-29' && !leap ? '02-28' : md); }
    return { start: date(target.windowStart), end: date(target.windowEnd) };
  }

  // How far one year's log gets toward a target:
  //   { done, amount, met, remaining, unit, window }
  // window is null or { start, end, state: 'upcoming'|'open'|'closed',
  // daysToOpen, daysToClose }. Both ends are inside the window; daysToOpen is 0
  // once it is open, and daysToClose is 0 on its last day and after it.
  function progress(target, log, year, today) {
    target = target || {};
    var P = practicesApi();
    var win = windowFor(target, year);
    var entries = (Array.isArray(log) ? log : []).filter(function(e) {
      if (!P.entryInYear(e, year) || !matches(target, e)) return false;
      if (!win) return true;
      var day = e.datetime.slice(0, 10);
      return day.length === 10 && day >= win.start && day <= win.end;
    });

    var done = entries.length;
    if (target.unit === 'acres') {
      var evidence = P.practiceEvidence(entries, year)[target.practice];
      done = evidence ? round2(evidence.acres) : 0;
    } else if (target.unit === 'months') {
      var months = {};
      entries.forEach(function(e) {
        var m = /^\d{4}-(0[1-9]|1[0-2])/.exec(e.datetime);
        if (m) months[m[1]] = true;
      });
      done = Object.keys(months).length;
    }

    if (win) {
      var now = dayOf(today);
      win.state = now < win.start ? 'upcoming' : now > win.end ? 'closed' : 'open';
      win.daysToOpen = Math.max(0, daysBetween(now, win.start));
      win.daysToClose = Math.max(0, daysBetween(now, win.end));
    }
    var amount = toNumber(target.amount);
    return {
      done: done, amount: target.amount, met: done >= amount,
      remaining: Math.max(0, round2(amount - done)) || 0, unit: target.unit, window: win
    };
  }

  // "2 of 3 entries", from a target and its progress().
  function summary(target, prog) {
    return prog.done + ' of ' + prog.amount + ' ' + unitLabel(prog.unit, prog.amount);
  }

  function applicable(targets, year) {
    return (Array.isArray(targets) ? targets : []).filter(function(t) { return appliesTo(t, year); });
  }

  // Where one practice stands for a year: { total, met, state }, state being
  // 'no-targets', 'met' (every target), 'started' (some evidence) or 'not-started'.
  function practiceStatus(targets, log, year, practice, today) {
    var mine = applicable(targets, year).filter(function(t) { return t.practice === practice; });
    var met = mine.filter(function(t) { return progress(t, log, year, today).met; }).length;
    var state = 'not-started';
    if (!mine.length) state = 'no-targets';
    else if (met === mine.length) state = 'met';
    else {
      var evidence = practicesApi().practiceEvidence(log, year)[practice];
      if (evidence && evidence.count) state = 'started';
    }
    return { total: mine.length, met: met, state: state };
  }

  // Which practices are complete in a year: the one definition behind the home
  // page's ring and the compliance history.
  //   { tracked, usesTargets, practices: { <name>: { entries, status, complete } }, done }
  // tracked is the plan's practices, or all seven when the plan names none, and
  // done is how many of those are complete. Only the tracked practices' targets
  // take part. A practice with any is complete once all of them are met; one
  // without (status null) is complete once something is logged.
  function yearSummary(targets, log, year, planPractices, today) {
    var P = practicesApi();
    var planned = Array.isArray(planPractices) ? planPractices : [];
    var tracked = P.PRACTICES.filter(function(p) { return planned.indexOf(p) >= 0; });
    if (!tracked.length) tracked = P.PRACTICES.slice();
    var evidence = P.practiceEvidence(log, year);
    var out = { tracked: tracked, usesTargets: false, practices: {}, done: 0 };
    P.PRACTICES.forEach(function(p) {
      var isTracked = tracked.indexOf(p) >= 0;
      var status = isTracked ? practiceStatus(targets, log, year, p, today) : null;
      if (status && !status.total) status = null;
      var complete = status ? status.state === 'met' : evidence[p].count > 0;
      out.practices[p] = { entries: evidence[p].count, status: status, complete: complete };
      if (status) out.usesTargets = true;
      if (isTracked && complete) out.done++;
    });
    return out;
  }

  // This year's unmet targets whose window is open or still to come, by start date:
  // [{ key, targetId, practice, label, start, end, state, daysToClose, closingSoon, summary }]
  function calendarItems(targets, log, today) {
    var day = dayOf(today);
    var year = +day.slice(0, 4);
    var items = [];
    applicable(targets, year).forEach(function(t) {
      var p = progress(t, log, year, day);
      if (!p.window || p.met || p.window.state === 'closed') return;
      items.push({
        key: 'target|' + t.id + '|' + year, targetId: t.id, practice: t.practice, label: t.label,
        start: p.window.start, end: p.window.end, state: p.window.state,
        daysToClose: p.window.daysToClose,
        closingSoon: p.window.state === 'open' && p.window.daysToClose <= CLOSING_SOON_DAYS,
        summary: summary(t, p)
      });
    });
    return items.sort(function(a, b) {
      return a.start < b.start ? -1 : a.start > b.start ? 1 : 0;
    });
  }

  var api = {
    UNITS: UNITS,
    SURVEY_TYPES: SURVEY_TYPES,
    unitLabel: unitLabel,
    entryTypeOptions: entryTypeOptions,
    unitOptions: unitOptions,
    normalize: normalize,
    validate: validate,
    appliesTo: appliesTo,
    matches: matches,
    windowFor: windowFor,
    progress: progress,
    summary: summary,
    practiceStatus: practiceStatus,
    yearSummary: yearSummary,
    calendarItems: calendarItems
  };
  if (typeof window !== 'undefined') window.Targets = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
