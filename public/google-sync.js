// Optional Google Drive sync. The standard export archive (same format as
// the manual backup file) is stored in the user's Drive appDataFolder — a
// hidden, app-private area that only this app's OAuth client can see.
//
// Auth: sign-in uses the GIS authorization-code flow; the same-origin
// backend (worker.mjs on Cloudflare, server.js locally) exchanges the code
// using the client secret. When the backend has persistent storage (the
// TOKENS KV namespace on Cloudflare; data/oauth-tokens.json locally), it
// keeps the long-lived refresh token itself and this browser stores only an
// opaque device id — sync survives server restarts and redeploys, and the
// refresh token never sits in localStorage. Older sign-ins that stored the
// refresh token in the browser keep working until the user reconnects. If
// the backend isn't configured at all, the client falls back to the popup
// token flow with an hourly tap-to-sign-in.
//
// Requires a Google OAuth Client ID (Web application). Either hardcode it in
// DEFAULT_CLIENT_ID below for your deployment, or paste it in
// Settings → Data Management → Google Sync (stored per-browser in localStorage).
(function() {
  'use strict';

  var DEFAULT_CLIENT_ID = '462623472338-k5r76knldtvror94mvcfv417j2q6d9o0.apps.googleusercontent.com';
  var SCOPE = 'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email';
  var SYNC_FILENAME = 'wildlife-mgmt-sync.json';
  var GSI_SRC = 'https://accounts.google.com/gsi/client';

  // ── Sync diagnostics ──
  // A lightweight, always-on event log that records the credential lifecycle
  // (what got stored at sign-in, which credential a refresh used, the HTTP
  // status it got back, and the exact reason a sync paused). Kept in a small
  // ring buffer in page memory and mirrored to the console with a [gsync]
  // prefix so it's easy to filter. To capture a pause when it next happens,
  // open the browser console and run:  copy(gsync.debugLog())
  // then paste the result. No tokens or personal data are recorded.
  var SYNC_LOG = [];
  function slog(event, detail) {
    var entry = { t: new Date().toISOString(), event: event };
    if (detail !== undefined) entry.detail = detail;
    SYNC_LOG.push(entry);
    if (SYNC_LOG.length > 80) SYNC_LOG.shift();
    try { console.info('[gsync]', event, detail !== undefined ? detail : ''); } catch (e) {}
    return detail;
  }

  // Per-device sync bookkeeping (not secret): which Drive file revision and
  // local change stamp we last reconciled, and the connected account email.
  function meta() {
    try { return JSON.parse(localStorage.getItem('gsync-meta')) || {}; }
    catch (e) { return {}; }
  }
  function setMeta(m) { localStorage.setItem('gsync-meta', JSON.stringify(m)); }

  function clientId() {
    return localStorage.getItem('gsync-client-id') || DEFAULT_CLIENT_ID;
  }

  // ── Google Identity Services ──

  var gisLoading = null;
  function loadGis() {
    if (window.google && window.google.accounts) return Promise.resolve();
    if (gisLoading) return gisLoading;
    gisLoading = new Promise(function(resolve, reject) {
      var s = document.createElement('script');
      s.src = GSI_SRC;
      s.onload = function() { resolve(); };
      s.onerror = function() { gisLoading = null; reject(new Error('Could not load Google sign-in. Check your network and any content blockers.')); };
      document.head.appendChild(s);
    });
    return gisLoading;
  }

  var accessToken = null;
  var tokenExpires = 0;
  var tokenClient = null;

  // Tokens from the GIS token client live only in page memory, and
  // requestAccessToken() ALWAYS opens the OAuth popup — even when Google
  // needs no input from the user. Without caching, every page load's
  // auto-sync pops the OAuth window. Persisting the short-lived access
  // token across page loads means at most ~one popup per hour. Trade-off:
  // the token sits in localStorage, but it is scoped to this app's hidden
  // Drive folder + email only and expires within the hour.
  var TOKEN_KEY = 'gsync-token';

  function loadCachedToken() {
    try {
      var t = JSON.parse(localStorage.getItem(TOKEN_KEY));
      if (t && t.clientId === clientId() && Date.now() < t.expiresAt - 120000) return t;
    } catch (e) { /* fall through */ }
    return null;
  }

  function clearCachedToken() {
    accessToken = null;
    tokenExpires = 0;
    localStorage.removeItem(TOKEN_KEY);
  }

  function cacheToken(token, expiresIn) {
    accessToken = token;
    tokenExpires = Date.now() + (parseInt(expiresIn, 10) || 3600) * 1000;
    try {
      localStorage.setItem(TOKEN_KEY, JSON.stringify({
        token: accessToken, expiresAt: tokenExpires, clientId: clientId()
      }));
    } catch (e) { /* private mode etc. — cache is best-effort */ }
    return accessToken;
  }

  // ── Refresh credentials (renew access silently via the backend) ──
  // Preferred: the backend keeps the long-lived Google refresh token in its
  // own persistent storage and this browser holds only an opaque device id.
  // Legacy: older sign-ins stored the raw refresh token in localStorage; that
  // path keeps working until the user reconnects.
  var DEVICE_KEY = 'gsync-device';
  var REFRESH_KEY = 'gsync-refresh';

  function deviceId() { return localStorage.getItem(DEVICE_KEY) || ''; }
  function clearDeviceId() { localStorage.removeItem(DEVICE_KEY); }
  function refreshToken() { return localStorage.getItem(REFRESH_KEY) || ''; }
  function clearRefreshToken() { localStorage.removeItem(REFRESH_KEY); }

  // Resolves to a fresh access token, or null when the backend is absent,
  // there are no stored credentials, or the grant was revoked. Never shows UI.
  function refreshAccessToken() {
    var dev = deviceId();
    var rt = refreshToken();
    var cred = dev ? 'device' : (rt ? 'legacy-refresh-token' : 'none');
    if (!dev && !rt) {
      slog('refresh:no-credential', 'nothing stored — sign-in never yielded a device id or refresh token');
      return Promise.resolve(null);
    }
    slog('refresh:start', { credential: cred });
    return fetch('/oauth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dev ? { device_id: dev } : { refresh_token: rt })
    }).then(function(r) {
      if (r.status === 404 || r.status === 501) {
        slog('refresh:backend-unavailable', { status: r.status }); // backend not available
        return null;
      }
      return r.json().then(function(t) {
        if (r.status === 401) { // grant revoked
          slog('refresh:revoked', { status: 401, error: t && t.error, clearing: cred });
          clearDeviceId(); clearRefreshToken();
          return null;
        }
        if (!r.ok || !t.access_token) {
          slog('refresh:failed', { status: r.status, ok: r.ok, hasToken: !!(t && t.access_token), error: t && t.error });
          return null; // transient failure
        }
        slog('refresh:ok', { expiresIn: t.expires_in });
        return cacheToken(t.access_token, t.expires_in);
      });
    }).catch(function(e) {
      slog('refresh:network-error', String(e && e.message || e));
      return null; // offline etc. — treat as transient
    });
  }

  // ── Last-synced base snapshot (for three-way merges) ──
  // Stored in the app's IndexedDB (same DB store.js uses) because the data
  // can exceed localStorage limits. The snapshot is tagged with the Drive
  // revision it reconciled, so it's only trusted as a merge ancestor when it
  // matches the revision this device last synced with.
  var BASE_KEY = 'gsync-base';

  function openDb() {
    return new Promise(function(resolve, reject) {
      var req = indexedDB.open('wildlife-mgmt', 1);
      req.onupgradeneeded = function() {
        var db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      req.onsuccess = function() { resolve(req.result); };
      req.onerror = function() { reject(req.error); };
    });
  }

  function kvOp(mode, fn) {
    return openDb().then(function(db) {
      return new Promise(function(resolve, reject) {
        var tx = db.transaction('kv', mode);
        var req = fn(tx.objectStore('kv'));
        req.onsuccess = function() { resolve(req.result); };
        req.onerror = function() { reject(req.error); };
      });
    });
  }

  function fileNames(archive, group) {
    return Object.keys(((archive || {}).files || {})[group] || {});
  }

  function saveBase(archive, remoteModifiedTime) {
    return kvOp('readwrite', function(s) {
      return s.put({
        remoteModifiedTime: remoteModifiedTime,
        data: archive.data,
        fileKeys: {
          photos: fileNames(archive, 'photos'),
          'property-images': fileNames(archive, 'property-images')
        }
      }, BASE_KEY);
    }).catch(function() { /* best effort — merge falls back to the dialog */ });
  }

  function loadBase(expectedRemoteTime) {
    return kvOp('readonly', function(s) { return s.get(BASE_KEY); }).then(function(b) {
      return (b && expectedRemoteTime && b.remoteModifiedTime === expectedRemoteTime) ? b : null;
    }).catch(function() { return null; });
  }

  function clearBase() {
    return kvOp('readwrite', function(s) { return s.delete(BASE_KEY); }).catch(function() {});
  }

  // interactive=false must never show UI: it only succeeds when Google can
  // mint a token from an existing session + prior grant.
  function getToken(interactive) {
    if (accessToken && Date.now() < tokenExpires - 60000) {
      slog('token:memory-hit', { msLeft: tokenExpires - Date.now() });
      return Promise.resolve(accessToken);
    }
    var cached = loadCachedToken();
    if (cached) {
      slog('token:cache-hit', { msLeft: cached.expiresAt - Date.now() });
      accessToken = cached.token;
      tokenExpires = cached.expiresAt;
      return Promise.resolve(accessToken);
    }
    if (!clientId()) return Promise.reject(new Error('No Google Client ID configured.'));
    slog('token:need-refresh', { interactive: !!interactive });
    return refreshAccessToken().then(function(tok) {
      if (tok) return tok;
      if (!interactive) {
        // No silent path left (no refresh token, or backend unavailable).
        // The GIS popup must never open from a background sync — pause and
        // let the pill's tap (a user gesture) re-authenticate instead.
        slog('token:paused', 'silent refresh failed and no interactive gesture — raising Sync paused');
        var pauseErr = new Error('Sync paused — needs a quick sign-in.');
        pauseErr.needsInteraction = true;
        throw pauseErr;
      }
      slog('token:interactive-signin');
      return interactiveSignIn();
    });
  }

  // One-time sign-in. Prefers the authorization-code flow (yields a refresh
  // token via the backend, so this popup is the LAST one); falls back to the
  // plain token popup when the backend isn't configured.
  function interactiveSignIn() {
    return backendAvailable().then(function(hasBackend) {
      return loadGis().then(function() {
        return hasBackend ? codeFlow() : tokenFlow();
      });
    });
  }

  var backendProbe = null;
  function backendAvailable() {
    if (deviceId() || refreshToken()) return Promise.resolve(true); // it worked before
    if (backendProbe) return backendProbe;
    backendProbe = fetch('/oauth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    }).then(function(r) {
      return r.status === 400; // 'refresh_token required' = endpoint live + configured
    }).catch(function() { return false; });
    return backendProbe;
  }

  function codeFlow() {
    return new Promise(function(resolve, reject) {
      var codeClient = google.accounts.oauth2.initCodeClient({
        client_id: clientId(),
        scope: SCOPE,
        ux_mode: 'popup',
        callback: function(resp) {
          if (resp.error || !resp.code) {
            reject(new Error(resp.error_description || resp.error || 'Google sign-in was cancelled.'));
            return;
          }
          fetch('/oauth/exchange', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: resp.code })
          }).then(function(r) { return r.json().then(function(t) { return { ok: r.ok, t: t }; }); })
            .then(function(res) {
              if (!res.ok || !res.t.access_token) {
                reject(new Error(res.t.error || 'Sign-in could not be completed.'));
                return;
              }
              if (res.t.device_id) {
                // The backend stored the refresh token; we keep only the id
                localStorage.setItem(DEVICE_KEY, res.t.device_id);
                clearRefreshToken();
                slog('signin:stored-device-id', 'backend holds the refresh token — silent renewal available');
              } else if (res.t.refresh_token) {
                localStorage.setItem(REFRESH_KEY, res.t.refresh_token);
                slog('signin:stored-legacy-refresh-token', 'browser holds the refresh token — silent renewal available');
              } else {
                // Neither came back: Google issued no refresh token (typically a
                // re-consent without prompt=consent/access_type=offline). Sync
                // will work for ~1h, then pause with nothing to renew from.
                slog('signin:no-refresh-credential', 'exchange returned access token only — sync WILL pause in ~1h (no refresh token issued by Google)');
              }
              resolve(cacheToken(res.t.access_token, res.t.expires_in));
            }, reject);
        },
        error_callback: function(err) {
          reject(new Error(err && err.message ? err.message : 'Google sign-in was cancelled or blocked.'));
        }
      });
      codeClient.requestCode();
    });
  }

  function tokenFlow() {
    return new Promise(function(resolve, reject) {
      if (!tokenClient) {
        tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: clientId(),
          scope: SCOPE,
          callback: function() {},
          error_callback: function() {}
        });
      }
      tokenClient.callback = function(resp) {
        if (resp.error) { reject(new Error(resp.error_description || resp.error)); return; }
        resolve(cacheToken(resp.access_token, resp.expires_in));
      };
      tokenClient.error_callback = function(err) {
        reject(new Error(err && err.message ? err.message : 'Google sign-in was cancelled or blocked.'));
      };
      tokenClient.requestAccessToken({ prompt: '' });
    });
  }

  // ── Drive REST helpers ──

  function drive(path, opts) {
    opts = opts || {};
    opts.headers = opts.headers || {};
    opts.headers['Authorization'] = 'Bearer ' + accessToken;
    return fetch('https://www.googleapis.com' + path, opts).then(function(r) {
      if (r.status === 401) {
        clearCachedToken();
        throw new Error('Google session expired — sync again to reconnect.');
      }
      return r;
    });
  }

  function findRemote() {
    var q = encodeURIComponent("name = '" + SYNC_FILENAME + "'");
    // Newest first, so every device settles on the same file if a second one
    // was ever created. A failed listing must throw: read as "no backup yet",
    // it would make this device upload a brand-new file next to the real one.
    return drive('/drive/v3/files?spaces=appDataFolder&orderBy=modifiedTime%20desc&q=' + q + '&fields=files(id,modifiedTime,size)')
      .then(function(r) {
        if (!r.ok) throw new Error('Could not check Google Drive (' + r.status + ').');
        return r.json();
      })
      .then(function(j) { return (j.files && j.files[0]) || null; });
  }

  function downloadRemote(id) {
    return drive('/drive/v3/files/' + id + '?alt=media').then(function(r) {
      if (!r.ok) throw new Error('Drive download failed (' + r.status + ').');
      return r.json();
    });
  }

  // Resumable upload: works for archives of any size (photos make these big).
  function uploadRemote(existingId, jsonString) {
    var initPath = existingId
      ? '/upload/drive/v3/files/' + existingId + '?uploadType=resumable&fields=id,modifiedTime'
      : '/upload/drive/v3/files?uploadType=resumable&fields=id,modifiedTime';
    var metadata = existingId ? {} : { name: SYNC_FILENAME, parents: ['appDataFolder'] };
    return drive(initPath, {
      method: existingId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(metadata)
    }).then(function(r) {
      if (!r.ok) throw new Error('Drive upload could not start (' + r.status + ').');
      var session = r.headers.get('Location');
      return fetch(session, { method: 'PUT', body: jsonString });
    }).then(function(r) {
      if (!r.ok) throw new Error('Drive upload failed (' + r.status + ').');
      return r.json();
    });
  }

  function fetchEmail() {
    return drive('/oauth2/v3/userinfo').then(function(r) { return r.json(); })
      .then(function(j) { return j.email || ''; })
      .catch(function() { return ''; });
  }

  // ── Sync activity indicator (bottom-left pill, all pages) ──

  var indicatorEl = null;
  var indicatorTimer = null;
  function indicator(state, text) {
    if (!document.body) return;
    if (!document.getElementById('gsync-pill-style')) {
      var style = document.createElement('style');
      style.id = 'gsync-pill-style';
      style.textContent =
        '.gsync-pill{position:fixed;left:14px;bottom:14px;z-index:96;display:none;' +
          'align-items:center;gap:8px;background:#1a4a1a;color:white;border-radius:18px;' +
          'padding:7px 14px;font-family:Arial,sans-serif;font-size:0.8rem;font-weight:600;' +
          'box-shadow:0 3px 10px rgba(0,0,0,0.3);cursor:default}' +
        '.gsync-pill.show{display:flex}' +
        '.gsync-pill.error{background:#8b1a1a;cursor:pointer}' +
        '.gsync-pill.paused{background:#8b5a1a;cursor:pointer}' +
        '.gsync-pill.offline{background:#5a6270}' +
        '.gsync-spinner{width:13px;height:13px;border:2px solid rgba(255,255,255,0.35);' +
          'border-top-color:white;border-radius:50%;animation:gsyncSpin 0.8s linear infinite;flex-shrink:0}' +
        '@keyframes gsyncSpin{to{transform:rotate(360deg)}}' +
        '@media print{.gsync-pill{display:none !important}}';
      document.head.appendChild(style);
    }
    // The SPA router replaces the body on navigation, detaching the pill; if
    // it's missing or orphaned, (re)create it.
    if (!indicatorEl || !indicatorEl.isConnected) {
      indicatorEl = document.createElement('div');
      indicatorEl.className = 'gsync-pill';
      indicatorEl.setAttribute('role', 'status');
      indicatorEl.addEventListener('click', function() {
        if (indicatorEl.classList.contains('paused')) {
          // Click = user gesture, so the OAuth popup is permitted and (with
          // the existing grant) closes itself without asking anything.
          syncNow(true).catch(function() { /* surfaced via the pill */ });
        } else if (indicatorEl.classList.contains('error')) {
          location.href = '/settings';
        }
      });
      document.body.appendChild(indicatorEl);
    }
    clearTimeout(indicatorTimer);
    if (!state) { indicatorEl.classList.remove('show'); return; }
    indicatorEl.classList.toggle('error', state === 'error');
    indicatorEl.classList.toggle('paused', state === 'paused');
    indicatorEl.classList.toggle('offline', state === 'offline');
    indicatorEl.innerHTML = (state === 'syncing' ? '<span class="gsync-spinner"></span>' : '') + esc(text);
    indicatorEl.title = state === 'error' ? text + ' — tap to open Settings'
      : state === 'paused' ? 'Google needs a quick sign-in to keep syncing — tap to reconnect'
      : text;
    indicatorEl.classList.add('show');
    // 'paused' stays visible until acted on — it means edits aren't backed up.
    if (state !== 'syncing' && state !== 'paused') {
      indicatorTimer = setTimeout(function() { indicatorEl.classList.remove('show'); },
        state === 'error' ? 8000 : 2500);
    }
  }
  var esc = window.escHtml; // ui.js loads before this file on every page

  // How a plan target is named in the conflict dialog: "Census: Spotlight counts"
  function targetName(t) {
    return [t && t.practice, t && t.label].filter(Boolean).join(': ') || 'target';
  }

  // ── Conflict diff ──
  // Human summary of how the two archives differ, so the conflict dialog can
  // say what would actually be gained or lost by each choice.
  function diffArchives(localA, remoteA) {
    var L = (localA && localA.data) || {};
    var R = (remoteA && remoteA.data) || {};
    var device = [], drive = [], both = [];

    function byId(list) {
      var m = {};
      (list || []).forEach(function(x) { if (x && x.id != null) m[x.id] = x; });
      return m;
    }
    function phrase(n, one, many, items, labelFn) {
      var s = n + ' ' + (n === 1 ? one : many);
      if (labelFn && n && n <= 2) s += ' \u2014 ' + items.map(labelFn).join(', ');
      return s;
    }
    function compare(lList, rList, one, many, labelFn) {
      var lm = byId(lList), rm = byId(rList);
      var lOnly = [], rOnly = [], edited = 0;
      Object.keys(lm).forEach(function(id) {
        if (!rm[id]) lOnly.push(lm[id]);
        else if (JSON.stringify(lm[id]) !== JSON.stringify(rm[id])) edited++;
      });
      Object.keys(rm).forEach(function(id) { if (!lm[id]) rOnly.push(rm[id]); });
      if (lOnly.length) device.push(phrase(lOnly.length, one, many, lOnly, labelFn));
      if (rOnly.length) drive.push(phrase(rOnly.length, one, many, rOnly, labelFn));
      if (edited) both.push(phrase(edited, one, many, [], null));
    }
    function entryLabel(e) {
      var name = (e && (e.name || e.type)) || 'entry';
      var d = e && e.datetime ? String(e.datetime).slice(0, 10) : '';
      return '\u201c' + name + '\u201d' + (d ? ' (' + d + ')' : '');
    }
    function nameLabel(x) { return '\u201c' + ((x && x.name) || 'unnamed') + '\u201d'; }

    compare(L.log, R.log, 'activity log entry', 'activity log entries', entryLabel);
    compare(L.bucks, R.bucks, 'buck', 'bucks', nameLabel);
    compare(L.routes, R.routes, 'census route', 'census routes', nameLabel);
    compare(L.censusCampaigns, R.censusCampaigns, 'census campaign', 'census campaigns', nameLabel);
    compare(L.assets, R.assets, 'asset', 'assets', nameLabel);
    compare(L.pois, R.pois, 'point of interest', 'points of interest', nameLabel);
    compare(L.reminders, R.reminders, 'reminder', 'reminders', function(x) { return '“' + ((x && x.text) || 'reminder') + '”'; });
    compare(L.customEvents, R.customEvents, 'calendar event', 'calendar events', nameLabel);
    compare(L.targets, R.targets, 'plan target', 'plan targets', function(x) { return '\u201c' + targetName(x) + '\u201d'; });
    compare(L.propertyImages, R.propertyImages, 'property image', 'property images', null);

    var lr = L.reports || {}, rr = R.reports || {};
    Object.keys(lr).forEach(function(y) {
      if (!rr[y]) device.push('the ' + y + ' annual report');
      else if (JSON.stringify(lr[y]) !== JSON.stringify(rr[y])) both.push('the ' + y + ' annual report');
    });
    Object.keys(rr).forEach(function(y) { if (!lr[y]) drive.push('the ' + y + ' annual report'); });

    if ((L.planUpdatedAt || '') !== (R.planUpdatedAt || '')) {
      if ((L.planUpdatedAt || '') > (R.planUpdatedAt || '')) device.push('management plan edits');
      else drive.push('management plan edits');
    }

    return { device: device, drive: drive, both: both };
  }

  // ── Three-way merge ──
  // Merges local and Drive changes against the last-synced base snapshot.
  // Independent changes (different plan/report fields, different records,
  // different fields of the same record, additions on both sides) merge
  // cleanly; only a field changed differently on both sides — or an edit
  // colliding with a delete — is a conflict.
  var DATA_COLLECTIONS = ['log', 'bucks', 'routes', 'censusCampaigns', 'propertyImages', 'assets', 'pois', 'reminders', 'customEvents', 'targets'];
  var DATA_SPECIAL = { log: 1, bucks: 1, routes: 1, censusCampaigns: 1, propertyImages: 1, assets: 1, pois: 1, reminders: 1, customEvents: 1, targets: 1, reports: 1, reportsMeta: 1, lastModifiedAt: 1, planUpdatedAt: 1 };

  //
  // `prefer` ('local', the default, or 'remote') says which side wins those
  // conflicts. The conflicts are listed either way, so a caller can first
  // merge to see whether there are any, ask the user, then merge again with
  // their choice — keeping every non-conflicting change from both sides.
  function mergeArchives(base, localA, remoteA, prefer) {
    var preferRemote = prefer === 'remote';
    var j = JSON.stringify;
    var B = base.data || {};
    var L = (localA && localA.data) || {};
    var R = (remoteA && remoteA.data) || {};
    var merged = {};
    var conflicts = [];

    function isPlainObject(v) {
      return v !== null && typeof v === 'object' && !Array.isArray(v);
    }

    // Recursive: plain objects merge per-key at any depth, so e.g. editing
    // plan.owner.name on one device and plan.owner.accountNumber on the
    // other combines cleanly. Only a leaf changed differently on both sides
    // (or an object/non-object clash) is a conflict. Arrays and scalars are
    // atomic.
    function mergeValue(prefix, path, b, l, r) {
      if (j(l) === j(r)) return l;
      if (j(l) === j(b)) return r;   // only the Drive copy changed
      if (j(r) === j(b)) return l;   // only this device changed
      if (isPlainObject(l) && isPlainObject(r)) {
        return mergeObject(prefix, path, isPlainObject(b) ? b : {}, l, r);
      }
      conflicts.push(prefix + (path ? ' \u2014 \u201c' + path + '\u201d' : ''));
      return preferRemote ? r : l;
    }

    function mergeObject(prefix, path, b, l, r) {
      var out = {};
      var keys = {};
      [b, l, r].forEach(function(o) { Object.keys(o || {}).forEach(function(k) { keys[k] = 1; }); });
      Object.keys(keys).forEach(function(k) {
        var v = mergeValue(prefix, path ? path + '.' + k : k,
          b ? b[k] : undefined, l ? l[k] : undefined, r ? r[k] : undefined);
        if (v !== undefined) out[k] = v;
      });
      return out;
    }

    function recLabel(rec, kind) {
      var name = kind === 'plan target' ? targetName(rec)
        : (rec && (rec.name || rec.text || rec.type)) || 'record';
      return kind + ' \u201c' + name + '\u201d';
    }

    function byId(list) {
      var m = {};
      (list || []).forEach(function(x) { if (x && x.id != null) m[x.id] = x; });
      return m;
    }

    DATA_COLLECTIONS.forEach(function(name) {
      var kind = { log: 'log entry', bucks: 'buck', routes: 'route', censusCampaigns: 'census campaign', propertyImages: 'property image', assets: 'asset', pois: 'point of interest', reminders: 'reminder', customEvents: 'calendar event', targets: 'plan target' }[name];
      var bm = byId(B[name]), lm = byId(L[name]), rm = byId(R[name]);
      var seen = {};
      var out = [];
      function visit(id) {
        if (seen[id]) return;
        seen[id] = 1;
        var b = bm[id], l = lm[id], r = rm[id];
        if (l && r) {
          if (j(l) === j(r)) out.push(l);
          else if (!b) { conflicts.push(recLabel(l, kind) + ' added differently on both devices'); out.push(preferRemote ? r : l); }
          else out.push(mergeObject(recLabel(l, kind), '', b, l, r));
        } else if (l) {
          if (!b) out.push(l); // added locally
          else if (j(l) !== j(b)) {
            // Preferring this device keeps the edit; preferring Drive keeps the delete.
            conflicts.push(recLabel(l, kind) + ' edited here but deleted in the Drive copy');
            if (!preferRemote) out.push(l);
          }
          // unchanged + gone remotely = deleted there; drop
        } else if (r) {
          if (!b) out.push(r); // added remotely
          else if (j(r) !== j(b)) {
            // Preferring Drive keeps the edit; with no choice made yet the
            // record is kept too, so an unresolved merge never loses it.
            conflicts.push(recLabel(r, kind) + ' edited in the Drive copy but deleted here');
            if (preferRemote || !prefer) out.push(r);
          }
        }
      }
      (L[name] || []).forEach(function(x) { if (x && x.id != null) visit(x.id); });
      (R[name] || []).forEach(function(x) { if (x && x.id != null) visit(x.id); });
      (B[name] || []).forEach(function(x) { if (x && x.id != null) visit(x.id); });
      merged[name] = out;
    });

    // Annual reports, keyed by year, merged per-field within a year
    var br = B.reports || {}, lr = L.reports || {}, rr = R.reports || {};
    var years = {};
    [br, lr, rr].forEach(function(o) { Object.keys(o).forEach(function(y) { years[y] = 1; }); });
    merged.reports = {};
    merged.reportsMeta = {};
    Object.keys(years).forEach(function(y) {
      var b = br[y], l = lr[y], r = rr[y];
      var label = 'the ' + y + ' annual report';
      var keep;
      if (l && r) keep = (j(l) === j(r)) ? l : (!b ? (conflicts.push(label + ' created differently on both devices'), preferRemote ? r : l) : mergeObject(label, '', b, l, r));
      else if (l) {
        if (!b) keep = l;
        else if (j(l) !== j(b)) { conflicts.push(label + ' edited here but deleted in the Drive copy'); if (!preferRemote) keep = l; }
      } else if (r) {
        if (!b) keep = r;
        else if (j(r) !== j(b)) { conflicts.push(label + ' edited in the Drive copy but deleted here'); if (preferRemote || !prefer) keep = r; }
      }
      if (keep !== undefined) {
        merged.reports[y] = keep;
        var lm2 = (L.reportsMeta || {})[y], rm2 = (R.reportsMeta || {})[y];
        merged.reportsMeta[y] = ((lm2 && lm2.updatedAt) || '') >= ((rm2 && rm2.updatedAt) || '') ? (lm2 || rm2 || {}) : rm2;
      }
    });

    // Plan + other root-level fields, three-way per field
    var rootKeys = {};
    [B, L, R].forEach(function(o) { Object.keys(o).forEach(function(k) { if (!DATA_SPECIAL[k]) rootKeys[k] = 1; }); });
    Object.keys(rootKeys).forEach(function(k) {
      var v = mergeValue('field', k, B[k], L[k], R[k]);
      if (v !== undefined) merged[k] = v;
    });
    merged.planUpdatedAt = ((L.planUpdatedAt || '') >= (R.planUpdatedAt || '')) ? L.planUpdatedAt : R.planUpdatedAt;

    // Files: union of both sides; a file present in the base but missing
    // from one side was deleted there (file contents are never edited
    // in place, so there are no per-file conflicts)
    // ...except that a record kept from an edit-vs-delete conflict still
    // needs its images, which the deleting side removed: anything the merged
    // data refers to is kept from whichever side still has it.
    var referenced = { photos: {}, 'property-images': {} };
    (merged.log || []).forEach(function(e) {
      ((e && e.photos) || []).forEach(function(f) {
        referenced.photos[f] = 1;
        referenced.photos['thumb-' + f] = 1;
      });
    });
    (merged.propertyImages || []).forEach(function(im) {
      if (im && im.filename) {
        referenced['property-images'][im.filename] = 1;
        referenced['property-images']['thumb-' + im.filename] = 1;
      }
    });
    function mergeFiles(group) {
      var baseNames = {};
      ((base.fileKeys || {})[group] || []).forEach(function(n) { baseNames[n] = 1; });
      var lf = ((localA || {}).files || {})[group] || {};
      var rf = ((remoteA || {}).files || {})[group] || {};
      var out = {};
      Object.keys(lf).forEach(function(n) {
        if (rf[n] !== undefined || !baseNames[n] || referenced[group][n]) out[n] = lf[n];
      });
      Object.keys(rf).forEach(function(n) {
        if (out[n] === undefined && lf[n] === undefined && (!baseNames[n] || referenced[group][n])) out[n] = rf[n];
      });
      return out;
    }

    return {
      conflicts: conflicts,
      archive: {
        format: localA.format,
        version: localA.version,
        exportedAt: new Date().toISOString(),
        data: merged,
        files: { photos: mergeFiles('photos'), 'property-images': mergeFiles('property-images') }
      }
    };
  }

  // ── Conflict dialog ──
  // Self-contained (dialog.js isn't loaded on every page). Resolves to
  // 'drive', 'local', or null (decide later). With a `conflicts` list the
  // choice says whose version of those clashes wins (the rest is merged);
  // without one it is the whole Drive copy against the whole device.
  var conflictStyleAdded = false;
  function showConflictDialog(remote, localStamp, diff, conflicts) {
    if (!conflictStyleAdded) {
      conflictStyleAdded = true;
      var style = document.createElement('style');
      style.textContent =
        '.gsync-conflict-overlay{position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:1001;' +
          'display:flex;align-items:center;justify-content:center}' +
        '.gsync-conflict{background:white;border-radius:10px;padding:22px 26px;width:540px;' +
          'max-width:calc(100vw - 40px);max-height:88vh;overflow-y:auto;' +
          'box-shadow:0 8px 32px rgba(0,0,0,0.25);font-family:Arial,sans-serif;' +
          'animation:gsyncConflictIn 0.18s ease}' +
        '@keyframes gsyncConflictIn{from{opacity:0;transform:scale(0.96)}to{opacity:1;transform:none}}' +
        '.gsync-conflict h3{color:#8b5a1a;font-size:1.05rem;margin:0 0 10px}' +
        '.gsync-conflict p{font-size:0.88rem;color:#444;line-height:1.55;margin:0 0 10px}' +
        '.gsync-conflict-times{font-size:0.84rem;color:#555;background:#f7f5ef;border:1px solid #e5dfc9;' +
          'border-radius:6px;padding:9px 12px;margin:0 0 12px;line-height:1.7}' +
        '.gsync-conflict-diff{font-size:0.84rem;color:#444;background:#fbfbf6;border:1px solid #e5dfc9;' +
          'border-radius:6px;padding:9px 12px;margin:0 0 12px;line-height:1.6}' +
        '.gsync-conflict-diff .gc-diff-title{font-size:0.74rem;font-weight:700;color:#8b5a1a;' +
          'text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4px}' +
        '.gsync-conflict-diff div+div{margin-top:3px}' +
        '.gsync-conflict-tip{font-size:0.82rem;color:#555;background:#f0f7f0;border-left:3px solid #5a9a5a;' +
          'padding:7px 10px;border-radius:0 4px 4px 0;margin:0 0 14px;line-height:1.5}' +
        '.gsync-conflict-actions{display:flex;flex-direction:column;gap:8px}' +
        '.gsync-conflict-actions button{border:none;border-radius:6px;padding:11px 16px;font-size:0.9rem;' +
          'font-weight:600;cursor:pointer;text-align:left;font-family:Arial,sans-serif}' +
        '.gsync-conflict-actions .gc-drive{background:#1a4a1a;color:white}' +
        '.gsync-conflict-actions .gc-drive:hover{background:#256325}' +
        '.gsync-conflict-actions .gc-local{background:#e8f0e8;color:#1a4a1a}' +
        '.gsync-conflict-actions .gc-local:hover{background:#d0e4d0}' +
        '.gsync-conflict-actions .gc-later{background:#f0f0f0;color:#555}' +
        '.gsync-conflict-actions .gc-later:hover{background:#e2e2e2}' +
        '.gsync-conflict-actions small{display:block;font-weight:400;font-size:0.76rem;opacity:0.85;margin-top:2px}' +
        '@media print{.gsync-conflict-overlay{display:none !important}}';
      document.head.appendChild(style);
    }
    return new Promise(function(resolve) {
      function fmt(iso) {
        var d = iso ? new Date(iso) : null;
        return (d && !isNaN(d)) ? d.toLocaleString() : 'unknown';
      }
      function diffGroup(title, items) {
        if (!items || !items.length) return '';
        return '<div><strong>' + title + ':</strong> ' + items.map(esc).join('; ') + '</div>';
      }
      var diffHtml;
      if (!diff) {
        diffHtml = '<div>The contents of the two copies could not be compared.</div>';
      } else {
        diffHtml = diffGroup('Only on this device', diff.device) +
          diffGroup('Only in the Drive copy', diff.drive) +
          diffGroup('Edited differently in each copy', diff.both);
        if (!diffHtml) diffHtml = '<div>The copies differ only in minor details (timestamps or settings).</div>';
      }
      if (conflicts && conflicts.length) {
        var shown = conflicts.slice(0, 8);
        if (conflicts.length > 8) shown.push('\u2026 and ' + (conflicts.length - 8) + ' more');
        diffHtml += diffGroup('Conflicting edits (same thing changed on both)', shown);
        diffHtml = '<div style="margin-bottom:6px">Everything that could be merged automatically was \u2014 only these clashes need a decision:</div>' + diffHtml;
      }
      // A list of specific clashes means a three-way merge is possible and
      // the choice only decides those; otherwise it is copy against copy.
      var canMerge = !!(conflicts && conflicts.length);
      var overlay = document.createElement('div');
      overlay.className = 'gsync-conflict-overlay';
      overlay.innerHTML =
        '<div class="gsync-conflict" role="dialog" aria-modal="true" aria-label="Sync conflict">' +
          '<h3>&#9888;&#65039; Sync conflict</h3>' +
          '<p>This device and your Google Drive backup <strong>both have changes</strong> since they ' +
          'last synced. This usually happens after editing on two devices (or two browsers) without ' +
          'syncing in between.</p>' +
          '<div class="gsync-conflict-times">' +
            'Drive copy last updated: <strong>' + esc(fmt(remote && remote.modifiedTime)) + '</strong><br>' +
            'This device last edited: <strong>' + esc(fmt(localStamp)) + '</strong>' +
          '</div>' +
          '<div class="gsync-conflict-diff"><div class="gc-diff-title">What\u2019s different</div>' + diffHtml + '</div>' +
          (canMerge
            ? '<p>Choose which version wins <strong>for the conflicting edits only</strong> &mdash; ' +
              'everything else from both copies is kept:</p>'
            : '<p>Choose which version to keep &mdash; the other will be overwritten:</p>') +
          '<div class="gsync-conflict-actions">' +
            (canMerge
              ? '<button class="gc-drive">Use the Drive version of those' +
                  '<small>Where the two clash, the Google Drive copy wins. All other changes from both are kept.</small></button>' +
                '<button class="gc-local">Use this device\u2019s version of those' +
                  '<small>Where the two clash, this device wins. All other changes from both are kept.</small></button>'
              : '<button class="gc-drive">Use the Drive copy' +
                  '<small>Replaces everything on this device with the Google Drive backup.</small></button>' +
                '<button class="gc-local">Keep this device' +
                  '<small>Overwrites the Google Drive backup with this device\u2019s data.</small></button>') +
            '<button class="gc-later">Decide later' +
              '<small>Do nothing for now. Syncing stays paused until you choose.</small></button>' +
          '</div>' +
          '<div class="gsync-conflict-tip" style="margin-top:14px;margin-bottom:0">' +
            '<strong>Not sure?</strong> Choose &ldquo;Decide later&rdquo;, save a backup of this device first ' +
            '(Settings &rarr; Data Management &rarr; Export All Data), then sync again &mdash; with a backup ' +
            'file saved, either choice is safe.' +
          '</div>' +
        '</div>';
      function close(result) {
        document.removeEventListener('keydown', onKey);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        resolve(result);
      }
      function onKey(ev) {
        if (ev.key === 'Escape') { ev.preventDefault(); close(null); }
      }
      overlay.addEventListener('click', function(ev) { if (ev.target === overlay) close(null); });
      overlay.querySelector('.gc-drive').addEventListener('click', function() { close('drive'); });
      overlay.querySelector('.gc-local').addEventListener('click', function() { close('local'); });
      overlay.querySelector('.gc-later').addEventListener('click', function() { close(null); });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(overlay);
      overlay.querySelector('.gc-later').focus();
    });
  }

  // ── Sync logic ──

  // The local API never rejects: a failed export comes back as a non-OK
  // response with {error} for a body. That must never be mistaken for the
  // archive — it would be uploaded over the real backup.
  function localArchive() {
    return fetch('/api/export').then(function(r) {
      return r.json().then(function(a) {
        if (!r.ok || !a || a.format !== 'wildlife-mgmt-export' || !a.data || typeof a.data !== 'object') {
          throw new Error((a && a.error) || 'Could not read this device\u2019s data.');
        }
        return a;
      });
    });
  }

  // True only for a device that holds nothing the user created — a fresh
  // install, or one that was just cleared.
  var USER_COLLECTIONS = ['log', 'propertyImages', 'bucks', 'routes', 'censusCampaigns', 'assets', 'pois', 'reminders', 'customEvents', 'targets'];
  function archiveIsEmpty(a) {
    var d = (a && a.data) || {};
    if (d.planUpdatedAt || d.calendar || d.rainfallHistory) return false;
    if (Object.keys(d.reports || {}).length) return false;
    return !USER_COLLECTIONS.some(function(k) { return (d[k] || []).length; });
  }

  function importArchive(archive) {
    // background=1: a sync download is not the user's own save, so it must not
    // trigger the browser's keep-my-data prompt (see store.js)
    return fetch('/api/import?background=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archive: archive, mode: 'replace' })
    }).then(function(r) { return r.json(); }).then(function(j) {
      if (j.error) throw new Error(j.error);
    });
  }

  function currentLocalStamp() {
    return fetch('/api/data').then(function(r) {
      if (!r.ok) throw new Error('Could not read this device\u2019s data.');
      return r.json();
    }).then(function(d) { return d.lastModifiedAt || ''; });
  }

  var syncing = false;

  // Set the moment a real upload/download/merge begins, so the pill (with its
  // direction arrow) only appears when data is actually transferred \u2014 the
  // lightweight up-to-date check that runs on every page load stays silent.
  var transferStarted = false, transferArrow = '', transferDone = '';
  function beginTransfer(arrow, ing, done) {
    transferStarted = true;
    transferArrow = arrow;
    transferDone = done;
    indicator('syncing', arrow + ' ' + ing);
  }

  // Public entry. No pill is shown up front: the change check runs silently,
  // and only a branch that transfers data raises the pill. Silent-mode
  // failures (e.g. Google can't mint a token without user interaction) hide
  // the indicator instead of flashing an error on every page load.
  function syncNow(interactive) {
    if (syncing) return Promise.resolve('Sync already in progress.');
    syncing = true;
    transferStarted = false;
    return getToken(interactive).then(function() {
      return performSync(interactive);
    }).then(function(status) {
      syncing = false;
      if (/conflict/i.test(status)) indicator('error', 'Sync conflict');
      else if (transferStarted) indicator('ok', '\u2713 ' + transferArrow + ' ' + transferDone);
      else if (interactive) indicator('ok', '\u2713 Up to date'); // explicit click gets feedback
      else indicator(null);                                       // silent check, nothing moved
      return status;
    }, function(err) {
      syncing = false;
      if (err && err.needsInteraction) indicator('paused', '\u26a0 Sync paused \u2014 tap to sign in');
      else if (interactive) indicator('error', 'Sync failed');
      else indicator(null);
      throw err;
    });
  }

  // Resolves to a short status string. interactive=true may show Google
  // popups and conflict dialogs; false (auto-sync) never shows UI and defers
  // conflicts to the Settings page.
  function performSync(interactive) {
    var m = meta();
    var localStamp, archive, remote;

    // Archives are expensive — the local one base64s every photo into a
    // single JSON blob, the remote one is a full Drive download — so the
    // cheap change stamps decide first and an archive is only materialized
    // on the branches that actually need it. An up-to-date check builds and
    // downloads nothing; the Drive copy is only fetched pre-decision when a
    // real conflict needs the what's-different diff.
    function withLocalArchive(fn) {
      return localArchive().then(function(a) { archive = a; return fn(a); });
    }

    return getToken(interactive).then(function() {
      return currentLocalStamp();
    }).then(function(stamp) {
      localStamp = stamp;
      return findRemote();
    }).then(function(r) {
      remote = r;
      var localChanged = !m.lastSyncAt || localStamp !== m.localStamp;
      var remoteChanged = !!remote && (!m.fileId || remote.modifiedTime !== m.remoteModifiedTime);

      if (!remote) {
        return withLocalArchive(function(a) {
          if (archiveIsEmpty(a)) return finish('Nothing to sync yet — log something first.');
          return doUpload();
        });
      }
      if (remoteChanged && localChanged) {
        return withLocalArchive(function(a) {
          // An empty device has nothing to merge or lose: a first sync, or one
          // that was cleared. Plain download.
          if (archiveIsEmpty(a)) return doDownload();
          // `base` is passed only when a three-way merge was possible. Then
          // the choice settles just the clashing items — everything else from
          // both devices is merged either way. Without a base there is
          // nothing to merge against, so the choice is whole copy vs whole copy.
          function askUser(remoteArchive, conflicts, base) {
            var diff = null;
            if (remoteArchive) {
              try { diff = diffArchives(a, remoteArchive); } catch (e) { /* shown as not-comparable */ }
            }
            return showConflictDialog(remote, localStamp, diff, conflicts).then(function(choice) {
              if (choice !== 'drive' && choice !== 'local') {
                return 'Sync conflict — not resolved yet. Sync again when ready to choose.';
              }
              if (base && remoteArchive) {
                var resolved = null;
                try {
                  resolved = mergeArchives(base, a, remoteArchive, choice === 'drive' ? 'remote' : 'local');
                } catch (e) { resolved = null; }
                if (resolved) return doMerge(resolved.archive);
              }
              if (choice === 'drive') return remoteArchive ? doImport(remoteArchive) : doDownload();
              return doUpload();
            });
          }
          return downloadRemote(remote.id).then(function(remoteArchive) {
            // Three-way merge against the last-synced snapshot: independent
            // changes from both devices combine without bothering the user.
            return loadBase(m.remoteModifiedTime).then(function(base) {
              var mergeResult = null;
              if (base) {
                try { mergeResult = mergeArchives(base, a, remoteArchive); } catch (e) { mergeResult = null; }
              }
              if (mergeResult && !mergeResult.conflicts.length) return doMerge(mergeResult.archive);
              return askUser(remoteArchive, mergeResult ? mergeResult.conflicts : null, mergeResult ? base : null);
            });
          }, function() {
            return askUser(null, null, null);
          });
        });
      }
      if (remoteChanged) return doDownload();
      if (localChanged) {
        return withLocalArchive(function(a) {
          // An emptied device (cleared, or its storage evicted by the browser)
          // must never replace a real backup — and, through it, every other
          // device — with nothing. Bring the backup back down instead.
          if (archiveIsEmpty(a)) return doDownload();
          return doUpload();
        });
      }
      return finish('Already up to date.');
    });

    function doUpload() {
      beginTransfer('↑', 'Uploading…', 'Uploaded');
      return uploadRemote(remote && remote.id, JSON.stringify(archive)).then(function(f) {
        return saveBase(archive, f.modifiedTime).then(function() {
          return finish('Uploaded to Google Drive.', f.id, f.modifiedTime, localStamp);
        });
      });
    }
    function doDownload() {
      beginTransfer('↓', 'Downloading…', 'Downloaded');
      return downloadRemote(remote.id).then(doImport);
    }
    function doImport(remoteArchive) {
      beginTransfer('↓', 'Downloading…', 'Downloaded');
      return importArchive(remoteArchive).then(currentLocalStamp).then(function(stamp) {
        return saveBase(remoteArchive, remote.modifiedTime).then(function() {
          // The page rendered from the pre-import data; refresh to show what
          // was just downloaded.
          setTimeout(function() { location.reload(); }, 700);
          return finish('Downloaded latest from Google Drive.', remote.id, remote.modifiedTime, stamp);
        });
      });
    }
    function doMerge(mergedArchive) {
      beginTransfer('↕', 'Merging…', 'Merged');
      // Converge both sides on the merged result: import it here, upload it
      // to Drive, and make it the new base snapshot.
      return importArchive(mergedArchive).then(function() {
        return uploadRemote(remote.id, JSON.stringify(mergedArchive));
      }).then(function(f) {
        return currentLocalStamp().then(function(stamp) {
          return saveBase(mergedArchive, f.modifiedTime).then(function() {
            setTimeout(function() { location.reload(); }, 700);
            return finish('Merged changes from both devices.', f.id, f.modifiedTime, stamp);
          });
        });
      });
    }
    function finish(status, fileId, remoteTime, stamp) {
      var nm = meta();
      if (fileId) {
        nm.fileId = fileId;
        nm.remoteModifiedTime = remoteTime;
        nm.localStamp = stamp;
      } else {
        nm.localStamp = localStamp;
      }
      nm.lastSyncAt = new Date().toISOString();
      nm.lastStatus = status;
      setMeta(nm);
      if (!nm.email) {
        return fetchEmail().then(function(em) {
          if (em) { nm.email = em; setMeta(nm); }
          return status;
        });
      }
      return status;
    }
  }

  // Forget this device's sync state without touching Google: no token is
  // revoked (revoking would sign the user's other devices out too) and the
  // Drive copy is left alone. Used by "Clear All Data", which must not leave
  // an emptied device still connected.
  function forgetDevice() {
    clearCachedToken();
    clearDeviceId();
    clearRefreshToken();
    localStorage.removeItem('gsync-meta');
    localStorage.removeItem('gsync-auto');
    return clearBase();
  }

  function disconnect() {
    var dev = deviceId();
    if (dev) {
      // The backend holds the refresh token: it revokes the grant at Google
      // and deletes its stored copy.
      fetch('/oauth/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: dev })
      }).catch(function() { /* best effort */ });
    }
    var rt = refreshToken();
    if (rt) {
      // Legacy browser-held token: revoking it kills the whole grant, so a
      // future reconnect gets a fresh consent (and a fresh refresh token).
      fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(rt), { method: 'POST' })
        .catch(function() { /* best effort */ });
    }
    var done = function() {
      clearCachedToken();
      clearDeviceId();
      clearRefreshToken();
      localStorage.removeItem('gsync-meta');
      localStorage.removeItem('gsync-auto');
      clearBase();
    };
    if (accessToken && window.google && google.accounts) {
      return new Promise(function(resolve) {
        google.accounts.oauth2.revoke(accessToken, function() { done(); resolve(); });
      });
    }
    done();
    return Promise.resolve();
  }

  // ── Backup reminder ──
  // A gentle, dismissible nudge to back up (export a file, or set up Drive
  // sync) when this device has unsaved local changes that haven't been
  // exported in over a month. Never shown to people already using Google
  // Drive sync — their data is already backed up off-device. A successful
  // export (here or from Settings) resets the clock via recordExport(); the
  // user can snooze it for 4h / 1d / 1w, or dismiss it for a month.
  var EXPORT_KEY = 'wm-last-export';          // ISO of the last file backup
  var REMIND_UNTIL_KEY = 'wm-export-remind-until'; // suppress reminder until this ISO
  var REMIND_BASE_KEY = 'wm-export-baseline'; // when we first saw unsaved data (never-exported users)
  var MONTH_MS = 30 * 24 * 60 * 60 * 1000;

  function lastExportAt() { return localStorage.getItem(EXPORT_KEY) || ''; }

  // "Using Drive sync" = a client id is configured AND there's an actual sync
  // relationship (a prior sync, or stored credentials). Such users are backed
  // up off-device, so they never get the reminder.
  function usingSync() {
    return !!clientId() && (!!meta().lastSyncAt || !!deviceId() || !!refreshToken());
  }

  var reminderEl = null;
  function removeReminder() {
    if (reminderEl && reminderEl.parentNode) reminderEl.parentNode.removeChild(reminderEl);
    reminderEl = null;
  }
  function snoozeReminder(ms) {
    try { localStorage.setItem(REMIND_UNTIL_KEY, new Date(Date.now() + ms).toISOString()); } catch (e) {}
    removeReminder();
  }
  // Called whenever a file backup completes (this banner, or Settings → Export).
  // Resets the clock: no reminder until there are fresh changes AND a month
  // passes again.
  function recordExport() {
    try {
      localStorage.setItem(EXPORT_KEY, new Date().toISOString());
      localStorage.removeItem(REMIND_UNTIL_KEY);
    } catch (e) {}
    removeReminder();
  }

  function backupFromBanner(btn) {
    btn.disabled = true;
    var orig = btn.textContent;
    btn.textContent = 'Backing up…';
    fetch('/api/export').then(function(r) { return r.json(); }).then(function(archive) {
      var blob = new Blob([JSON.stringify(archive)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'wildlife-mgmt-backup-v' + archive.version + '-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function() { URL.revokeObjectURL(a.href); }, 5000);
      recordExport();
      indicator('ok', '✓ Backup saved');
    }).catch(function() {
      btn.disabled = false;
      btn.textContent = orig;
      indicator('error', 'Backup failed — try Settings → Export');
    });
  }

  function showReminder() {
    if (reminderEl && reminderEl.isConnected) return;
    if (!document.body) return;
    if (!document.getElementById('wm-remind-style')) {
      var style = document.createElement('style');
      style.id = 'wm-remind-style'; // id'd so the SPA router keeps it across navigations
      style.textContent =
        '.wm-remind{position:fixed;right:14px;bottom:14px;z-index:97;width:330px;max-width:calc(100vw - 28px);' +
          'background:#fff;border:1px solid #e0d8c0;border-left:4px solid #8b5a1a;border-radius:10px;' +
          'padding:14px 16px 14px;box-shadow:0 6px 20px rgba(0,0,0,0.18);font-family:Arial,sans-serif;' +
          'animation:wmRemindIn 0.2s ease}' +
        '@keyframes wmRemindIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}' +
        '.wm-remind-x{position:absolute;top:8px;right:10px;border:none;background:none;color:#999;' +
          'font-size:1.3rem;line-height:1;cursor:pointer;padding:2px 4px}' +
        '.wm-remind-x:hover{color:#555}' +
        '.wm-remind-row{display:flex;gap:10px;align-items:flex-start}' +
        '.wm-remind-icon{font-size:1.4rem;flex-shrink:0;line-height:1.2}' +
        '.wm-remind-text strong{display:block;color:#7a4e16;font-size:0.95rem;margin-bottom:3px}' +
        '.wm-remind-text span{display:block;font-size:0.82rem;color:#555;line-height:1.5}' +
        '.wm-remind-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:12px 0 2px}' +
        '.wm-remind-btn{border:none;border-radius:6px;padding:8px 14px;font-size:0.85rem;font-weight:600;' +
          'cursor:pointer;background:#1a4a1a;color:#fff;font-family:Arial,sans-serif}' +
        '.wm-remind-btn:hover{background:#256325}' +
        '.wm-remind-btn:disabled{opacity:0.6;cursor:default}' +
        '.wm-remind-link{font-size:0.82rem;color:#1a6a1a;text-decoration:underline;cursor:pointer}' +
        '.wm-remind-snooze{font-size:0.76rem;color:#888;margin-top:8px}' +
        '.wm-remind-snooze button{border:none;background:none;color:#1a6a1a;font-size:0.76rem;' +
          'cursor:pointer;padding:2px 4px;text-decoration:underline;font-family:Arial,sans-serif}' +
        '.wm-remind-snooze button:hover{color:#0f4a0f}' +
        '@media print{.wm-remind{display:none !important}}';
      document.head.appendChild(style);
    }
    var el = document.createElement('div');
    el.className = 'wm-remind';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Backup reminder');
    el.innerHTML =
      '<button class="wm-remind-x" aria-label="Dismiss — remind me next month" title="Not now — remind me next month">×</button>' +
      '<div class="wm-remind-row">' +
        '<span class="wm-remind-icon" aria-hidden="true">🗄️</span>' +
        '<div class="wm-remind-text">' +
          '<strong>Time to back up your data</strong>' +
          '<span>This device has changes that haven’t been backed up in over a month. ' +
          'A quick export keeps them safe if the browser data is ever cleared.</span>' +
        '</div>' +
      '</div>' +
      '<div class="wm-remind-actions">' +
        '<button class="wm-remind-btn wm-remind-export">Export backup</button>' +
        '<a class="wm-remind-link" href="/settings#data">Set up Drive sync</a>' +
      '</div>' +
      '<div class="wm-remind-snooze">Remind me later: ' +
        '<button data-ms="' + (4 * 60 * 60 * 1000) + '">4 hours</button> · ' +
        '<button data-ms="' + (24 * 60 * 60 * 1000) + '">1 day</button> · ' +
        '<button data-ms="' + (7 * 24 * 60 * 60 * 1000) + '">1 week</button>' +
      '</div>';
    el.querySelector('.wm-remind-x').addEventListener('click', function() { snoozeReminder(MONTH_MS); });
    el.querySelector('.wm-remind-export').addEventListener('click', function() { backupFromBanner(this); });
    el.querySelectorAll('.wm-remind-snooze button').forEach(function(b) {
      b.addEventListener('click', function() { snoozeReminder(parseInt(b.getAttribute('data-ms'), 10)); });
    });
    document.body.appendChild(el);
    reminderEl = el;
  }

  // Decide whether to nudge. Cheap and silent: reads localStorage and the
  // local /api/data stamp (served from IndexedDB). Safe to call on every page
  // load and SPA navigation.
  function exportReminderCheck() {
    if (usingSync()) { removeReminder(); return; }
    // Already decided to show this session — just keep it attached (the SPA
    // router wipes the body on navigation).
    if (reminderEl) {
      if (!reminderEl.isConnected && document.body) document.body.appendChild(reminderEl);
      return;
    }
    var until = localStorage.getItem(REMIND_UNTIL_KEY);
    if (until && Date.now() < new Date(until).getTime()) return; // snoozed/dismissed
    fetch('/api/data').then(function(r) { return r.json(); }).then(function(d) {
      var lastMod = d && d.lastModifiedAt;
      if (!lastMod) return;            // nothing saved on this device yet
      if (usingSync()) return;         // re-check: client id may have loaded late
      var exp = lastExportAt();
      if (exp && lastMod <= exp) return; // already backed up since the last change
      // Month timer runs from the last export, or from the first time we saw
      // unsaved data (so brand-new users aren't nagged on day one).
      var ref = exp || localStorage.getItem(REMIND_BASE_KEY);
      if (!ref) {
        try { localStorage.setItem(REMIND_BASE_KEY, new Date().toISOString()); } catch (e) {}
        return; // start the clock; come back in a month
      }
      if (Date.now() - new Date(ref).getTime() < MONTH_MS) return; // not due yet
      showReminder();
    }).catch(function() { /* offline / store not ready — try again next load */ });
  }

  window.gsync = {
    isConfigured: function() { return !!clientId(); },
    clientId: clientId,
    setClientId: function(id) {
      id = String(id || '').trim();
      if (id) localStorage.setItem('gsync-client-id', id);
      else localStorage.removeItem('gsync-client-id');
      tokenClient = null;
      clearCachedToken();
    },
    meta: meta,
    syncNow: syncNow,
    disconnect: disconnect,
    forgetDevice: forgetDevice,
    // Diagnostics: returns the sync event log as a pretty JSON string (also
    // logged to the console live with a [gsync] prefix). When sync next pauses,
    // run  copy(gsync.debugLog())  in the console and paste the result.
    debugLog: function() { return JSON.stringify(SYNC_LOG, null, 2); },
    _indicator: indicator,
    _conflictDialog: showConflictDialog,
    _diffArchives: diffArchives,
    _mergeArchives: mergeArchives,
    // Defaults to on: when sync is first set up, auto-sync is enabled until
    // the user unchecks it ('0'). Disconnect clears the stored choice, so a
    // later re-setup starts at the default again.
    autoEnabled: function() { return localStorage.getItem('gsync-auto') !== '0'; },
    setAuto: function(on) {
      localStorage.setItem('gsync-auto', on ? '1' : '0');
    },
    // Lightweight, silent change check — used on each hard load and (via the
    // SPA router) on each soft navigation. No-op until sync is set up, or while
    // offline (the 'online' handler below resumes it).
    syncCheck: function() {
      if (autoSyncReady() && navigator.onLine) syncNow(false).catch(function() { /* silent by design */ });
    },
    // Backup-reminder hooks. recordExport() resets the nudge clock after a
    // file backup; exportReminderCheck() re-evaluates (called on load and on
    // each SPA navigation); lastExport() backs the "Last backup" status line.
    recordExport: recordExport,
    exportReminderCheck: exportReminderCheck,
    lastExport: lastExportAt
  };

  function autoSyncReady() {
    return window.gsync.autoEnabled() && clientId() && meta().lastSyncAt;
  }

  // Debounced auto-sync: every data write (saveData in store.js) emits
  // 'wm-data-changed'; sync fires 5 seconds after the last change settles.
  // Writes performed by the sync itself (download + import) are ignored.
  var DEBOUNCE_MS = 5000;
  var debounceTimer = null;
  window.addEventListener('wm-data-changed', function() {
    // While offline the edit is safe in IndexedDB; it pushes when the
    // 'online' handler fires the check below.
    if (syncing || !autoSyncReady() || !navigator.onLine) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function() {
      syncNow(false).catch(function() { /* silent by design */ });
    }, DEBOUNCE_MS);
  });

  // Coming back online: flush any edits made offline and pull remote changes.
  window.addEventListener('online', function() {
    if (autoSyncReady()) {
      indicator('ok', '✓ Back online');
      window.gsync.syncCheck();
    }
  });
  // Going offline: a quick, reassuring note that edits are still being saved.
  window.addEventListener('offline', function() {
    if (autoSyncReady()) indicator('offline', '⊘ Offline — changes saved on this device');
  });

  // Lightweight check on every page load: compares the local change stamp and
  // the Drive file's modifiedTime (one small metadata request) and only
  // transfers — and only then shows the pill — when they differ. An
  // up-to-date load stays completely silent. (Local edits are still pushed
  // promptly by the debounced change sync above.)
  if (autoSyncReady()) {
    setTimeout(function() { window.gsync.syncCheck(); }, 1500);
  }

  // Backup reminder for people not using Drive sync — checked a moment after
  // load so it doesn't compete with first paint or the sync check above.
  setTimeout(exportReminderCheck, 2500);
})();
