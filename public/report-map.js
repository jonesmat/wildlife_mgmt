// The year's activity map in the printed annual report: which of the report's
// log entries go on which property image, and the legend's counts. Attached as
// window.ReportMap.
//
// Pure functions only: no DOM, so Node can require() it too. Which log entries
// count for which practice comes from practices.js, and what Part II of the form
// calls a practice from report-check.js; both are looked up when build() runs.
// The data may come from an imported backup, so nothing here trusts its shape.
(function() {
  var OTHER_CODE = '•';
  var OTHER_LABEL = 'Other entries';

  // Practice → marker code: the number on its heading in the printed Part IV,
  // the only place the form numbers the practices (Part II's boxes have none,
  // and list census fourth where Part IV has it last).
  var CODES = {
    'Habitat Control': '1', 'Erosion Control': '2', 'Predator Control': '3',
    'Supplemental Water': '4', 'Supplemental Food': '5', 'Supplemental Shelter': '6',
    'Census': '7'
  };

  // Marker code → ring colour. The colours are the Okabe–Ito colour-blind-safe
  // set; the code alone has to be enough, because the report may be printed in
  // black and white.
  var COLORS = {
    '1': '#009E73', '2': '#E69F00', '3': '#D55E00', '4': '#CC79A7',
    '5': '#0072B2', '6': '#F0E442', '7': '#56B4E9'
  };
  COLORS[OTHER_CODE] = '#999999';

  // The other scripts' APIs: the page's copies, or in Node the modules themselves.
  function practicesApi() {
    if (typeof window !== 'undefined') return window.Practices;
    return require('./practices.js');
  }

  function practiceLabel(practice) {
    var check = typeof window !== 'undefined' ? window.ReportCheck : require('./report-check.js');
    // The fallback covers a tab opened before report-check.js had practiceLabel.
    return check && check.practiceLabel ? check.practiceLabel(practice) : practice;
  }

  function list(v) { return Array.isArray(v) ? v : []; }
  function text(v) { return typeof v === 'string' ? v.trim() : ''; }

  function isPoint(p) {
    return !!p && [p.x, p.y].every(function(v) {
      return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 1;
    });
  }

  // 0 → 'A', 25 → 'Z', 26 → 'AA'
  function letters(i) {
    return (i >= 26 ? letters(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);
  }

  // The log entries the printed report holds: dated in its year and not excluded.
  function includedEntries(log, year, excludedLogIds, practices) {
    var P = practices || practicesApi();
    var excluded = list(excludedLogIds);
    return list(log).filter(function(e) {
      return P.entryInYear(e, year) && excluded.indexOf(e.id) === -1;
    });
  }

  // The property images that can be printed, each id once: the current one
  // first, then the others newest first.
  function orderedImages(propertyImages, currentId) {
    var seen = new Set();
    var images = list(propertyImages).filter(function(img) {
      if (!img || !text(img.filename) || seen.has(img.id)) return false;
      seen.add(img.id);
      return true;
    }).reverse(); // stored oldest first; the sort keeps this order for equal dates
    return images.sort(function(a, b) {
      if ((a.id === currentId) !== (b.id === currentId)) return a.id === currentId ? -1 : 1;
      var ta = text(a.uploadedAt), tb = text(b.uploadedAt);
      return ta === tb ? 0 : ta > tb ? -1 : 1;
    });
  }

  // The maps to print for one report.
  //   log, propertyImages, currentPropertyImageId, routes   as in /api/data
  //   year, excludedLogIds                                  the report's
  //   practices   practices.js's API (default: window.Practices)
  // Returns:
  //   maps      one per property image with something to show, current image first:
  //     imageId, file, name, current
  //     markers  { x, y, code, practice, count }, one per spot per practice;
  //              practice is '' for entries that count toward none
  //     routes   { id, name, code, points, counts }: the census routes that
  //              `counts` of the included census entries used; code is a letter
  //     legend   { code, practice, label, entries, shown }, for each practice with
  //              an included entry: how many it has, and how many are on this map
  //     pinned   how many included entries have a marker on this map
  //   pinned    included entries that have a usable location, on any map
  //   unpinned  included entries that have none
  //   routed    how many of those are census entries whose route is drawn
  //   reason    why maps is empty: 'no-image', 'no-pins', or '' when it isn't
  function build(input) {
    input = input || {};
    var P = input.practices || practicesApi();
    var images = orderedImages(input.propertyImages, input.currentPropertyImageId);
    var entries = includedEntries(input.log, input.year, input.excludedLogIds, P);

    // In code order, so the legend reads 1 to 7. A practice this file has no
    // number for (practices.js gained one) is left out rather than mislabelled.
    var groups = P.PRACTICES.filter(function(p) { return CODES[p]; }).map(function(p) {
      return { code: CODES[p], practice: p, label: practiceLabel(p), entries: [] };
    }).sort(function(a, b) { return a.code < b.code ? -1 : 1; });
    groups.push({ code: OTHER_CODE, practice: '', label: OTHER_LABEL, entries: [] });

    var imageIds = new Set(images.map(function(img) { return img.id; }));
    var pinned = new Set(entries.filter(function(e) {
      return isPoint(e.loc) && imageIds.has(e.loc.img);
    }));

    entries.forEach(function(e) {
      var names = P.entryPractices(e);
      groups.forEach(function(g) {
        if (g.practice ? names.indexOf(g.practice) >= 0 : !names.length) g.entries.push(e);
      });
    });
    groups = groups.filter(function(g) { return g.entries.length; });

    // The routes the included census entries used, drawable ones only
    var routes = [], routeIds = new Set();
    list(input.routes).forEach(function(r) {
      if (!r || !imageIds.has(r.imageId) || routeIds.has(r.id)) return;
      var points = list(r.points).filter(isPoint).map(function(p) { return { x: p.x, y: p.y }; });
      var counts = entries.filter(function(e) {
        return e.type === 'Census' && !!e['ce-routeId'] && e['ce-routeId'] === r.id;
      }).length;
      if (points.length < 2 || !counts) return;
      routeIds.add(r.id);
      routes.push({ imageId: r.imageId, id: r.id, name: text(r.name) || 'Unnamed route', points: points, counts: counts });
    });

    var maps = images.map(function(img) {
      var markers = [], onMap = new Set();
      var legend = groups.map(function(g) {
        var shown = g.entries.filter(function(e) { return pinned.has(e) && e.loc.img === img.id; });
        var spots = {};
        shown.forEach(function(e) {
          onMap.add(e);
          // Entries logged at one point of interest share its exact location
          var x = Math.round(e.loc.x * 1e4) / 1e4, y = Math.round(e.loc.y * 1e4) / 1e4;
          var key = x + ',' + y;
          if (spots[key]) { spots[key].count++; return; }
          spots[key] = { x: x, y: y, code: g.code, practice: g.practice, count: 1 };
          markers.push(spots[key]);
        });
        return { code: g.code, practice: g.practice, label: g.label, entries: g.entries.length, shown: shown.length };
      });
      return {
        imageId: img.id, file: img.filename, name: text(img.name) || 'Property image',
        current: img.id === input.currentPropertyImageId,
        markers: markers,
        routes: routes.filter(function(r) { return r.imageId === img.id; }).map(function(r, i) {
          return { id: r.id, name: r.name, code: letters(i), points: r.points, counts: r.counts };
        }),
        legend: legend, pinned: onMap.size
      };
    }).filter(function(m) { return m.markers.length || m.routes.length; });

    return {
      maps: maps,
      pinned: pinned.size,
      unpinned: entries.length - pinned.size,
      routed: entries.filter(function(e) {
        return !pinned.has(e) && e.type === 'Census' && routeIds.has(e['ce-routeId']);
      }).length,
      reason: maps.length ? '' : images.length ? 'no-pins' : 'no-image'
    };
  }

  // build() for a stored report, from what /api/data returns.
  function forReport(data, report, year) {
    return build({
      log: data.log, year: year, excludedLogIds: report.excludedLogIds,
      propertyImages: data.propertyImages, currentPropertyImageId: data.currentPropertyImageId, routes: data.routes
    });
  }

  var api = { CODES: CODES, COLORS: COLORS, includedEntries: includedEntries, build: build, forReport: forReport };
  if (typeof window !== 'undefined') window.ReportMap = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
