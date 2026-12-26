// Ties a property image to the ground. Attached as window.GeoFit.
//
// Pure functions only: no DOM and no GPS access, so Node can require() it too.
//
// A calibration is image.geo = { aspect, points: [{ id, x, y, lat, lon, acc,
// source, at }] }: spots whose place on the image (0..1 fractions) and
// coordinates are both known. `aspect` is the image's width / height. From two
// or more of them fit() works out the scale, rotation and shift between image
// and ground. That model is never stored, only the points.
//
// The image is measured in heights, right and up (u = x * aspect, v = -y), and
// the ground in metres east and north of the points' centre. With both as
// complex numbers the fit is one line: ground = scale * image, where the
// complex `scale` (re, im) holds both the size and the rotation.
(function() {
  var EARTH_M = 6371008.8;
  var RAD = Math.PI / 180;
  var FT_PER_M = 1 / 0.3048;
  var FT_PER_MI = 5280;

  var MIN_GROUND_M = 5;           // points closer than this on the ground give no leverage
  var MIN_IMAGE_SPAN = 0.02;      // the same on the image, as a share of its diagonal
  var SHORT_IMAGE_SPAN = 0.15;    // enough to work with, but errors grow
  var POINT_OFF_M = 15;
  var MIN_AGREEMENT = 0.1;        // 1 = the points match perfectly, 0 = not at all
  var NEAR_MIN_M = 30;            // offer a spot this close however good the reading (about 100 ft)
  var NEAR_MAX_M = 100;           // and none farther than this however poor it is
  var NEAR_DEFAULT_M = 30;        // when the reading's accuracy isn't known
  var EDGE_EPS = 1e-9;            // arithmetic noise right at the image's edge
  var CARRY_EPS = 0.002;          // same as EPS in store.js's moveFraction; keep in step
  var BEARINGS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

  var FAILURES = {
    'too-few': 'Mark at least two spots on the image and give each its coordinates.',
    'no-aspect': 'The shape of the property image is not known, so it cannot be tied to the ground.',
    'bad-point': 'One of the points has a missing or impossible position or coordinates.',
    'disagree': 'The points do not agree with each other at all. Check that each one has the right coordinates.',
    'too-close': 'The points are too close together. Mark spots far apart, near opposite sides of the property.'
  };

  function isNum(v) {
    return typeof v === 'number' && isFinite(v);
  }

  function validLatLon(lat, lon) {
    return isNum(lat) && isNum(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  }

  // ── Coordinates as text ──

  // One angle, "N 30 16.032" or "30°16'01.9\"N", as { value, axis }; null when
  // it isn't one. `axis` is 'lat', 'lon' or '' (no hemisphere letter).
  function parseAngle(s) {
    var m = /^([NSEW])? ?([+-])?(\d+(?:\.\d+)?)(?:(?: ?° ?| )(\d+(?:\.\d+)?)(?:(?: ?' ?| )(\d+(?:\.\d+)?) ?"?| ?'?)| ?°?) ?([NSEW])?$/.exec(s);
    if (!m || (m[1] && m[6])) return null;
    var whole = /^\d+$/;
    if (m[4] !== undefined && (!whole.test(m[3]) || +m[4] >= 60)) return null;
    if (m[5] !== undefined && (!whole.test(m[4]) || +m[5] >= 60)) return null;
    var letter = m[1] || m[6] || '';
    var value = +m[3] + (m[4] || 0) / 60 + (m[5] || 0) / 3600;
    var negative = letter ? letter === 'S' || letter === 'W' : m[2] === '-';
    return {
      value: negative ? -value : value,
      axis: !letter ? '' : letter === 'N' || letter === 'S' ? 'lat' : 'lon'
    };
  }

  // The two angles of a pair as separate strings, or null when it isn't clear
  // where one ends and the other starts.
  function splitPair(s) {
    function at(i) { return [s.slice(0, i).trim(), s.slice(i).trim()]; }
    if (s.indexOf(',') >= 0) {
      var parts = s.split(',');
      return parts.length === 2 ? [parts[0].trim(), parts[1].trim()] : null;
    }
    var letters = [], degrees = [], m;
    for (var i = 0; i < s.length; i++) if (/[NSEW]/.test(s[i])) letters.push(i);
    if (letters.length) {
      if (letters.length !== 2) return null;
      return letters[0] === 0 ? at(letters[1]) : at(letters[0] + 1);
    }
    var re = /[+-]?\d+(?:\.\d+)? ?°/g;
    while ((m = re.exec(s))) degrees.push(m.index);
    if (degrees.length) return degrees.length === 2 ? at(degrees[1]) : null;
    var words = s.split(' ');
    return words.length === 2 ? words : null;
  }

  // Coordinates pasted or typed as text -> { lat, lon }, or null if unclear.
  function parseCoords(text) {
    if (typeof text !== 'string' || text.length > 100) return null;
    var s = text.toUpperCase()
      .replace(/[\u2018\u2019\u2032\u00b4`]/g, "'")
      .replace(/[\u201c\u201d\u2033]|''/g, '"')
      .replace(/[\u00ba\u02da]/g, '°')
      .replace(/[\u2212\u2013]/g, '-')
      .replace(/\s+/g, ' ').trim();
    var pair = splitPair(s);
    var a = pair && parseAngle(pair[0]);
    var b = pair && parseAngle(pair[1]);
    if (!a || !b) return null;
    // Letters on both or on neither, and never two of the same axis.
    if (a.axis === b.axis ? a.axis !== '' : !a.axis || !b.axis) return null;
    var lat = a.axis === 'lon' ? b.value : a.value;
    var lon = a.axis === 'lon' ? a.value : b.value;
    return validLatLon(lat, lon) ? { lat: lat, lon: lon } : null;
  }

  // Coordinates for display: '30.26720, -97.74310'.
  function formatCoords(lat, lon) {
    return lat.toFixed(5) + ', ' + lon.toFixed(5);
  }

  // ── Distances ──

  // Metres between two { lat, lon } (haversine).
  function distance(a, b) {
    var sLat = Math.sin((b.lat - a.lat) * RAD / 2);
    var sLon = Math.sin((b.lon - a.lon) * RAD / 2);
    var h = sLat * sLat + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * sLon * sLon;
    return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // A distance in US units, 'about 26 ft' or 'about 0.4 mi'; '' if not a number.
  function formatDistance(metres) {
    if (!isNum(metres)) return '';
    var ft = metres * FT_PER_M;
    if (Math.abs(ft) < 0.5) return 'less than 1 ft';
    if (ft < 100) return 'about ' + Math.round(ft) + ' ft';
    if (ft <= 1000) return 'about ' + (Math.round(ft / 10) * 10).toLocaleString('en-US') + ' ft';
    var mi = ft / FT_PER_MI;
    return 'about ' + (mi < 10 ? Math.round(mi * 10) / 10 : Math.round(mi).toLocaleString('en-US')) + ' mi';
  }

  // ── The fit ──

  // True when a reference point has a usable image position and coordinates.
  function validPoint(p) {
    return !!p && isNum(p.x) && isNum(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 &&
      validLatLon(p.lat, p.lon);
  }

  function failure(reason, text) {
    return { ok: false, reason: reason, message: FAILURES[text || reason] };
  }

  function mean(list, get) {
    return list.reduce(function(sum, p) { return sum + get(p); }, 0) / list.length;
  }

  // The largest distance between any two of [{ a, b }].
  function span(list) {
    var most = 0;
    list.forEach(function(p, i) {
      list.slice(i + 1).forEach(function(q) { most = Math.max(most, Math.hypot(p.a - q.a, p.b - q.b)); });
    });
    return most;
  }

  // Metres { e, n } of a coordinate from the model's centre, and back.
  function toMetres(model, lat, lon) {
    return {
      e: (lon - model.lon0) * RAD * EARTH_M * Math.cos(model.lat0 * RAD),
      n: (lat - model.lat0) * RAD * EARTH_M
    };
  }

  function fromMetres(model, e, n) {
    return {
      lat: model.lat0 + n / (RAD * EARTH_M),
      lon: model.lon0 + e / (RAD * EARTH_M * Math.cos(model.lat0 * RAD))
    };
  }

  // Metres on the ground per image height.
  function scaleOf(model) {
    return Math.hypot(model.re, model.im);
  }

  function fitWarnings(points, residuals, imageShare) {
    var out = [];
    if (points.length === 2) {
      out.push({ code: 'two-points', message: 'Two points work, but nothing checks them against each other. Add a third to catch a mistake.' });
    }
    if (imageShare < SHORT_IMAGE_SPAN) {
      out.push({ code: 'short-baseline', message: 'The points are close together on the image, so small errors grow across the rest of it. Mark spots farther apart.' });
    }
    residuals.map(function(metres, i) { return { metres: metres, i: i }; })
      .filter(function(r) {
        var acc = points[r.i].acc;
        return r.metres > Math.max(POINT_OFF_M, isNum(acc) ? 2 * acc : 0);
      })
      .sort(function(p, q) { return q.metres - p.metres; })
      .forEach(function(r) {
        // Three points can show that something is wrong but not which one it
        // is: how the error is shared out depends only on the triangle's shape.
        out.push({
          code: 'point-off',
          message: 'Point ' + (r.i + 1) + ' is ' + formatDistance(r.metres) + ' away from where the points together put it. ' +
            (points.length === 3
              ? 'With three points any one of them could be the wrong one, so check all three or add a fourth.'
              : 'Check its spot on the image and its coordinates.')
        });
      });
    return out;
  }

  // Least-squares scale + rotation + shift from reference points; see the top.
  function fit(points, aspect) {
    if (!Array.isArray(points) || points.length < 2) return failure('too-few');
    if (!isNum(aspect) || aspect <= 0) return failure('no-aspect');
    if (!points.every(validPoint)) return failure('bad-point');

    var model = {
      aspect: aspect,
      lat0: mean(points, function(p) { return p.lat; }),
      lon0: mean(points, function(p) { return p.lon; }),
      u0: mean(points, function(p) { return p.x * aspect; }),
      v0: mean(points, function(p) { return -p.y; }),
      re: 0, im: 0
    };
    var image = points.map(function(p) { return { a: p.x * aspect - model.u0, b: -p.y - model.v0 }; });
    var ground = points.map(function(p) {
      var g = toMetres(model, p.lat, p.lon);
      return { a: g.e, b: g.n };
    });
    var imageShare = span(image) / Math.hypot(aspect, 1);
    if (span(ground) < MIN_GROUND_M || imageShare < MIN_IMAGE_SPAN) return failure('too-close');

    var re = 0, im = 0, zz = 0, gg = 0;
    image.forEach(function(z, i) {
      var g = ground[i];
      re += z.a * g.a + z.b * g.b;
      im += z.a * g.b - z.b * g.a;
      zz += z.a * z.a + z.b * z.b;
      gg += g.a * g.a + g.b * g.b;
    });
    // Contradictory points (a mirrored layout, say) shrink the scale toward
    // zero, which would leave nothing to divide by in toImage.
    if (Math.hypot(re, im) < MIN_AGREEMENT * Math.sqrt(zz * gg)) return failure('bad-point', 'disagree');
    model.re = re / zz;
    model.im = im / zz;

    var residuals = image.map(function(z, i) {
      return Math.hypot(model.re * z.a - model.im * z.b - ground[i].a, model.re * z.b + model.im * z.a - ground[i].b);
    });
    var worst = null;
    if (points.length > 2) {
      residuals.forEach(function(metres, i) {
        if (!worst || metres > worst.metres) worst = { index: i, metres: metres };
      });
    }
    return {
      ok: true,
      model: model,
      n: points.length,
      residuals: residuals,
      rms: Math.sqrt(mean(residuals, function(r) { return r * r; })),
      worst: worst,
      metersPerWidth: scaleOf(model) * aspect,
      // The compass bearing of the image's "up".
      rotationDeg: Math.atan2(-model.im, model.re) / RAD || 0,
      warnings: fitWarnings(points, residuals, imageShare)
    };
  }

  // Where a coordinate falls on the image, and how far outside it if it does.
  function toImage(model, lat, lon) {
    var g = toMetres(model, lat, lon);
    var ss = model.re * model.re + model.im * model.im;
    var x = (model.u0 + (g.e * model.re + g.n * model.im) / ss) / model.aspect;
    var y = -(model.v0 + (g.n * model.re - g.e * model.im) / ss);
    function past(v) { return v < -EDGE_EPS ? v : v > 1 + EDGE_EPS ? v - 1 : 0; }
    // From the nearest spot on the image's edge to the point, right and up.
    var du = past(x) * model.aspect, dv = -past(y);
    if (!du && !dv) return { x: x, y: y, inside: true, outsideMetres: 0, bearing: '' };
    var east = model.re * du - model.im * dv, north = model.re * dv + model.im * du;
    var eighth = Math.round(Math.atan2(east, north) / RAD / 45);
    return { x: x, y: y, inside: false, outsideMetres: Math.hypot(east, north), bearing: BEARINGS[(eighth + 8) % 8] };
  }

  // The coordinates of a spot on the image.
  function toGround(model, x, y) {
    var a = x * model.aspect - model.u0, b = -y - model.v0;
    return fromMetres(model, model.re * a - model.im * b, model.re * b + model.im * a);
  }

  // A distance on the ground as a fraction of the image's width.
  function accuracyFraction(model, metres) {
    return isNum(metres) ? metres / (scaleOf(model) * model.aspect) : 0;
  }

  // ── Spots near a reading ──

  // The closest of `spots` ([{ x, y }], image fractions) to a coordinate, as
  // { index, metres }; the first of them on a tie. Null when none is usable.
  function nearest(model, spots, lat, lon) {
    var best = null;
    (Array.isArray(spots) ? spots : []).forEach(function(s, i) {
      if (!s || !validPoint({ x: s.x, y: s.y, lat: lat, lon: lon })) return;
      var metres = distance(toGround(model, s.x, s.y), { lat: lat, lon: lon });
      if (!best || metres < best.metres) best = { index: i, metres: metres };
    });
    return best;
  }

  // How close, in metres, a spot must be to a reading of this accuracy to be
  // offered in its place: a rough reading could be that far off.
  function nearRange(acc) {
    if (!isNum(acc) || acc <= 0) return NEAR_DEFAULT_M;
    return Math.min(NEAR_MAX_M, Math.max(NEAR_MIN_M, acc));
  }

  // ── Stored calibrations ──

  // Whether a stored image.geo is usable, and its fit; bad points are ignored.
  function status(geo) {
    var points = (geo && Array.isArray(geo.points) ? geo.points : []).filter(validPoint);
    var f = fit(points, geo ? geo.aspect : null);
    return { calibrated: f.ok, n: points.length, fit: f };
  }

  // The calibration moved onto a replacement image by the realignment affine m,
  // or null when too little of it survives. store.js does the same on upload
  // (carryGeo), where it can't use this file; keep the two in step.
  function carry(geo, m, newAspect) {
    if (!geo || !Array.isArray(geo.points) || !isNum(newAspect) || newAspect <= 0) return null;
    if (!Array.isArray(m) || m.length !== 6 || !m.every(isNum)) return null;
    function fraction(v) {
      if (v < -CARRY_EPS || v > 1 + CARRY_EPS) return null;
      return Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
    }
    var points = geo.points.filter(validPoint).map(function(p) {
      return Object.assign({}, p, {
        x: fraction(m[0] * p.x + m[1] * p.y + m[2]),
        y: fraction(m[3] * p.x + m[4] * p.y + m[5])
      });
    }).filter(function(p) { return p.x !== null && p.y !== null; });
    return points.length < 2 ? null : { aspect: newAspect, points: points };
  }

  var api = {
    parseCoords: parseCoords,
    formatCoords: formatCoords,
    distance: distance,
    formatDistance: formatDistance,
    validPoint: validPoint,
    fit: fit,
    toImage: toImage,
    toGround: toGround,
    accuracyFraction: accuracyFraction,
    NEAR_MIN_M: NEAR_MIN_M,
    NEAR_MAX_M: NEAR_MAX_M,
    NEAR_DEFAULT_M: NEAR_DEFAULT_M,
    nearest: nearest,
    nearRange: nearRange,
    status: status,
    carry: carry
  };
  if (typeof window !== 'undefined') window.GeoFit = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
