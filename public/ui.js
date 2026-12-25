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
