// The compliance history: the seven practices by year, with what each year's
// annual report says and what the Activity Log holds to support it. Attached as
// window.PracticeHistory (window.History is the browser's own).
//
// Pure functions only: no DOM, so Node can require() it too. Which log entries
// count for which practice comes from practices.js, and the owner's yearly
// targets from targets.js; both are looked up when they are needed. The data may
// come from an imported backup, so nothing here trusts its shape.
(function() {
  var DEFAULT_SPAN = 10;

  // The other scripts' APIs: the page's copies, or in Node the modules themselves.
  function practicesApi() {
    if (typeof window !== 'undefined') return window.Practices;
    return require('./practices.js');
  }

  function targetsApi() {
    if (typeof window !== 'undefined') return window.Targets;
    return require('./targets.js');
  }

  function isObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  // The year of a Date (its local one) or a 'YYYY-MM-DD'; this year when it is neither.
  function yearOf(now) {
    if (typeof now === 'string' && /^\d{4}-\d{2}-\d{2}/.test(now)) return +now.slice(0, 4);
    var valid = now && typeof now.getFullYear === 'function' && !isNaN(now.getTime());
    return (valid ? now : new Date()).getFullYear();
  }

  // A whole number from a number or a query string's text; NaN when it is neither.
  function toInteger(v) {
    if (typeof v === 'string' && v.trim() !== '') v = Number(v);
    return typeof v === 'number' && isFinite(v) ? Math.floor(v) : NaN;
  }

  // One year's report, or null when there is none or it isn't an object.
  function reportFor(reports, year) {
    var report = isObject(reports) ? reports[year] : null;
    return isObject(report) ? report : null;
  }

  // The earliest year with a report or any evidence; the current year when
  // there is none before it.
  function firstDataYear(log, reports, currentYear) {
    var P = practicesApi();
    var first = currentYear;
    (Array.isArray(log) ? log : []).forEach(function(e) {
      if (!P.entryPractices(e).length) return;
      var year = parseInt(e.datetime, 10);
      if (year < first && P.entryInYear(e, year)) first = year;
    });
    Object.keys(isObject(reports) ? reports : {}).forEach(function(key) {
      if (/^[1-9]\d{3}$/.test(key) && +key < first && reportFor(reports, key)) first = +key;
    });
    return first;
  }

  // The years one page of the table shows, and the `end` of the pages either side:
  //   { years, hasEarlier, hasLater, earlierEnd, laterEnd }
  //   log, reports  data.log and data.reports
  //   now           a Date or 'YYYY-MM-DD' (default: today)
  //   span          the most years to show (default 10)
  //   end           the last year to show (default: the current year), held
  //                 between the first year with data and the current year
  function yearRange(input) {
    input = input || {};
    var current = yearOf(input.now);
    var first = firstDataYear(input.log, input.reports, current);
    var span = toInteger(input.span);
    if (!(span >= 1)) span = DEFAULT_SPAN;
    var end = toInteger(input.end);
    end = isNaN(end) ? current : Math.min(current, Math.max(first, end));

    var years = [];
    for (var y = Math.max(first, end - span + 1); y <= end; y++) years.push(y);
    var hasEarlier = years[0] > first, hasLater = end < current;
    return {
      years: years,
      hasEarlier: hasEarlier,
      hasLater: hasLater,
      earlierEnd: hasEarlier ? years[0] - 1 : null,
      laterEnd: hasLater ? Math.min(current, end + span) : null
    };
  }

  // What a cell says. `inReport` is null when the year has no report.
  function cellState(inReport, entries) {
    if (inReport) return entries ? 'reported' : 'reported-no-entries';
    if (!entries) return 'none';
    return inReport === null ? 'logged' : 'logged-not-reported';
  }

  // The table for the given years:
  //   { years, currentYear, rows, reports, totals, ring }
  //   rows     one per practice: { practice, short, inPlan, cells }, with one cell
  //            per year: { year, hasReport, inReport, entries, photos, excluded,
  //            allExcluded, last, targets, state, href }
  //   reports  per year: { year, exists, updatedAt, ticked, href }
  //   totals   per year, in practices: { year, logged, reported, both }
  //   ring     the home page ring's numbers, { year, done, tracked, usesTargets },
  //            or null when the current year isn't shown
  // entries counts all the year's evidence; excluded is how many of those its
  // report leaves out, and allExcluded marks a ticked practice left with none.
  // inReport, reported and both are null for a year without a report.
  function build(input) {
    input = input || {};
    var P = practicesApi(), T = targetsApi();
    var log = input.log, targets = input.targets;
    var meta = isObject(input.reportsMeta) ? input.reportsMeta : {};
    var planned = P.planPracticeNames(isObject(input.plan) ? input.plan.qualifyingActivities : null);
    var currentYear = yearOf(input.now);
    var years = (Array.isArray(input.years) ? input.years : []).map(toInteger)
      .filter(function(y) { return !isNaN(y); });

    // Everything a column needs, worked out once per year
    var columns = years.map(function(year) {
      var report = reportFor(input.reports, year);
      var excluded = {};
      (report && Array.isArray(report.excludedLogIds) ? report.excludedLogIds : [])
        .forEach(function(id) { excluded['id:' + id] = true; });
      return {
        year: year,
        report: report,
        ticked: report ? P.planPracticeNames(report.qualifyingActivities) : [],
        excluded: excluded,
        evidence: P.practiceEvidence(log, year)
      };
    });

    function cell(col, practice) {
      var ev = col.evidence[practice];
      var inReport = col.report ? col.ticked.indexOf(practice) >= 0 : null;
      var excluded = ev.entries.filter(function(e) { return col.excluded['id:' + e.id]; }).length;
      // Targets are standing and editable, with no record of what they used to
      // be, so a past year is judged by the targets as they are set today.
      var status = T.practiceStatus(targets, log, col.year, practice, input.now);
      return {
        year: col.year,
        hasReport: !!col.report,
        inReport: inReport,
        entries: ev.count,
        photos: ev.photos,
        excluded: excluded,
        allExcluded: !!inReport && ev.count > 0 && excluded === ev.count,
        last: ev.last,
        targets: status.total ? status : null,
        state: cellState(inReport, ev.count),
        href: '/activity?year=' + col.year + '&practice=' + encodeURIComponent(practice)
      };
    }

    var ring = null;
    if (years.indexOf(currentYear) >= 0) {
      var summary = T.yearSummary(targets, log, currentYear, planned, input.now);
      ring = {
        year: currentYear, done: summary.done,
        tracked: summary.tracked.length, usesTargets: summary.usesTargets
      };
    }

    return {
      years: years,
      currentYear: currentYear,
      rows: P.PRACTICES.map(function(p) {
        return {
          practice: p,
          short: P.PRACTICE_SHORT[p],
          inPlan: planned.indexOf(p) >= 0,
          cells: columns.map(function(col) { return cell(col, p); })
        };
      }),
      reports: columns.map(function(col) {
        var updatedAt = isObject(meta[col.year]) ? meta[col.year].updatedAt : null;
        return {
          year: col.year,
          exists: !!col.report,
          updatedAt: col.report && typeof updatedAt === 'string' && updatedAt ? updatedAt : null,
          ticked: col.ticked.length,
          href: col.report ? '/report/' + col.year : null
        };
      }),
      totals: columns.map(function(col) {
        function hasEntries(p) { return col.evidence[p].count > 0; }
        return {
          year: col.year,
          logged: P.PRACTICES.filter(hasEntries).length,
          reported: col.report ? col.ticked.length : null,
          both: col.report ? col.ticked.filter(hasEntries).length : null
        };
      }),
      ring: ring
    };
  }

  var api = { yearRange: yearRange, build: build };
  if (typeof window !== 'undefined') window.PracticeHistory = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
