# Vendored third-party files

Copied verbatim (not minified by build-static.js — see its `vendor/` skip).

| File | Source | License |
|------|--------|---------|
| `heic-to.js` | [heic-to](https://github.com/hoppergee/heic-to) 1.6.7, `dist/csp/heic-to.js` (the build that avoids `new Function`) | LGPL-3.0 (`heic-to.LICENSE.txt`); bundles libheif |

`heic-to.js` is an ES module, lazy-loaded by `photo-source.js` via `import()`
only when a HEIC/HEIF photo is picked in a browser that can't decode it
natively (Chrome/Edge/Firefox; Safari decodes HEIC itself). It runs libheif
(WASM) in a blob: worker, which is why the CSP allows `'wasm-unsafe-eval'`
and `worker-src blob:`.

To update: `npm pack heic-to@<version>`, extract, copy `dist/csp/heic-to.js`
and `LICENSE` here.
