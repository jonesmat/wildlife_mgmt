// Zooming and panning a map: the maths, then the controller on a stub page.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PUBLIC } = require('./harness');
const M = require('../public/map-view.js').math;

const near = (actual, expected, label, within = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= within, `${label}: ${actual} is not ${expected}`);
const nearPoint = (a, b, label, within) => { near(a.x, b.x, label + ' x', within); near(a.y, b.y, label + ' y', within); };

// ── The maths ──

const BOXES = {
  'wide image, wide window': M.makeBox(4000, 2500, 1000, 600),
  'wide image, tall window': M.makeBox(4000, 2500, 360, 520),
  'tall image, wide window': M.makeBox(1500, 3000, 1000, 600),
  'tall image, tall window': M.makeBox(1500, 3000, 360, 520),
  'same proportions': M.makeBox(3200, 2000, 800, 500)
};

test('at zoom 1 the whole image is visible, as large as the window allows', () => {
  assert.deepEqual(M.fitSize(4000, 2000, 1000, 600), { w: 1000, h: 500 });
  assert.deepEqual(M.fitSize(4000, 2000, 300, 600), { w: 300, h: 150 });
  assert.deepEqual(M.fitSize(1000, 2000, 1000, 600), { w: 300, h: 600 });
  assert.deepEqual(M.fitSize(100, 50, 1000, 600), { w: 1000, h: 500 }); // a small image grows
  for (const [name, box] of Object.entries(BOXES)) {
    const v = M.place(box, 1, 999, -999);
    nearPoint({ x: v.x, y: v.y }, { x: (box.vw - box.w) / 2, y: (box.vh - box.h) / 2 }, name + ' is centred');
  }
});

test('the highest zoom follows the image, between 4 and 16', () => {
  assert.equal(M.maxZoom(4000, 1000), 10); // 2.5 screen pixels to an image pixel
  assert.equal(M.maxZoom(800, 1000), 4);
  assert.equal(M.maxZoom(12000, 360), 16);
});

test('zooming holds the anchor still', () => {
  for (const [name, box] of Object.entries(BOXES)) {
    for (const start of [2.5, 3.5]) {
      for (const [fx, fy] of [[0.5, 0.5], [0.4, 0.55], [0.6, 0.45]]) {
        const from = M.placeAt(box, start, fx, fy, box.vw / 2, box.vh / 2);
        for (const [ax, ay] of [[0.5, 0.5], [0.1, 0.8], [0.9, 0.3]]) {
          const px = ax * box.vw, py = ay * box.vh, spot = M.toFraction(box, from, px, py);
          if (spot.x < 0 || spot.x > 1 || spot.y < 0 || spot.y > 1) continue;
          for (const z of [start * 1.1, start * 1.5, box.max]) {
            const to = M.zoomAt(box, from, z, px, py);
            // An axis where the image doesn't fill the window is centred instead
            if (box.w * from.z >= box.vw) near(M.toFraction(box, to, px, py).x, spot.x, `${name} ${z} x`);
            if (box.h * from.z >= box.vh) near(M.toFraction(box, to, px, py).y, spot.y, `${name} ${z} y`);
          }
        }
      }
    }
  }
});

test('the image cannot be moved out of the window', () => {
  assert.equal(M.clampOffset(50, 800, 500), 0);
  assert.equal(M.clampOffset(-120, 800, 500), -120);
  assert.equal(M.clampOffset(-900, 800, 500), -300);
  assert.equal(M.clampOffset(-900, 200, 500), 150); // smaller than the window: centred
  assert.equal(M.zoomAt(BOXES['same proportions'], { z: 1, x: 0, y: 0 }, 99, 0, 0).z, 10);
});

test('zoom steps end exactly at the limits and can leave them again', () => {
  let z = 1;
  for (let i = 0; i < 20; i++) z = M.stepZoom(z, 1.5, 9.7);
  assert.equal(z, 9.7);
  for (let i = 0; i < 20; i++) z = M.stepZoom(z, 1 / 1.5, 9.7);
  assert.equal(z, 1);
  assert.equal(M.stepZoom(M.stepZoom(1, 1.5, 8), 1 / 1.5, 8), 1);
  assert.ok(M.stepZoom(1, 1.002, 8) > 1, 'a slow trackpad pinch gets going');
  assert.ok(M.stepZoom(8, 0.999, 8) < 8);
});

test('the wheel zooms by its delta, within bounds, and back again', () => {
  for (const ctrl of [false, true]) {
    let last = Infinity;
    for (let d = -600; d <= 600; d += 5) {
      const f = M.wheelFactor(d, 0, ctrl);
      assert.ok(f <= last && f >= 0.77 && f <= 1.29, 'delta ' + d);
      near(f * M.wheelFactor(-d, 0, ctrl), 1, 'in then out');
      last = f;
    }
    assert.equal(M.wheelFactor(0, 0, ctrl), 1);
  }
  assert.ok(M.wheelFactor(-3, 1, false) > 1.1, 'lines count for more than pixels');
});

test('a pinch zooms by how far the fingers move apart', () => {
  assert.equal(M.pinchFactor(100, 150), 1.5);
  assert.equal(M.pinchFactor(150, 75), 0.5);
  assert.equal(M.pinchFactor(0, 5), 1); // too close together to tell
});

test('positions convert to image fractions and back', () => {
  for (const [name, box] of Object.entries(BOXES)) {
    for (const z of [1, 2.2, box.max]) {
      for (const x of [0, -300, -5000]) {
        const v = M.place(box, z, x, x / 2);
        for (const [fx, fy] of [[0, 0], [0.31, 0.87], [1, 1]]) {
          const p = M.toPoint(box, v, fx, fy);
          nearPoint(M.toFraction(box, v, p.x, p.y), { x: fx, y: fy }, name);
        }
      }
    }
  }
});

test('reveal brings a spot into view and stays within the image', () => {
  for (const [name, box] of Object.entries(BOXES)) {
    for (const [fx, fy] of [[0, 0], [1, 1], [0.02, 0.5], [0.5, 0.5], [0.97, 0.1]]) {
      for (const opts of [undefined, { zoom: 3 }, { zoom: 99 }]) {
        const from = M.placeAt(box, 2, 0.5, 0.5, box.vw / 2, box.vh / 2);
        const v = M.revealAt(box, from, fx, fy, opts), p = M.toPoint(box, v, fx, fy);
        assert.ok(p.x >= -1e-6 && p.x <= box.vw + 1e-6 && p.y >= -1e-6 && p.y <= box.vh + 1e-6, name);
        assert.deepEqual(M.place(box, v.z, v.x, v.y), v);
        assert.equal(v.z, opts ? Math.min(Math.max(2, opts.zoom), box.max) : 2);
        assert.equal(M.revealAt(box, v, fx, fy, opts), v, name + ': already in view, so it stays put');
      }
    }
  }
});

// ── A stub page ──
// Just enough of the DOM: elements with listeners, events that travel the way
// they do in a browser, and a layout made of one viewport and its stage.

function stubDom({ width = 800, height = 500, left = 100, top = 50 } = {}) {
  const timers = [];
  class Node {
    constructor(tag = 'DIV') {
      const classes = new Set();
      Object.assign(this, { tagName: tag.toUpperCase(), children: [], parent: null, style: {}, attrs: {}, handlers: [], disabled: false });
      this.classList = {
        add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
        toggle: (c, on) => { (on === undefined ? !classes.has(c) : on) ? classes.add(c) : classes.delete(c); }
      };
    }
    addEventListener(type, fn, opts) {
      const capture = opts === true;
      if (!this.handlers.some((h) => h.type === type && h.fn === fn && h.capture === capture)) this.handlers.push({ type, fn, capture });
    }
    removeEventListener(type, fn, opts) {
      this.handlers = this.handlers.filter((h) => !(h.type === type && h.fn === fn && h.capture === (opts === true)));
    }
    appendChild(c) { this.children.push(c); c.parent = this; return c; }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
    contains(n) { for (; n; n = n.parent) if (n === this) return true; return false; }
    get firstElementChild() { return this.children[0] || null; }
    querySelector(sel) {
      for (const c of this.children) { if (c.tagName === sel.toUpperCase()) return c; const d = c.querySelector(sel); if (d) return d; }
      return null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    set src(v) { this.attrs.src = v; }
    get src() { return this.attrs.src; }
    focus() { document.activeElement = this; }
    setPointerCapture() {}
  }
  const window = new Node('window'), document = new Node('document');
  window.parent = null;
  document.parent = window;
  document.head = document.appendChild(new Node('head'));
  document.body = document.appendChild(new Node('body'));
  document.createElement = (tag) => new Node(tag);
  document.getElementById = (id) => document.head.children.find((c) => c.id === id) || null;
  const context = {
    window, document, navigator: { platform: 'Win32' }, getComputedStyle: () => ({}),
    setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; }
  };
  window.document = document;
  window.navigator = context.navigator;

  // Adds a map to the page: { viewport, stage, img, controls }
  function map() {
    const viewport = document.body.appendChild(new Node()), stage = viewport.appendChild(new Node());
    const img = stage.appendChild(new Node('img')), controls = document.body.appendChild(new Node());
    Object.assign(viewport, { clientWidth: width, clientHeight: height, clientLeft: 1, clientTop: 1 });
    viewport.getBoundingClientRect = () => ({ left, top, width: viewport.clientWidth + 2, height: viewport.clientHeight + 2 });
    stage.getBoundingClientRect = () => {
      const [x, y] = (stage.style.transform || '0,0').match(/-?[\d.]+(e-?\d+)?/g).map(Number);
      return { left: left + 1 + x, top: top + 1 + y, width: parseFloat(stage.style.width) || 0, height: parseFloat(stage.style.height) || 0 };
    };
    return { viewport, stage, img, controls };
  }

  // Sends an event down to `target` and back up. Returns it.
  function fire(target, type, props = {}) {
    let stopped = false;
    const ev = {
      type, target, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, ...props,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }
    };
    const chain = [];
    for (let n = target; n; n = n.parent) chain.push(n);
    const visit = (n, capture) => n.handlers.filter((h) => h.type === type && h.capture === capture).forEach((h) => h.fn.call(n, ev));
    for (const n of chain.slice().reverse()) { visit(n, true); if (stopped) return ev; }
    for (const n of chain) { visit(n, false); if (stopped) return ev; }
    return ev;
  }

  const pointer = (target, type, id, x, y, kind = 'mouse', primary = true) =>
    fire(target, 'pointer' + type, { pointerId: id, clientX: x, clientY: y, pointerType: kind, isPrimary: primary, button: 0, buttons: type === 'up' ? 0 : 1 });

  // Press, move through the points, let go; then the click a browser may send.
  function stroke(target, points, kind = 'mouse', clickOn = target) {
    pointer(target, 'down', 1, ...points[0], kind);
    for (const p of points.slice(1)) pointer(target, 'move', 1, ...p, kind);
    const [x, y] = points[points.length - 1];
    pointer(target, 'up', 1, x, y, kind);
    return fire(clickOn, 'click', { clientX: x, clientY: y });
  }

  const load = (img, w, h) => { img.naturalWidth = w; img.naturalHeight = h; fire(img, 'load'); };
  return { Node, window, document, context, timers, map, fire, pointer, stroke, load };
}

const SOURCE = fs.readFileSync(path.join(PUBLIC, 'map-view.js'), 'utf8');

// A page with one 3200 x 2000 image in an 800 x 500 viewport, so the highest
// zoom is 10, and a count of the clicks that reach the stage.
function page(opts = {}, size) {
  const dom = stubDom(size), left = [];
  dom.window.spaOnLeave = (fn) => left.push(fn);
  vm.runInNewContext(SOURCE, dom.context);
  const m = dom.map(), clicks = [];
  m.stage.addEventListener('click', (ev) => clicks.push(ev));
  const make = () => dom.window.MapView.create(m.viewport, { controls: m.controls, ...opts });
  const view = make();
  view.setImage('/a.jpg');
  dom.load(m.img, 3200, 2000);
  const buttons = () => m.controls.children[0].children.filter((c) => c.tagName === 'BUTTON');
  return { ...dom, ...m, view, clicks, make, left, buttons, hint: () => m.viewport.children.find((c) => c.className === 'mv-hint') };
}
const AT = { clientX: 301, clientY: 201 }; // 200, 150 inside the viewport

test('a press without movement is a click, a drag is a pan and no click', () => {
  const p = page({ picks: true });
  p.view.zoomTo(4);
  const start = p.view.state();
  assert.equal(p.stroke(p.stage, [[300, 200], [303, 202]]).defaultPrevented, false);
  assert.equal(p.clicks.length, 1);
  assert.deepEqual(p.view.state(), start);

  const under = p.view.toImage(300, 200);
  assert.equal(p.stroke(p.stage, [[300, 200], [310, 205], [380, 240]]).defaultPrevented, true);
  assert.equal(p.clicks.length, 1);
  assert.ok(p.view.state().x < start.x && p.view.state().y < start.y);
  nearPoint(p.view.toImage(380, 240), under, 'the spot follows the pointer');
  assert.ok(!p.viewport.classList.contains('mv-dragging'));

  // The next press starts afresh
  p.stroke(p.stage, [[300, 200]]);
  assert.equal(p.clicks.length, 2);
});

test('a drag that ends outside the map does not click what is around it', () => {
  const p = page();
  const outside = [];
  p.document.body.addEventListener('click', () => outside.push(1));
  p.view.zoomTo(2);
  p.stroke(p.stage, [[300, 200], [20, 20]], 'mouse', p.document.body);
  assert.equal(outside.length, 0);
  // A click elsewhere on the page is none of its business
  p.stroke(p.stage, [[300, 200], [20, 20]], 'mouse', p.document.body.appendChild(new p.Node('button')));
  assert.equal(outside.length, 1);
});

test('a finger may wobble more than a mouse before it is a drag', () => {
  const p = page();
  p.stroke(p.stage, [[300, 200], [308, 200]]);
  assert.equal(p.clicks.length, 0);
  p.stroke(p.stage, [[300, 200], [308, 200]], 'touch');
  assert.equal(p.clicks.length, 1);
  p.stroke(p.stage, [[300, 200], [315, 200]], 'touch');
  assert.equal(p.clicks.length, 1);
});

test('two fingers zoom about their middle and never click', () => {
  const p = page({ picks: true });
  const touch = (type, id, x, y) => p.pointer(p.stage, type, id, x, y, 'touch', id === 1);
  const under = p.view.toImage(300, 250);
  touch('down', 1, 280, 250);
  touch('down', 2, 320, 250);
  touch('move', 1, 260, 250);
  touch('move', 2, 340, 250);
  touch('move', 1, 220, 250);
  touch('move', 2, 380, 250);
  near(p.view.state().zoom, 4, 'four times as far apart');
  nearPoint(p.view.toImage(300, 250), under, 'the spot between the fingers', 0.02);

  // One finger lifts first: the other goes on panning, and neither is a tap
  touch('up', 2, 380, 250);
  p.fire(p.stage, 'click', { clientX: 380, clientY: 250 });
  const before = p.view.state();
  touch('move', 1, 260, 250);
  assert.ok(p.view.state().x < before.x);
  assert.equal(p.view.state().zoom, before.zoom);
  touch('up', 1, 260, 250);
  p.fire(p.stage, 'click', { clientX: 260, clientY: 250 });
  assert.equal(p.clicks.length, 0);

  // Two fingers put down and lifted without moving are no tap either
  touch('down', 1, 280, 250);
  touch('down', 2, 320, 250);
  touch('up', 1, 280, 250);
  touch('up', 2, 320, 250);
  p.fire(p.stage, 'click', { clientX: 280, clientY: 250 });
  assert.equal(p.clicks.length, 0);
});

test('in a dialog any wheel zooms toward the cursor', () => {
  const p = page();
  const under = p.view.toImage(AT.clientX, AT.clientY);
  for (let i = 0; i < 5; i++) assert.ok(p.fire(p.stage, 'wheel', { deltaY: -100, deltaMode: 0, ...AT }).defaultPrevented);
  near(p.view.state().zoom, Math.exp(1), 'zoom', 1e-9);
  nearPoint(p.view.toImage(AT.clientX, AT.clientY), under, 'cursor');
  assert.equal(p.hint().style.display, 'none');
});

test('in a page a plain wheel scrolls the page, with one hint', () => {
  const p = page({ wheel: 'ctrl', matchImage: true });
  assert.equal(p.viewport.style.aspectRatio, '3200 / 2000');
  assert.equal(p.fire(p.stage, 'wheel', { deltaY: 100, deltaMode: 0, ...AT }).defaultPrevented, false);
  assert.equal(p.view.state().zoom, 1);
  assert.equal(p.hint().textContent, 'Hold Ctrl and scroll to zoom');
  assert.equal(p.hint().style.display, 'block');
  p.timers.filter((t) => t.fn).forEach((t) => t.fn());
  assert.equal(p.hint().style.display, 'none');
  p.fire(p.stage, 'wheel', { deltaY: 100, deltaMode: 0, ...AT });
  assert.equal(p.hint().style.display, 'none');
  assert.ok(p.fire(p.stage, 'wheel', { deltaY: -100, deltaMode: 0, ctrlKey: true, ...AT }).defaultPrevented);
  assert.ok(p.view.state().zoom > 1);
});

test('keys zoom and pan, except while typing', () => {
  const p = page(), press = (key, target = p.viewport, extra) => p.fire(target, 'keydown', { key, ...extra }).defaultPrevented;
  assert.equal(press('ArrowLeft'), false, 'nowhere to go: the page may scroll');
  assert.equal(press('+'), true);
  assert.equal(p.view.state().zoom, 1.5);
  assert.equal(press('+', p.viewport, { ctrlKey: true }), false, "the browser's own zoom");
  const x = p.view.state().x;
  assert.equal(press('ArrowRight'), true);
  assert.ok(p.view.state().x > x);
  press('=', p.buttons()[1]);
  assert.equal(p.view.state().zoom, 2.25, 'also from the buttons');
  assert.equal(press('-', p.stage.appendChild(new p.Node('input'))), false);
  assert.equal(p.view.state().zoom, 2.25);
  press('0');
  assert.equal(p.view.state().zoom, 1);
});

test('the buttons stop at the limits and keep the focus on the map', () => {
  const p = page(), [out, into, fit] = p.buttons();
  assert.deepEqual([out, into, fit].map((b) => b.attrs['aria-label']), ['Zoom out', 'Zoom in', 'Fit the whole map']);
  assert.deepEqual([out.disabled, into.disabled, fit.disabled], [true, false, true]);
  into.focus();
  for (let i = 0; i < 12; i++) p.fire(into, 'click');
  assert.equal(p.view.state().zoom, 10);
  assert.deepEqual([out.disabled, into.disabled, fit.disabled], [false, true, false]);
  assert.equal(p.document.activeElement, p.viewport);
  p.fire(fit, 'click');
  assert.equal(p.view.state().zoom, 1);
  p.fire(p.stage, 'dblclick', AT);
  assert.equal(p.view.state().zoom, 2);
});

test('a resize keeps the zoom and the middle, another image starts whole', () => {
  const p = page();
  p.view.zoomTo(4);
  p.view.reveal(0.3, 0.6, { margin: 250 });
  const before = p.view.state();
  p.viewport.clientWidth = 400;
  p.viewport.clientHeight = 700;
  p.fire(p.window, 'resize');
  nearPoint(p.view.state(), before, 'middle');
  assert.equal(p.view.state().zoom, 4);

  p.view.setImage('/a.jpg');
  assert.equal(p.view.state().zoom, 4, 'the same image stays put');
  p.view.setImage('/b.jpg');
  assert.equal(p.view.state().ready, false);
  assert.equal(p.view.toImage(300, 300).inside, false, 'nothing to click until it has loaded');
  p.view.reveal(0.9, 0.9, { zoom: 5 }); // asked for too early: done once it has
  p.load(p.img, 2000, 2000);
  assert.equal(p.view.state().zoom, 5);
  assert.ok(p.view.state().x > 0.8);
});

test('a map in a hidden dialog is measured when it appears', () => {
  const p = page({}, { width: 0, height: 0 });
  assert.equal(p.view.state().ready, false);
  p.viewport.clientWidth = 800;
  p.viewport.clientHeight = 500;
  p.view.fit();
  assert.equal(p.view.state().ready, true);
  nearPoint(p.view.toImage(501, 301), { x: 0.5, y: 0.5 }, 'middle');
});

test('destroy leaves nothing behind, and a second view replaces the first', () => {
  const p = page(), count = () => [p.window, p.viewport, p.img].map((n) => n.handlers.length);
  const one = count();
  const again = p.make();
  assert.deepEqual(count(), one);
  assert.equal(p.controls.children.length, 1);
  p.pointer(p.stage, 'down', 1, 300, 200); // left in the middle of a drag
  p.left.forEach((leave) => leave());
  assert.deepEqual(count(), [0, 0, 0]);
  assert.equal(p.controls.children.length, 0);
  again.destroy();
});

test('pages with a shared map leave its maths to map-view.js', () => {
  for (const [name, maps] of [['activity.html', 1], ['map.html', 1], ['assets.html', 1], ['settings.html', 4]]) {
    const html = fs.readFileSync(path.join(PUBLIC, name), 'utf8');
    assert.match(html.split(/<\/head>/i)[0], /<script src="\/map-view\.js"><\/script>/, name);
    assert.equal(html.match(/MapView\.create\(/g).length, maps, name);
    assert.doesNotMatch(html, /clientX\s*-/, name);
  }
});

test('the points of a route being drawn are placed in percent, and say which is which', () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'settings.html'), 'utf8').replace(/\r/g, '');
  const dots = vm.runInNewContext(/function routeDotsHtml[\s\S]*?\n}/.exec(html)[0] + ';routeDotsHtml');
  const points = [{ x: 0.1, y: 0.25 }, { x: 0.5, y: 0.5 }, { x: 0.75, y: 1 }];
  const drawn = (list, selected) => [...dots(list, selected).matchAll(/class="route-dot ?(\w*)" style="left:([\d.]+)%;top:([\d.]+)%" onclick="routeDotClick\(event, (\d+)\)"/g)]
    .map((m) => [m[1], +m[2], +m[3], +m[4]]);
  assert.deepEqual(drawn(points, null), [['start', 10, 25, 0], ['', 50, 50, 1], ['end', 75, 100, 2]]);
  assert.deepEqual(drawn(points, 0).map((d) => d[0]), ['selected', '', 'end']);
  assert.deepEqual(drawn(points.slice(0, 1), null).map((d) => d[0]), ['start']);
  assert.equal(dots([], null), '');
  assert.doesNotMatch(dots([{ x: '"><b>', y: 0 }], null), /<b>/);
});
