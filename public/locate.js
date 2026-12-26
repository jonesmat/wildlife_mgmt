// Reads the device's position. Attached as window.Locate.
//
//   var job = Locate.get({ onProgress: function(reading) { ... } });
//   job.then(function(reading) { ... }, function(err) { show(err.message); });
//   job.cancel();
//
// A reading is { lat, lon, acc, at }: acc is the reported accuracy in metres,
// `at` an ISO time. A failure is { code, message }, where code is
// 'unsupported', 'denied', 'unavailable' or 'timeout' and message is a sentence
// to show as it is.
//
// cancel() turns the GPS off and leaves the promise pending for good: neither
// callback runs afterwards, so whoever cancels resets their own screen. Pages
// must cancel when they are left (spaOnLeave). It does nothing once settled.
//
// describe() words distances with geo.js, so load /geo.js first; without it
// describe() gives ''. Holds no state, so running this file twice is harmless.
(function() {
  var MESSAGES = {
    unsupported: 'This browser can\'t give the app your location, so set the spot by hand instead.',
    denied: 'Location is turned off for this site. Allow it in your browser\'s settings for this site, check that location is on for your device, then try again.',
    unavailable: 'Your device couldn\'t work out where it is. Move into the open, away from buildings and trees, and try again.',
    timeout: 'Finding your position took too long. Try again, in the open if you can.'
  };

  function geoFit() {
    if (typeof window !== 'undefined') return window.GeoFit;
    return require('./geo.js');
  }

  function supported() {
    return typeof window !== 'undefined' && !!window.isSecureContext &&
      !!(window.navigator && window.navigator.geolocation);
  }

  function failure(code) {
    return { code: code, message: MESSAGES[code] };
  }

  // The best position the device can give within a few seconds.
  //
  //   goodEnough  stop as soon as the accuracy is this many metres or better (10)
  //   settleMs    how long to wait for a better reading after the first (8000)
  //   timeoutMs   the longest the whole thing may take (25000)
  //   onProgress  called with each reading better than the last
  //   geolocation stands in for navigator.geolocation in tests
  function get(opts) {
    opts = opts || {};
    var geolocation = opts.geolocation || (supported() ? window.navigator.geolocation : null);
    var goodEnough = opts.goodEnough === undefined ? 10 : opts.goodEnough;
    var settleMs = opts.settleMs === undefined ? 8000 : opts.settleMs;
    var timeoutMs = opts.timeoutMs === undefined ? 25000 : opts.timeoutMs;

    var best = null, lost = false, done = false;
    var watchId, settleTimer, limitTimer, resolve, reject;

    function stop() {
      done = true;
      clearTimeout(settleTimer);
      clearTimeout(limitTimer);
      if (watchId !== undefined) geolocation.clearWatch(watchId);
    }

    // End with what there is so far.
    function finish(code) {
      if (done) return;
      stop();
      if (best) resolve(best);
      else reject(failure(code));
    }

    function startSettling() {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(function() { finish('unavailable'); }, settleMs);
    }

    function onPosition(pos) {
      var c = pos && pos.coords;
      if (done || !c || !isFinite(c.latitude) || !isFinite(c.longitude) || !(c.accuracy >= 0)) return;
      if (best && c.accuracy >= best.acc) return;
      if (!best) startSettling();
      best = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, at: new Date().toISOString() };
      try {
        if (opts.onProgress) opts.onProgress(best);
      } finally {
        if (best.acc <= goodEnough) finish();
      }
    }

    function onError(err) {
      if (done) return;
      var code = err && err.code;
      if (code === 1) finish('denied');
      else if (code === 3) finish('timeout');
      // "No position" is often only for the moment: the watch goes on, so give
      // it as long as a poor reading gets.
      else if (!best && !lost) { lost = true; startSettling(); }
    }

    var promise = new Promise(function(res, rej) { resolve = res; reject = rej; });
    promise.cancel = function() { if (!done) stop(); };

    if (!geolocation) { finish('unsupported'); return promise; }
    limitTimer = setTimeout(function() { finish(lost ? 'unavailable' : 'timeout'); }, timeoutMs);
    try {
      watchId = geolocation.watchPosition(onPosition, onError, { enableHighAccuracy: true, maximumAge: 0 });
    } catch (e) { finish('unavailable'); }
    // It may already have ended, from a callback inside watchPosition.
    if (done && watchId !== undefined) geolocation.clearWatch(watchId);
    return promise;
  }

  // 'accurate to about 26 ft', or '' when the accuracy isn't known.
  function describe(reading) {
    var G = geoFit();
    var distance = G && reading ? G.formatDistance(reading.acc) : '';
    return distance && 'accurate to ' + distance;
  }

  var api = { supported: supported, get: get, describe: describe };
  if (typeof window !== 'undefined') window.Locate = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
