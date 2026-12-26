// Shared page helpers: HTML escaping, date formatting and data-API writes.
//
// Loaded from every page's <head>, before the page's own scripts. Pages must
// not define their own escHtml / escAttr / fmtDate: pages share one script
// realm under the SPA router (spa.js), so a page-level copy would replace
// these for every page visited afterwards.

// Escape a value for HTML — safe both as element text and inside a quoted
// attribute value. null, undefined, false, NaN and '' give ''; 0 gives '0'.
function escHtml(v) {
  if (v === null || v === undefined || v === false || v === '') return '';
  if (typeof v === 'number' && isNaN(v)) return '';
  return String(v).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// Same escaping; the name marks the places that build attribute values.
var escAttr = escHtml;

// Parse a stored date. A date with no time ("2026-03-02") is a calendar day,
// not an instant: `new Date('2026-03-02')` reads it as midnight UTC, which is
// the evening before in Texas. Such values are read as local noon instead.
// Returns null for anything that isn't a date.
function parseDate(s) {
  if (s instanceof Date) return isNaN(s) ? null : s;
  if (s === null || s === undefined || s === '') return null;
  var str = String(s);
  var d = /^\d{4}-\d{2}-\d{2}$/.test(str) ? new Date(str + 'T12:00:00') : new Date(str);
  return isNaN(d) ? null : d;
}

// "Mar 2, 2026". Anything that isn't a date gives '' — never the raw value:
// pages splice the result into HTML, and a malformed date in an imported
// backup is untrusted text.
function fmtDate(s) {
  var d = parseDate(s);
  if (!d) return '';
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

// "Mar 2" — for lists already grouped under a year.
function fmtDateShort(s) {
  var d = parseDate(s);
  if (!d) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// Send a write to the data API (store.js). Resolves to the parsed JSON
// response. Rejects with an Error when the write did not succeed, so a caller
// can never carry on as though something was saved when it wasn't:
//
//   try { await apiSend('POST', '/api/assets', asset); }
//   catch (err) { await showSaveError(err); return; }
function apiSend(method, url, body) {
  var opts = { method: method };
  if (body !== undefined) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  return fetch(url, opts).then(function(res) {
    return res.json().catch(function() { return null; }).then(function(data) {
      if (!res.ok) {
        var err = new Error((data && data.error) || ('The request failed (' + res.status + ').'));
        err.status = res.status;
        throw err;
      }
      return data;
    });
  });
}

// Tell the user a save, delete or upload didn't happen. `what` names the thing
// in the user's words, e.g. 'The asset was not saved.' Resolves once the
// message is dismissed.
function showSaveError(err, what) {
  var msg = (what || 'Your change was not saved.') +
    (err && err.message ? '\n' + err.message : '') +
    '\nNothing was changed. Try again; if it keeps failing, reload the page.';
  if (window.appDialog) return window.appDialog(msg, 'Could not save');
  window.alert(msg);
  return Promise.resolve();
}

// ── Installing the app ──
// window.appInstall: whether the app is on this device's home screen, and how
// it can be put there. It lives here because the browser offers an install
// once, early, on whichever page was opened first; Settings → Data Management
// shows the row, usually several soft navigations later.
//
//   state()      'installed'   running from its icon, or installed just now
//                'available'   prompt() will show the browser's install question
//                'installing'  the user said yes; the browser is adding it
//                'ios'         iPhone/iPad: only by hand, from the Share menu
//                'menu'        maybe by hand from the browser's menu, or it is
//                              already installed (the browser won't say which)
//                'unsupported' no way we know of
//   prompt()     resolves to 'accepted', 'dismissed' or 'unavailable'; never
//                rejects. Must be called from a click.
//   onChange(fn) calls fn(state) when the state changes; returns a function
//                that stops it. Pages must call that when they are left.
(function() {
  'use strict';
  if (window.appInstall) return; // the listeners below must be added only once

  var offer = null; // the browser's install event; good for one prompt() only
  var installed = false, installing = false;
  var listeners = [];

  function state() {
    var nav = window.navigator || {};
    var ua = nav.userAgent || '';
    if (installed || nav.standalone === true ||
        (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)) return 'installed';
    if (offer) return 'available';
    if (installing) return 'installing';
    // iPads call themselves Macs, but no Mac has a touch screen.
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return 'ios';
    if ('onbeforeinstallprompt' in window || /Android/.test(ua)) return 'menu';
    return 'unsupported';
  }

  function changed() {
    listeners.slice().forEach(function(fn) {
      try { fn(state()); } catch (e) { /* one listener must not stop the rest */ }
    });
  }

  window.addEventListener('beforeinstallprompt', function(ev) {
    // Deliberate: this stops Chrome on Android sliding its own install bar
    // over the page, where it would cover a form someone is filling in out in
    // the field. The Install button in Settings, and the browser's own menu
    // item, still work.
    ev.preventDefault();
    offer = ev;
    installed = installing = false; // only offered when it isn't installed
    changed();
  });

  window.addEventListener('appinstalled', function() {
    offer = null;
    installed = true;
    installing = false;
    changed();
    // Browsers are likelier to agree to keep an installed app's data, so ask
    // again. This announces the answer, which refreshes the row in Settings.
    if (window.storagePersistence) window.storagePersistence.request();
  });

  window.appInstall = {
    state: state,
    prompt: function() {
      var ev = offer;
      if (!ev) return Promise.resolve('unavailable');
      offer = null;
      return new Promise(function(resolve) {
        resolve(Promise.resolve(ev.prompt()).then(function() { return ev.userChoice; }));
      }).then(function(choice) {
        var accepted = !!choice && choice.outcome === 'accepted';
        if (accepted && !installed) installing = true;
        return accepted ? 'accepted' : 'dismissed';
      }, function() { return 'unavailable'; }).then(function(outcome) {
        changed();
        return outcome;
      });
    },
    onChange: function(fn) {
      listeners.push(fn);
      return function() { listeners = listeners.filter(function(f) { return f !== fn; }); };
    }
  };
})();
