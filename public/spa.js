// Lightweight client-side router — turns the multi-page app into a SPA by
// soft-navigating between the existing pages instead of doing a full reload.
//
// Progressive enhancement: it only upgrades same-origin <a> link clicks (and
// the browser Back/Forward buttons). Anything it can't or shouldn't handle —
// or any failure mid-navigation — falls back to a normal full-page load, so
// the worst case is exactly today's behavior.
//
// How a soft navigation works:
//   1. fetch the target page's HTML
//   2. swap in its <body> content and its page-specific <head> bits (title +
//      <style>/<link>), leaving the shared library scripts (store.js,
//      google-sync.js, …) loaded once in the realm
//   3. re-execute the new page's own scripts so it initializes as usual
//
// The shared scripts must already be loaded for this to be seamless, so spa.js
// is included on every app page after them. Print and legal pages don't
// include it and are reached with a normal load.
(function() {
  'use strict';
  if (window.__spaRouter) return;
  window.__spaRouter = true;

  // Routes that are NOT part of the SPA (full standalone documents). Links to
  // these always do a normal load.
  var HARD = [/^\/plan-print\b/, /^\/report-print\b/, /^\/yearbook\b/, /^\/privacy\b/, /^\/terms\b/, /^\/leopold\b/];

  // Page-specific <style> blocks (the ones written into each page's HTML) get
  // swapped on navigation. Runtime styles injected by shared scripts — dark
  // mode (theme.js), the sync pill, the help popup — carry an id and must
  // persist, so only id-less styles are tagged for swapping.
  function tagStyles(root) {
    (root || document.head).querySelectorAll('style:not([id]):not([data-spa])').forEach(function(s) {
      s.setAttribute('data-spa', '');
    });
  }
  tagStyles(document.head);

  // ── Progress bar (thin green line at the very top) ──
  var bar;
  function progress(on) {
    if (!bar) {
      var st = document.createElement('style');
      st.id = 'spa-bar-style';
      st.textContent =
        '#spa-bar{position:fixed;top:0;left:0;height:3px;width:0;z-index:2000;' +
          'background:#3a7a3a;box-shadow:0 0 8px rgba(58,122,58,0.6);' +
          'transition:width 0.2s ease,opacity 0.3s ease;opacity:0}' +
        '@media print{#spa-bar{display:none}}';
      document.head.appendChild(st);
      bar = document.createElement('div');
      bar.id = 'spa-bar';
      document.body.appendChild(bar);
    }
    if (on) { bar.style.opacity = '1'; bar.style.width = '70%'; }
    else { bar.style.width = '100%'; setTimeout(function() { bar.style.opacity = '0'; bar.style.width = '0'; }, 200); }
  }

  function isHard(pathname) {
    return HARD.some(function(re) { return re.test(pathname); });
  }

  function sameOrigin(url) {
    return url.protocol === location.protocol && url.host === location.host;
  }

  function shouldIntercept(a, ev) {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return false;
    if (a.target && a.target !== '_self') return false;
    if (a.hasAttribute('download') || a.getAttribute('rel') === 'external' || a.hasAttribute('data-no-spa')) return false;
    var url;
    try { url = new URL(a.href, location.href); } catch (e) { return false; }
    if (!sameOrigin(url)) return false;
    if (isHard(url.pathname)) return false;
    // Pure in-page hash change on the current page: let the browser handle it.
    if (url.pathname === location.pathname && url.search === location.search && url.hash) return false;
    return true;
  }

  document.addEventListener('click', function(ev) {
    var a = ev.target.closest && ev.target.closest('a[href]');
    if (!a || !shouldIntercept(a, ev)) return;
    ev.preventDefault();
    var href = a.href;
    mayLeave().then(function(ok) { if (ok) navigate(href, true); });
  });

  // The address the page on screen belongs to. Back/Forward change
  // location before we hear about it, so this is what to put back when a
  // leave guard says "stay".
  var currentUrl = location.href;

  window.addEventListener('popstate', function() {
    var target = location.href;
    if (target === currentUrl) return; // our own pushState undo, below
    mayLeave().then(function(ok) {
      if (ok) { navigate(target, false); return; }
      history.pushState({}, '', currentUrl);
    });
  });

  // For elements that navigate via script (onclick="location.href=…") rather
  // than an <a>. Soft-navigates when the target is an in-app route; otherwise
  // does a normal navigation.
  window.spaGo = function(url) {
    var u;
    try { u = new URL(url, location.href); } catch (e) { location.assign(url); return; }
    if (!sameOrigin(u) || isHard(u.pathname)) { location.assign(url); return; }
    mayLeave().then(function(ok) { if (ok) navigate(u.href, true); });
  };

  // ── Page teardown ──
  // Page scripts re-run on every soft navigation, but whatever they attach to
  // window/document (listeners, timers, pending saves) outlives the body swap
  // and keeps firing against the next page. A page registers its cleanup with
  // spaOnLeave(fn); each hook runs once, right before that page is replaced.
  // (Real unloads don't come through here — pages that must flush on unload
  // also listen for pagehide themselves and remove that listener in the hook.)
  var leaveHooks = [];

  // A page holding unsaved work registers spaSetLeaveGuard(fn). Before a soft
  // navigation fn is asked whether it's OK to leave: it returns true/false or
  // a Promise of one (asking the user is the page's job). The guard belongs
  // to the page that set it and is dropped when that page is replaced.
  var leaveGuard = null;
  window.spaSetLeaveGuard = function(fn) {
    leaveGuard = (typeof fn === 'function') ? fn : null;
  };
  function mayLeave() {
    if (!leaveGuard) return Promise.resolve(true);
    try {
      return Promise.resolve(leaveGuard()).then(
        function(ok) { return ok !== false; },
        function() { return true; } // a broken guard must not trap the user
      );
    } catch (e) { return Promise.resolve(true); }
  }
  window.spaOnLeave = function(fn) {
    if (typeof fn === 'function') leaveHooks.push(fn);
  };
  // addEventListener for window/document-level listeners owned by one page:
  // removed again when that page is left.
  window.spaListen = function(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    leaveHooks.push(function() { target.removeEventListener(type, fn, opts); });
  };
  function runLeaveHooks() {
    var hooks = leaveHooks;
    leaveHooks = [];
    leaveGuard = null;
    hooks.forEach(function(fn) {
      try { fn(); } catch (e) { /* one page's cleanup must not block navigation */ }
    });
  }

  var navToken = 0;

  function navigate(url, push) {
    var token = ++navToken;
    progress(true);
    fetch(url, { headers: { 'X-Requested-With': 'spa' }, credentials: 'same-origin' })
      .then(function(r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .then(function(html) {
        if (token !== navToken) return; // a newer navigation superseded this one
        var doc = new DOMParser().parseFromString(html, 'text/html');
        if (push) history.pushState({}, '', url);
        currentUrl = location.href;
        return swap(doc).then(function() {
          afterNavigate(url);
          progress(false);
        });
      })
      .catch(function() {
        // Anything unexpected: fall back to a real navigation.
        location.assign(url);
      });
  }

  function mergeHead(doc) {
    document.title = doc.title || document.title;
    // Drop the previous page's swapped-in inline styles (id'd runtime styles
    // for dark mode, the sync pill, help, etc. are left alone).
    document.head.querySelectorAll('style[data-spa]').forEach(function(n) { n.remove(); });
    // Re-apply the new page's <style> blocks and stylesheets in their authored
    // order: each is appended to the end of <head> as we walk the source, and
    // existing stylesheets are *moved* there too, so the cascade is preserved —
    // e.g. mobile.css must stay after the page's own styles to keep overriding
    // them on small screens.
    doc.head.querySelectorAll('style:not([id]), link[rel="stylesheet"]').forEach(function(node) {
      if (node.tagName === 'LINK') {
        var href = node.getAttribute('href');
        if (!href) return;
        var existing = document.head.querySelector('link[rel="stylesheet"][href="' + CSS.escape(href) + '"]');
        document.head.appendChild(existing || node.cloneNode(true)); // move existing, or add new
      } else {
        var c = document.createElement('style');
        c.setAttribute('data-spa', '');
        c.textContent = node.textContent;
        document.head.appendChild(c);
      }
    });
  }

  // Execute the swapped-in scripts in document order. <script src> are loaded
  // and awaited so later inline scripts that depend on them run after; inline
  // scripts run synchronously. Shared library sources already present in the
  // realm are skipped so store.js/google-sync.js/etc. aren't re-initialized.
  function runScripts(container) {
    var scripts = Array.prototype.slice.call(container.querySelectorAll('script'));
    return scripts.reduce(function(chain, old) {
      return chain.then(function() {
        var src = old.getAttribute('src');
        if (src && document.head.querySelector('script[src="' + CSS.escape(src) + '"]')) {
          return; // shared lib already loaded once — don't re-run
        }
        return new Promise(function(resolve) {
          var s = document.createElement('script');
          for (var i = 0; i < old.attributes.length; i++) {
            s.setAttribute(old.attributes[i].name, old.attributes[i].value);
          }
          s.textContent = old.textContent;
          if (src) { s.onload = s.onerror = function() { resolve(); }; }
          document.body.appendChild(s);
          if (!src) resolve();
        });
      });
    }, Promise.resolve());
  }

  // Shared libraries sit in each page's <head> and load once per realm — but
  // pages don't all list the same ones (plan.html has no dialog.js, say). Load
  // whatever the incoming page's <head> asks for that this realm hasn't got
  // yet, before its body scripts run; otherwise arriving by soft navigation
  // leaves e.g. appConfirm undefined and the page's buttons silently dead.
  function loadHeadScripts(doc) {
    var wanted = Array.prototype.slice.call(doc.head.querySelectorAll('script[src]'));
    return wanted.reduce(function(chain, node) {
      return chain.then(function() {
        var src = node.getAttribute('src');
        if (document.head.querySelector('script[src="' + CSS.escape(src) + '"]')) return;
        return new Promise(function(resolve) {
          var s = document.createElement('script');
          s.src = src;
          s.onload = s.onerror = function() { resolve(); };
          document.head.appendChild(s);
        });
      });
    }, Promise.resolve());
  }

  function swap(doc) {
    // The outgoing page's DOM is still intact here, so its hooks can read
    // form values (e.g. to flush an autosave) before it is replaced.
    runLeaveHooks();
    mergeHead(doc);
    // Replace the body's content. Persistent singletons (the sync pill, the
    // help button, the progress bar) are re-created by their own code after
    // the swap, so clearing them here is fine.
    var newBody = doc.body;
    // Detach scripts from the markup we inject, then run them deliberately.
    var injected = document.createElement('div');
    injected.style.display = 'contents';
    while (newBody.firstChild) injected.appendChild(newBody.firstChild);
    document.body.innerHTML = '';
    document.body.appendChild(injected);
    // Move the progress bar back so it stays on top.
    if (bar) document.body.appendChild(bar);
    window.scrollTo(0, 0);
    return loadHeadScripts(doc).then(function() { return runScripts(injected); });
  }

  // The hard page load already ran a sync check; soft navigations happen far
  // more often, so throttle the per-navigation check to avoid a Drive request
  // on every single click.
  var lastSyncCheck = Date.now();
  var SYNC_CHECK_MIN_GAP = 60 * 1000;

  function afterNavigate(url) {
    var u = new URL(url, location.href);
    // Honor a deep-link hash now that the new page has rendered.
    if (u.hash) {
      var el = document.getElementById(u.hash.slice(1));
      if (el && el.scrollIntoView) el.scrollIntoView();
    }
    if (window.gsync && typeof gsync.syncCheck === 'function' &&
        Date.now() - lastSyncCheck > SYNC_CHECK_MIN_GAP) {
      lastSyncCheck = Date.now();
      gsync.syncCheck();
    }
    // Re-evaluate the backup reminder (and re-attach it if the body swap
    // detached it). Cheap and silent for people already using Drive sync.
    if (window.gsync && typeof gsync.exportReminderCheck === 'function') {
      gsync.exportReminderCheck();
    }
  }
})();
