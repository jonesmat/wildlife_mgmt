// Zooming and panning a property map. Attached as window.MapView.
//
//   var view = MapView.create(viewport, {
//     stage:      element inside viewport holding the <img> and everything
//                 drawn over it (default: viewport's first child),
//     img:        the <img> (default: the first one in the stage),
//     label:      what the map is, for screen readers ("Property map"),
//     controls:   element to put the buttons in (default: a corner of the map),
//     wheel:      'always' (default: any wheel zooms, for a map in a dialog) or
//                 'ctrl' (only with Ctrl/⌘, for a map in a page that scrolls),
//     picks:      true where a click places a pin (a crosshair cursor),
//     matchImage: true to give the viewport the image's proportions, within
//                 whatever min-height and max-height the page's CSS sets
//   });
//
//   view.setImage(src)        show another image, whole; the same one stays put
//   view.fit()                show the whole image
//   view.zoomBy(f, at) / view.zoomTo(z, at)   `at` is { clientX, clientY }, the
//                             spot to hold still (default: the middle)
//   view.reveal(x, y, opts)   bring a spot of the image into view; opts.zoom is
//                             the least zoom to show it at, opts.margin how far
//                             inside the edge counts as in view (px)
//   view.toImage(clientX, clientY)   -> { x, y, inside }
//   view.state()              -> { ready, zoom, maxZoom, x, y }, x and y being
//                             the spot in the middle of the viewport
//   view.onChange(fn)         fn(state) after every change; returns a function
//                             that stops it
//   view.refresh()            measure again (window resizes are noticed)
//   view.destroy()            done by itself when the page is left
//
// x and y are always fractions (0..1) of the image. Everything over the image
// is placed in percent of the stage. Zooming changes the stage's size instead
// of scaling it, so pins and lines stay the size they are on screen.
//
// Clicks are the browser's own: put onclick on the stage or on a pin as usual.
// The click that would follow a drag or a pinch never arrives.
(function() {
  'use strict';

  // ── The maths ──
  // A `box` is { vw, vh, w, h, max }: the viewport's size, the image's size at
  // zoom 1, and the highest zoom. A `view` is { z, x, y }: the zoom, and where
  // the image's top left corner is in the viewport, in px.

  var MIN_MAX_ZOOM = 4, MAX_MAX_ZOOM = 16;
  var IMAGE_PX = 2.5;       // screen px per image px at the highest zoom
  var SNAP = 0.01;          // this close to a limit counts as at it
  var WHEEL_LOG_MAX = 0.25; // most one wheel event zooms by, as a logarithm
  var MIN_SPREAD = 10;      // px; closer fingers than this make a pinch jumpy

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  // The image's size when all of it is visible, as large as possible.
  function fitSize(iw, ih, vw, vh) {
    var s = Math.min(vw / iw, vh / ih);
    return { w: iw * s, h: ih * s };
  }

  function maxZoom(iw, fitWidth) {
    return clamp(IMAGE_PX * iw / fitWidth, MIN_MAX_ZOOM, MAX_MAX_ZOOM);
  }

  function makeBox(iw, ih, vw, vh) {
    var f = fitSize(iw, ih, vw, vh);
    return { vw: vw, vh: vh, w: f.w, h: f.h, max: maxZoom(iw, f.w) };
  }

  // Centred when smaller than the viewport, else covering it.
  function clampOffset(offset, size, viewport) {
    return size <= viewport ? (viewport - size) / 2 : clamp(offset, viewport - size, 0);
  }

  function place(box, z, x, y) {
    return { z: z, x: clampOffset(x, box.w * z, box.vw), y: clampOffset(y, box.h * z, box.vh) };
  }

  function toFraction(box, view, px, py) {
    return { x: (px - view.x) / (box.w * view.z), y: (py - view.y) / (box.h * view.z) };
  }

  function toPoint(box, view, fx, fy) {
    return { x: view.x + fx * box.w * view.z, y: view.y + fy * box.h * view.z };
  }

  // The view at zoom z with the image spot (fx, fy) at the viewport's (px, py),
  // or as near to it as the edges allow.
  function placeAt(box, z, fx, fy, px, py) {
    return place(box, z, px - fx * box.w * z, py - fy * box.h * z);
  }

  function zoomAt(box, view, z, px, py) {
    var f = toFraction(box, view, px, py);
    return placeAt(box, clamp(z, 1, box.max), f.x, f.y, px, py);
  }

  // Snaps to a limit only on the way to it, so that small steps can leave it.
  function stepZoom(z, factor, max) {
    var next = clamp(z * factor, 1, max);
    if (factor < 1 && next < 1 + SNAP) return 1;
    if (factor > 1 && next > max - SNAP) return max;
    return next;
  }

  // A trackpad pinch arrives as a wheel with ctrlKey and much smaller steps.
  function wheelFactor(deltaY, deltaMode, ctrl) {
    var px = deltaY * (deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1);
    return Math.exp(clamp(-px * (ctrl ? 0.01 : 0.002), -WHEEL_LOG_MAX, WHEEL_LOG_MAX));
  }

  function pinchFactor(before, after) {
    return Math.max(after, MIN_SPREAD) / Math.max(before, MIN_SPREAD);
  }

  // Leaves the view alone when the spot is already in view, else centres it.
  function revealAt(box, view, fx, fy, opts) {
    var z = clamp(Math.max(view.z, (opts && opts.zoom) || 1), 1, box.max);
    var margin = Math.min(opts && opts.margin !== undefined ? opts.margin : 40, box.vw / 4, box.vh / 4);
    var p = toPoint(box, view, fx, fy);
    // No margin on a side where the image's own edge is already in view: it
    // can't be moved any farther that way.
    function inView(at, offset, size, viewport) {
      return at >= (offset > -0.5 ? -0.5 : margin) &&
        at <= (offset + size < viewport + 0.5 ? viewport + 0.5 : viewport - margin);
    }
    if (z === view.z && inView(p.x, view.x, box.w * z, box.vw) && inView(p.y, view.y, box.h * z, box.vh)) return view;
    return placeAt(box, z, fx, fy, box.vw / 2, box.vh / 2);
  }

  // ── The controller ──

  var STEP = 1.5;           // the buttons and the + and - keys
  var DOUBLE_CLICK = 2;
  var DRAG_PX = 5;          // a press that moves farther than this is a drag
  var DRAG_TOUCH_PX = 10;   // fingers are less steady
  var CLICK_AFTER_MS = 400; // a click this soon after a drag belongs to it
  var HINT_MS = 2500;

  function addStyles() {
    if (document.getElementById('map-view-style')) return;
    var style = document.createElement('style');
    style.id = 'map-view-style'; // id marks it persistent so the SPA router won't swap it out
    style.textContent =
      '.mv-viewport{position:relative;overflow:hidden;overflow:clip;touch-action:none;' +
        'overscroll-behavior:contain;user-select:none;-webkit-user-select:none;' +
        '-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}' +
      '.mv-viewport:focus{outline:none}' +
      '.mv-viewport:focus-visible{outline:3px solid #f0a020;outline-offset:1px}' +
      '.mv-stage{position:absolute;left:0;top:0;transform-origin:0 0}' +
      '.mv-stage>img{display:block;width:100%;height:100%;max-width:none;max-height:none;pointer-events:none}' +
      '.mv-pannable{cursor:grab}' +
      '.mv-picks .mv-stage{cursor:crosshair}' +
      '.mv-viewport.mv-dragging,.mv-viewport.mv-dragging *{cursor:grabbing!important}' +
      '.mv-controls{display:inline-flex;gap:6px;align-items:center}' +
      '.mv-viewport>.mv-controls{position:absolute;top:8px;right:8px;z-index:2;padding:4px;' +
        'border-radius:8px;background:rgba(255,255,255,0.85);cursor:default}' +
      '.mv-btn{min-width:38px;height:36px;padding:0 10px;border:none;border-radius:5px;background:#e8f0e8;' +
        'color:#1a4a1a;font:700 1.1rem/1 Arial,sans-serif;cursor:pointer;touch-action:manipulation}' +
      '.mv-btn.mv-fit{font-size:0.85rem}' +
      '.mv-btn:hover{background:#d0e4d0}' +
      '.mv-btn:disabled{opacity:0.5;cursor:not-allowed}' +
      '.mv-pct{min-width:42px;text-align:center;font-size:0.8rem;color:#666}' +
      '.mv-hint{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:3;display:none;' +
        'max-width:90%;padding:8px 14px;border-radius:18px;background:rgba(0,0,0,0.72);color:white;' +
        'font-size:0.85rem;text-align:center;pointer-events:none}' +
      '@media (max-width:720px),(pointer:coarse){.mv-btn{min-width:44px;height:44px}}';
    document.head.appendChild(style);
  }

  function create(viewport, opts) {
    opts = opts || {};
    if (viewport._mapView) viewport._mapView.destroy();
    addStyles();

    var stage = opts.stage || viewport.firstElementChild;
    var img = opts.img || stage.querySelector('img');
    var ctrlWheel = opts.wheel === 'ctrl';
    var box = null;                    // null until the image and the viewport have a size
    var view = { z: 1, x: 0, y: 0 };
    var src = null;                    // the image wanted
    var ready = false, failed = false; // and whether it has loaded, or can't be
    var wanted = null;                 // a reveal() asked for before there was a box
    var fingers = [];                  // pointers down on the map: { id, x, y, startX, startY }
    var moved = false;                 // this gesture is a drag or a pinch, not a click
    var eatClick = false, eatTimer = 0;
    var hinted = false, hintTimer = 0;
    var gestureScale = 1;
    var listeners = [], cleanup = [], destroyed = false;

    function on(target, type, fn, options) {
      target.addEventListener(type, fn, options);
      cleanup.push(function() { target.removeEventListener(type, fn, options); });
    }

    // ── Drawing ──

    function state() {
      var c = box ? toFraction(box, view, box.vw / 2, box.vh / 2) : { x: 0.5, y: 0.5 };
      return { ready: ready && !!box, zoom: view.z, maxZoom: box ? box.max : MIN_MAX_ZOOM, x: c.x, y: c.y };
    }

    function draw() {
      if (box) {
        stage.style.width = box.w * view.z + 'px';
        stage.style.height = box.h * view.z + 'px';
        stage.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px)';
      }
      stage.style.visibility = ready ? '' : 'hidden';
      viewport.classList.toggle('mv-pannable', view.z > 1);
      var active = document.activeElement;
      outBtn.disabled = fitBtn.disabled = !box || view.z <= 1;
      inBtn.disabled = !box || view.z >= box.max;
      pct.textContent = Math.round(view.z * 100) + '%';
      // A button that was just switched off drops the focus, and the keys with it
      if (active && active.disabled && (active === outBtn || active === inBtn || active === fitBtn)) {
        viewport.focus({ preventScroll: true });
      }
      var now = state();
      listeners.slice().forEach(function(fn) { fn(now); });
    }

    // Returns whether anything changed.
    function show(next) {
      if (next.z === view.z && next.x === view.x && next.y === view.y) return false;
      view = next;
      draw();
      return true;
    }

    // Fit the image to the viewport's present size, keeping the zoom and the
    // spot in the middle. A hidden viewport has no size; it is measured again
    // when it appears.
    function measure() {
      var vw = viewport.clientWidth, vh = viewport.clientHeight;
      if (!ready || !vw || !vh) return;
      if (box && box.vw === vw && box.vh === vh) return;
      var c = box ? toFraction(box, view, box.vw / 2, box.vh / 2) : { x: 0.5, y: 0.5 };
      box = makeBox(img.naturalWidth, img.naturalHeight, vw, vh);
      view = placeAt(box, clamp(view.z, 1, box.max), c.x, c.y, vw / 2, vh / 2);
      if (wanted) view = revealAt(box, view, wanted.x, wanted.y, wanted.opts);
      wanted = null;
      draw();
    }

    // ── The image ──

    function loaded() {
      if (!img.naturalWidth || !img.naturalHeight) return;
      if (ready && src === img.getAttribute('src')) { measure(); return; }
      ready = true;
      src = img.getAttribute('src');
      box = null;
      view = { z: 1, x: 0, y: 0 };
      if (opts.matchImage) viewport.style.aspectRatio = img.naturalWidth + ' / ' + img.naturalHeight;
      hideHint();
      measure();
      if (!box) draw(); // still hidden
    }

    function setImage(url) {
      if (url === src && !failed) { measure(); return; }
      src = url;
      ready = failed = false;
      box = null;
      wanted = null;
      view = { z: 1, x: 0, y: 0 };
      img.src = url;
      draw();
    }

    // ── Moving ──

    // A position in the window as one in the viewport, inside its border.
    function local(at) {
      if (!at) return { x: box.vw / 2, y: box.vh / 2 };
      var r = viewport.getBoundingClientRect();
      return { x: at.clientX - r.left - viewport.clientLeft, y: at.clientY - r.top - viewport.clientTop };
    }

    function zoomTo(z, at) {
      measure();
      if (!box) return false;
      var p = local(at);
      return show(zoomAt(box, view, z, p.x, p.y));
    }

    function zoomBy(factor, at) {
      measure();
      return !!box && zoomTo(stepZoom(view.z, factor, box.max), at);
    }

    function panBy(dx, dy) {
      return !!box && show(place(box, view.z, view.x + dx, view.y + dy));
    }

    function fit() {
      wanted = null;
      measure();
      if (box) show(place(box, 1, 0, 0));
    }

    function reveal(x, y, options) {
      measure();
      if (box) show(revealAt(box, view, x, y, options));
      else wanted = { x: x, y: y, opts: options };
    }

    function toImage(clientX, clientY) {
      var r = stage.getBoundingClientRect();
      var x = (clientX - r.left) / r.width, y = (clientY - r.top) / r.height;
      return { x: x, y: y, inside: ready && x >= 0 && x <= 1 && y >= 0 && y <= 1 };
    }

    // ── Mouse and touch ──
    // touch-action: none leaves every touch on the map to this code. While a
    // pointer is down its events are followed on the window, so a drag may
    // leave the map.

    function finger(id) {
      return fingers.find(function(f) { return f.id === id; });
    }

    function follow(yes) {
      var act = yes ? 'addEventListener' : 'removeEventListener';
      window[act]('pointermove', pointerMove);
      window[act]('pointerup', pointerUp);
      window[act]('pointercancel', pointerUp);
    }

    function startMoving(ev) {
      moved = true;
      if (view.z > 1) viewport.classList.add('mv-dragging');
      // Only now: capturing at the press would take the click away from a pin
      try { viewport.setPointerCapture(ev.pointerId); } catch (e) { /* the pointer is already gone */ }
    }

    function pointerDown(ev) {
      if (ev.isPrimary !== false) {
        // The first finger of a new gesture. Whatever is left of an earlier one is stale.
        fingers = [];
        moved = eatClick = false;
        viewport.classList.remove('mv-dragging');
      }
      if (cluster.contains(ev.target) || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      if (finger(ev.pointerId)) return;
      fingers.push({ id: ev.pointerId, x: ev.clientX, y: ev.clientY, startX: ev.clientX, startY: ev.clientY });
      if (fingers.length === 1) follow(true);
      else startMoving(ev);
    }

    function spread() {
      var a = fingers[0], b = fingers[1];
      return { d: Math.hypot(a.x - b.x, a.y - b.y), clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 };
    }

    function pointerMove(ev) {
      var f = finger(ev.pointerId);
      if (!f) return;
      if (ev.pointerType === 'mouse' && !(ev.buttons & 1)) { pointerUp(ev); return; } // released out of sight
      var x = f.x, y = f.y, before = fingers.length > 1 ? spread() : null;
      f.x = ev.clientX;
      f.y = ev.clientY;
      if (before) {
        var after = spread();
        panBy(after.clientX - before.clientX, after.clientY - before.clientY);
        zoomBy(pinchFactor(before.d, after.d), after);
        return;
      }
      if (!moved) {
        var far = ev.pointerType === 'mouse' ? DRAG_PX : DRAG_TOUCH_PX;
        if (Math.hypot(f.x - f.startX, f.y - f.startY) <= far) return;
        startMoving(ev);
        x = f.startX;
        y = f.startY;
      }
      panBy(f.x - x, f.y - y);
    }

    function pointerUp(ev) {
      if (!finger(ev.pointerId)) return;
      fingers = fingers.filter(function(f) { return f.id !== ev.pointerId; });
      if (moved) {
        eatClick = true;
        clearTimeout(eatTimer);
        eatTimer = setTimeout(function() { eatClick = false; }, CLICK_AFTER_MS);
      }
      if (fingers.length) return; // the other finger goes on panning
      follow(false);
      viewport.classList.remove('mv-dragging');
    }

    // On the window, before anyone else: a drag that ends outside the map
    // clicks an element around it, e.g. a backdrop that closes the dialog.
    function stopClick(ev) {
      if (!(eatClick || (moved && fingers.length))) return;
      if (!viewport.contains(ev.target) && !(ev.target.contains && ev.target.contains(viewport))) return;
      ev.preventDefault();
      ev.stopPropagation();
    }

    function doubleClick(ev) {
      if (cluster.contains(ev.target)) return;
      ev.preventDefault();
      zoomBy(DOUBLE_CLICK, ev);
    }

    function wheel(ev) {
      var ctrl = ev.ctrlKey || ev.metaKey;
      if (ctrlWheel && !ctrl) {
        if (!hinted) {
          hinted = true;
          var mac = /Mac/.test((window.navigator && (navigator.platform || navigator.userAgent)) || '');
          showHint('Hold ' + (mac ? '⌘' : 'Ctrl') + ' and scroll to zoom', HINT_MS);
        }
        return;
      }
      ev.preventDefault();
      if (ev.deltaY) zoomBy(wheelFactor(ev.deltaY, ev.deltaMode, ctrl), ev);
    }

    // Safari on a Mac reports a trackpad pinch this way. On iPhones and iPads
    // the fingers arrive as pointers too, and only the page zoom needs stopping.
    function gesture(ev) {
      ev.preventDefault();
      if (ev.type === 'gesturechange' && !fingers.length) zoomBy(ev.scale / gestureScale, ev);
      gestureScale = ev.scale || 1;
    }

    // ── Keyboard ──

    function keyDown(ev) {
      var t = ev.target;
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.defaultPrevented) return;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      var step = box ? Math.max(40, Math.min(box.vw, box.vh) / 6) : 0;
      if (ev.key === '+' || ev.key === '=') zoomBy(STEP);
      else if (ev.key === '-' || ev.key === '_') zoomBy(1 / STEP);
      else if (ev.key === '0') fit();
      // An arrow that has nowhere to go still scrolls the page
      else if (!(ev.key === 'ArrowLeft' ? panBy(step, 0) : ev.key === 'ArrowRight' ? panBy(-step, 0)
        : ev.key === 'ArrowUp' ? panBy(0, step) : ev.key === 'ArrowDown' && panBy(0, -step))) return;
      ev.preventDefault();
    }

    // ── Buttons and hint ──

    function el(tag, cls, text) {
      var e = document.createElement(tag);
      e.className = cls;
      e.textContent = text;
      return e;
    }

    function button(cls, text, label, fn) {
      var b = el('button', 'mv-btn' + cls, text);
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.title = label;
      b.addEventListener('click', fn);
      cluster.appendChild(b);
      return b;
    }

    function showHint(text, ms) {
      hint.textContent = text;
      hint.style.display = 'block';
      clearTimeout(hintTimer);
      if (ms) hintTimer = setTimeout(hideHint, ms);
    }

    function hideHint() {
      clearTimeout(hintTimer);
      hint.style.display = 'none';
    }

    var label = opts.label || 'Property map';
    var cluster = el('div', 'mv-controls', '');
    cluster.setAttribute('role', 'group');
    cluster.setAttribute('aria-label', label + ' zoom');
    var outBtn = button('', '−', 'Zoom out', function() { zoomBy(1 / STEP); });
    var pct = el('span', 'mv-pct', '100%');
    cluster.appendChild(pct);
    var inBtn = button('', '+', 'Zoom in', function() { zoomBy(STEP); });
    var fitBtn = button(' mv-fit', 'Fit', 'Fit the whole map', fit);
    (opts.controls || viewport).appendChild(cluster);
    var hint = el('div', 'mv-hint', '');
    hint.setAttribute('role', 'status');
    viewport.appendChild(hint);

    viewport.classList.add('mv-viewport');
    viewport.classList.toggle('mv-picks', !!opts.picks);
    stage.classList.add('mv-stage');
    viewport.setAttribute('tabindex', '0');
    viewport.setAttribute('role', 'group');
    viewport.setAttribute('aria-label', label + '. Use plus and minus to zoom, arrow keys to move.');

    on(viewport, 'pointerdown', pointerDown);
    on(viewport, 'dblclick', doubleClick);
    on(viewport, 'wheel', wheel, { passive: false });
    on(viewport, 'gesturestart', gesture, { passive: false });
    on(viewport, 'gesturechange', gesture, { passive: false });
    on(viewport, 'keydown', keyDown);
    if (opts.controls) on(cluster, 'keydown', keyDown);
    on(img, 'load', loaded);
    on(img, 'error', function() {
      failed = true;
      showHint('The map image could not be loaded.');
    });
    on(window, 'click', stopClick, true);
    on(window, 'dblclick', stopClick, true);
    on(window, 'resize', measure);
    if (window.ResizeObserver) { // also a dialog opening, or a message taking some of the room
      var observer = new ResizeObserver(measure);
      observer.observe(viewport);
      cleanup.push(function() { observer.disconnect(); });
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      follow(false);
      cleanup.forEach(function(fn) { fn(); });
      clearTimeout(eatTimer);
      clearTimeout(hintTimer);
      listeners = [];
      cluster.remove();
      hint.remove();
      if (viewport._mapView === api) viewport._mapView = null;
    }

    var api = {
      setImage: setImage, refresh: measure, fit: fit, zoomBy: zoomBy, zoomTo: zoomTo,
      reveal: reveal, toImage: toImage, state: state, destroy: destroy,
      onChange: function(fn) {
        listeners.push(fn);
        return function() { listeners = listeners.filter(function(f) { return f !== fn; }); };
      }
    };
    viewport._mapView = api;
    if (window.spaOnLeave) window.spaOnLeave(destroy);
    if (img.complete && img.naturalWidth) loaded(); else draw();
    return api;
  }

  var exported = {
    create: create,
    math: {
      fitSize: fitSize, maxZoom: maxZoom, makeBox: makeBox, clampOffset: clampOffset, place: place,
      placeAt: placeAt, zoomAt: zoomAt, stepZoom: stepZoom, wheelFactor: wheelFactor,
      pinchFactor: pinchFactor, toFraction: toFraction, toPoint: toPoint, revealAt: revealAt
    }
  };
  if (typeof window !== 'undefined') window.MapView = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})();
