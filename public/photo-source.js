// Shared photo-source picker.
//
// The plain hidden <input type="file" accept="image/*"> that pages used
// before opens straight to the file system on many mobile browsers, hiding
// the camera and other photo apps. This helper instead lets the user choose
// the source: on a touch device it shows "Take Photo" (opens the camera via
// the capture attribute) and "Choose Photo" (the OS photo picker, which on
// phones includes the gallery and other apps like Google Photos). On a
// desktop (fine pointer) there's no camera concept, so it just opens the
// file picker directly.
//
//   pickPhoto({ multiple: true }, function (files) { ... })
//
// A page with its own "take photo" button can skip the chooser on touch devices
// with source: 'camera' or source: 'library'; pickPhoto.hasCamera() says
// whether that distinction exists on this device.
//
// HEIC/HEIF picks are converted to JPEG before the callback runs (see below).
//
// Include with <script src="/photo-source.js"></script> before any script
// that calls pickPhoto.
(function() {
  'use strict';

  // Defined once per realm. This script lives in each page's <body> so the SPA
  // router (spa.js) re-runs it on soft-navigation — but it only executes head
  // <script>s, so a <head> placement would leave pickPhoto undefined after a
  // soft nav. The body placement means the script node is re-added on every
  // navigation to a photo page, so bail out if pickPhoto already exists.
  if (window.pickPhoto) return;

  // True when the primary input is touch (phone/tablet) — desktops with a
  // mouse report a fine pointer even if they also have a touchscreen.
  function prefersChooser() {
    try { return window.matchMedia('(pointer: coarse)').matches; }
    catch (e) { return ('ontouchstart' in window) || navigator.maxTouchPoints > 0; }
  }

  // Fire a throwaway file input, hand its files to onFiles, then clean up.
  // Some mobile browsers only open the picker for an input that's in the DOM,
  // so it's appended (off-screen) for the lifetime of the pick.
  function openInput(opts, onFiles) {
    var input = document.createElement('input');
    input.type = 'file';
    // Desktop file dialogs often filter .heic out of image/*, so name it
    // explicitly there. Not on phones: listing HEIC stops iOS from
    // auto-converting library picks to JPEG.
    input.accept = opts.desktop ? 'image/*,.heic,.heif' : 'image/*';
    if (opts.multiple) input.multiple = true;
    if (opts.capture) input.setAttribute('capture', 'environment'); // rear camera
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';

    var handled = false;
    function cleanup() {
      window.removeEventListener('focus', onFocus, true);
      if (input.parentNode) input.parentNode.removeChild(input);
    }
    input.addEventListener('change', function() {
      handled = true;
      if (input.files && input.files.length) onFiles(input.files);
      cleanup();
    });
    // If the picker is dismissed without choosing, no change event fires but
    // focus returns to the window — clean the orphaned input up then.
    function onFocus() {
      setTimeout(function() { if (!handled) cleanup(); }, 400);
    }
    window.addEventListener('focus', onFocus, true);

    document.body.appendChild(input);
    input.click();
  }

  var stylesAdded = false;
  function addStyles() {
    if (stylesAdded) return;
    stylesAdded = true;
    var style = document.createElement('style');
    style.id = 'photo-source-style'; // id marks it persistent so the SPA router won't swap it out
    style.textContent =
      '.ps-overlay{position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:1100;' +
        'display:flex;align-items:flex-end;justify-content:center}' +
      '.ps-sheet{background:white;border-radius:14px 14px 0 0;width:440px;max-width:100vw;' +
        'padding:18px 18px calc(18px + env(safe-area-inset-bottom,0px));' +
        'box-shadow:0 -4px 24px rgba(0,0,0,0.25);font-family:Arial,sans-serif;' +
        'animation:psUp 0.2s ease}' +
      '@keyframes psUp{from{transform:translateY(100%)}to{transform:none}}' +
      '.ps-title{font-size:0.95rem;font-weight:700;color:#1a4a1a;text-align:center;margin:2px 0 14px}' +
      '.ps-opt{display:flex;align-items:center;gap:14px;width:100%;border:1px solid #cfe0c8;' +
        'background:#f6faf4;border-radius:10px;padding:15px 18px;margin-bottom:10px;cursor:pointer;' +
        'font-size:1rem;font-weight:600;color:#1a4a1a;text-align:left}' +
      '.ps-opt:hover{background:#eef5ec}' +
      '.ps-opt .ps-ico{font-size:1.5rem;line-height:1}' +
      '.ps-opt .ps-sub{display:block;font-size:0.76rem;font-weight:400;color:#777;margin-top:2px}' +
      '.ps-cancel{width:100%;border:none;background:#eef0ec;border-radius:10px;padding:13px;' +
        'font-size:0.95rem;font-weight:600;color:#444;cursor:pointer;margin-top:2px}' +
      '.ps-cancel:hover{background:#e2e6df}' +
      '@media (min-width:520px){.ps-overlay{align-items:center}.ps-sheet{border-radius:14px;' +
        'animation:psPop 0.18s ease}.ps-sheet{padding-bottom:18px}}' +
      '@keyframes psPop{from{opacity:0;transform:scale(0.96)}to{opacity:1;transform:none}}';
    document.head.appendChild(style);
  }

  function showChooser(opts, onFiles) {
    addStyles();
    var overlay = document.createElement('div');
    overlay.className = 'ps-overlay';
    overlay.innerHTML =
      '<div class="ps-sheet" role="dialog" aria-modal="true" aria-label="Add a photo">' +
        '<div class="ps-title">Add a Photo</div>' +
        '<button type="button" class="ps-opt ps-camera"><span class="ps-ico">📷</span>' +
          '<span>Take Photo<span class="ps-sub">Use your camera</span></span></button>' +
        '<button type="button" class="ps-opt ps-library"><span class="ps-ico">🖼️</span>' +
          '<span>Choose Photo<span class="ps-sub">Photo library or other apps</span></span></button>' +
        '<button type="button" class="ps-cancel">Cancel</button>' +
      '</div>';

    function close() {
      document.removeEventListener('keydown', onKey);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }
    function onKey(ev) { if (ev.key === 'Escape') { ev.preventDefault(); close(); } }
    overlay.addEventListener('click', function(ev) { if (ev.target === overlay) close(); });
    overlay.querySelector('.ps-camera').addEventListener('click', function() {
      close(); openInput({ capture: true, multiple: false }, onFiles);
    });
    overlay.querySelector('.ps-library').addEventListener('click', function() {
      close(); openInput({ multiple: opts.multiple }, onFiles);
    });
    overlay.querySelector('.ps-cancel').addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
  }

  // ── HEIC/HEIF → JPEG ──
  //
  // iPhones shoot HEIC. iOS Safari usually hands file inputs a JPEG anyway,
  // but HEIC files reach us from Android HEIF cameras, from photos copied to
  // a PC, and from desktop browsers. Chrome/Edge/Firefox can't decode HEIC in
  // <img> or <canvas>, so the downscale/thumbnail pipeline would fail and the
  // stored file wouldn't display. Every picked HEIC is therefore converted to
  // a JPEG File (same base name, .jpg) before callers see it, so they need
  // no HEIC awareness of their own.

  var HEIC_TYPES = /^image\/hei[cf](-sequence)?$/i;
  var HEIC_EXT = /\.hei[cf]$/i;

  // Windows often reports an empty type for .heic, so check the name too
  function isHeicFile(file) {
    return HEIC_TYPES.test(file.type || '') || HEIC_EXT.test(file.name || '');
  }

  function jpegName(name) {
    return String(name || 'photo').replace(HEIC_EXT, '') + '.jpg';
  }

  function canvasToJpeg(source, w, h) {
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(source, 0, 0, w, h);
    return new Promise(function(resolve, reject) {
      canvas.toBlob(function(b) { b ? resolve(b) : reject(new Error('encode failed')); }, 'image/jpeg', 0.92);
    });
  }

  // Safari (macOS 11+/iOS 17+) decodes HEIC itself — fast, no download.
  function nativeHeicToJpeg(file) {
    if (typeof createImageBitmap !== 'function') return Promise.reject(new Error('no createImageBitmap'));
    return createImageBitmap(file).then(function(bmp) {
      return canvasToJpeg(bmp, bmp.width, bmp.height).finally(function() {
        if (bmp.close) bmp.close();
      });
    });
  }

  // Everyone else: libheif (WASM), ~3 MB, fetched only the first time it's needed
  var decoderPromise = null;
  function loadDecoder() {
    if (!decoderPromise) {
      decoderPromise = import('/vendor/heic-to.js').then(function(mod) { return mod.heicTo; });
      decoderPromise.catch(function() { decoderPromise = null; }); // allow retry (e.g. was offline)
    }
    return decoderPromise;
  }

  function heicToJpeg(file) {
    return nativeHeicToJpeg(file).catch(function() {
      return loadDecoder().then(function(heicTo) {
        return heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 });
      });
    }).then(function(blob) {
      return new File([blob], jpegName(file.name), { type: 'image/jpeg', lastModified: file.lastModified });
    });
  }

  function showConverting(count) {
    addStyles();
    var overlay = document.createElement('div');
    overlay.className = 'ps-overlay ps-busy';
    overlay.innerHTML = '<div class="ps-sheet" role="status" aria-live="polite">' +
      '<div class="ps-title" style="margin:6px 0">Converting ' +
      (count > 1 ? count + ' HEIC photos' : 'HEIC photo') + '…</div></div>';
    document.body.appendChild(overlay);
    return function() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); };
  }

  function notify(msg) {
    if (typeof window.appDialog === 'function') window.appDialog(msg);
    else alert(msg);
  }

  // Resolves to an array of Files with every HEIC/HEIF swapped for a JPEG.
  // A file that can't be converted is dropped, with one message naming them.
  function normalizePhotoFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    var heicCount = files.filter(isHeicFile).length;
    if (!heicCount) return Promise.resolve(files);
    var hide = showConverting(heicCount);
    var failed = [];
    return Promise.all(files.map(function(f) {
      if (!isHeicFile(f)) return f;
      return heicToJpeg(f).catch(function(err) {
        console.error('HEIC conversion failed:', f.name, err);
        failed.push(f.name);
        return null;
      });
    })).then(function(out) {
      hide();
      if (failed.length) {
        notify('Couldn’t convert ' + (failed.length > 1 ? 'these HEIC photos' : 'this HEIC photo') +
          ':\n' + failed.join('\n') + '\n\nTry exporting ' + (failed.length > 1 ? 'them' : 'it') +
          ' as JPEG, or check your connection (the converter downloads on first use).');
      }
      return out.filter(Boolean);
    });
  }
  window.normalizePhotoFiles = normalizePhotoFiles;

  // opts.multiple — allow selecting several at once (library path only).
  // opts.source — 'camera' or 'library': on touch devices, open that directly
  // instead of asking. Must be called from a tap, like any file picker.
  // onFiles gets an array-like of Files (HEIC already converted to JPEG).
  window.pickPhoto = function(opts, onFiles) {
    opts = opts || {};
    if (typeof onFiles !== 'function') return;
    var deliver = function(fileList) {
      normalizePhotoFiles(fileList).then(function(files) {
        if (files.length) onFiles(files);
      });
    };
    if (!prefersChooser()) openInput({ multiple: opts.multiple, desktop: true }, deliver);
    else if (opts.source === 'camera') openInput({ capture: true }, deliver);
    else if (opts.source === 'library') openInput({ multiple: opts.multiple }, deliver);
    else showChooser(opts, deliver);
  };
  window.pickPhoto.hasCamera = prefersChooser;
})();
