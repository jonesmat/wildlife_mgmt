// Local data store: all app data lives in the browser (IndexedDB), no
// filesystem files. This script patches window.fetch so every existing
// '/api/...' call is served locally, and registers a service worker that
// serves '/photos/*' and '/property-images/*' images from the same store.
//
// Must be included BEFORE any other script that calls fetch.
(function() {
  'use strict';

  var DB_NAME = 'wildlife-mgmt';
  var DB_VERSION = 1;
  var EXPORT_FORMAT = 'wildlife-mgmt-export';
  var EXPORT_VERSION = 1;
  var SUPPORTED_IMPORT_VERSIONS = [1];

  // ── IndexedDB ──

  var dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function(resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function() {
        var db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      req.onsuccess = function() { resolve(req.result); };
      req.onerror = function() { reject(req.error); };
    });
    return dbPromise;
  }

  function idb(storeName, mode, fn) {
    return openDb().then(function(db) {
      return new Promise(function(resolve, reject) {
        var tx = db.transaction(storeName, mode);
        var store = tx.objectStore(storeName);
        var result = fn(store);
        tx.oncomplete = function() {
          resolve(result && result.result !== undefined ? result.result : undefined);
        };
        tx.onerror = function() { reject(tx.error); };
        // A transaction that fails at commit time (e.g. the browser's storage
        // quota is exceeded) fires only 'abort' — without this the promise
        // would never settle and every later API call would queue behind it.
        tx.onabort = function() { reject(tx.error || new Error('Storage transaction aborted')); };
      });
    });
  }

  function kvGet(key) { return idb('kv', 'readonly', function(s) { return s.get(key); }); }
  function kvSet(key, val) { return idb('kv', 'readwrite', function(s) { s.put(val, key); }); }
  function filePut(path, b64, mime) { return idb('files', 'readwrite', function(s) { s.put({ b64: b64, mime: mime }, path); }); }
  function fileDelete(path) { return idb('files', 'readwrite', function(s) { s.delete(path); }); }
  function fileKeys() { return idb('files', 'readonly', function(s) { return s.getAllKeys(); }); }
  function fileGet(path) { return idb('files', 'readonly', function(s) { return s.get(path); }); }
  function clearStore(name) { return idb(name, 'readwrite', function(s) { s.clear(); }); }

  // ── Data defaults & migration (ported from server) ──

  function defaultData() {
    return {
      plan: {
        years: '',
        owner: {
          accountNumber: '', name: '', address: '', cityStateZip: '',
          phone: '', tractName: '', majorityCounty: '', additionalCounties: ''
        },
        property: {
          legalDescription: '', location: '',
          highFence: 'no', highFenceDescription: '',
          totalAcreage: '', ecoregion: '',
          habitatTypes: {
            cropland: false, croplandAcres: '',
            bottomlandRiparian: false, bottomlandRiparianAcres: '',
            wetlands: false, wetlandsAcres: '',
            nonNativePasture: false, nonNativePastureAcres: '',
            pastureGrassland: false, pastureGrasslandAcres: '',
            timberlands: false, timberlandsAcres: '',
            nativeRangeBrush: false, nativeRangeBrushAcres: '',
            other: false, otherDescription: '', otherAcres: ''
          }
        },
        species: {
          deer: false, turkey: false, quail: false, songbirds: false,
          waterfowl: false, doves: false, bats: false,
          neotropical: false, neotropical_list: '',
          reptiles: false, reptiles_list: '',
          amphibians: false, amphibians_list: '',
          smallMammals: false, smallMammals_list: '',
          insects: false, insects_list: '',
          speciesOfConcern: false, speciesOfConcern_list: '',
          other: false, other_list: ''
        },
        goals: '',
        qualifyingActivities: {
          habitatControl: false, erosionControl: false, predatorControl: false,
          censusCountsPopulation: false, supplementalWater: false,
          supplementalFood: false, supplementalShelter: false
        },
        deerManagement: {
          huntingIncluded: false,
          huntingType: '',
          harvestHistory: [
            { year: '', bucks: '', does: '' },
            { year: '', bucks: '', does: '' },
            { year: '', bucks: '', does: '' }
          ],
          targetDensity: '', targetSexRatio: '', targetProduction: '',
          otherGoals: '', harvestStrategy: ''
        },
        association: {
          managementAssociation: false, propertyAssociation: false,
          associationName: ''
        }
      },
      activities: {
        habitatControl: {
          grazingManagement: false, grazingSystem: '',
          grazingSystemOther: '', grazingInfo: '',
          prescribedBurning: false, burnAcres: '', burnDate: '', burnInfo: '',
          rangeEnhancement: false, reseededAcres: '', reseededDate: '',
          seedingMethod: '', seedingMixture: '', reseededFertilized: false,
          reseededWeedControl: false, reseededInfo: '',
          brushManagement: false, brushAcres: '', brushMechanical: false,
          brushMechanicalMethods: [], brushChemical: false,
          brushChemicalKind: '', brushChemicalRate: '',
          brushDesign: '', brushStripsWidth: '', brushStripsLength: '', brushInfo: '',
          fenceModification: false, fenceTargetSpecies: '',
          fenceTechnique: '', fenceGapWidth: '', fenceMiles: '', fenceInfo: '',
          riparian: false, riparianFencing: '', riparianDeferment: '',
          riparianDefermentSeason: '', riparianVegetation: false,
          riparianTrees: '', riparianShrubs: '', riparianHerbaceous: '', riparianInfo: '',
          wetlandEnhancement: false, wetlandType: [], wetlandOther: '', wetlandInfo: '',
          habitatProtection: false, habitatProtectionMethods: [],
          habitatProtectionOther: '', habitatProtectionInfo: '',
          prescribedControl: false, prescribedControlVegetation: false,
          prescribedControlAnimals: false, prescribedControlSpecies: '',
          prescribedControlMethod: '', prescribedControlInfo: '',
          wildlifeRestoration: false, restorationHabitat: false,
          restorationWildlife: false, restorationTargetSpecies: '',
          restorationMethod: '', restorationInfo: ''
        },
        erosionControl: {
          pondConstruction: false, pondSurfaceArea: '', pondCubicYards: '',
          pondDamLength: '', pondDate: '', pondInfo: '',
          gullyShaping: false, gullyAcres: '', gullyAcresAnnual: '',
          gullySeedingMix: '', gullyDate: '', gullyInfo: '',
          streamside: false, streamsideTechniques: [], streamsideOther: '',
          streamsideDate: '', streamsideInfo: '',
          plantEstablishment: false, plantEstablishmentMethods: [], plantEstablishmentInfo: '',
          dikeLevee: false, dikeMethods: [], dikeInfo: '',
          waterDiversion: false, waterDiversionType: '', waterDiversionSlope: '',
          waterDiversionLength: '', waterDiversionVegetated: false,
          waterDiversionNative: '', waterDiversionCrop: '', waterDiversionInfo: ''
        },
        predatorControl: {
          fireAnts: false,
          cowbirds: false, cowbirdsMethod: [],
          grackles: false,
          coyotes: false, feralHogs: false, raccoon: false, skunk: false,
          bobcat: false, mountainLion: false, ratSnakes: false, feralCatsDogs: false,
          mammalMethod: [], mammalMethodOther: '', additionalInfo: ''
        },
        supplementalWater: {
          marshWetland: false, marshWetlandTypes: [], marshDate: '', marshInfo: '',
          wellTrough: false, drillNewWell: false, wellDepth: '', wellGPM: '',
          windmill: false, pump: false, pipeline: false, pipelineSize: '', pipelineLength: '',
          modifyExisting: false, modifyMethods: [],
          distanceBetween: '', facilityTypes: {}, facilityInfo: '',
          springDevelopment: false, springMethods: [], springOther: '', springInfo: ''
        },
        supplementalFood: {
          grazingManagement: false, prescribedBurning: false, rangeEnhancement: false,
          foodPlots: false, foodPlotSize: '', foodPlotFenced: false, foodPlotIrrigated: false,
          coolSeasonCrops: false, coolSeasonCropsDetail: '',
          warmSeasonCrops: false, warmSeasonCropsDetail: '',
          annualNativeMix: false, annualNativeMixDetail: '',
          perennialNativeMix: false, perennialNativeMixDetail: '', foodPlotInfo: '',
          feeders: false, feederPurpose: '', feederTargetSpecies: '',
          feedType: '', mineralType: '', feederType: '', feederCount: '',
          mineralMethod: '', mineralLocations: '',
          feederYearRound: false, feederWhen: '', feederInfo: '',
          tamePasture: false, tamePastureOverseeding: false,
          tamePastureDisturbance: false, tamePastureNoTill: false, tamePastureInfo: '',
          tameGrass: false, tameGrassSpecies: [], tameGrassOther: '', tameGrassInfo: ''
        },
        supplementalShelter: {
          nestBoxes: false, nestBoxTargetSpecies: '',
          nestBoxCavity: false, nestBoxCavityCount: '',
          nestBoxBat: false, nestBoxBatCount: '',
          nestBoxRaptor: false, nestBoxRaptorCount: '', nestBoxInfo: '',
          brushPiles: false, brushPileType: [], brushPilePerAcre: '', brushPileInfo: '',
          fenceLineMgmt: false, fenceLineLength: '', fenceLineInitial: false,
          fenceLinePlantTypes: [], fenceLineInfo: '',
          hayMeadow: false, hayMeadowAcres: '', hayMeadowShelterTypes: [],
          hayMeadowVegType: '', hayMeadowSpeciesMix: '',
          deferredMowing: false, deferredMowingPeriod: '',
          mowing: false, mowingAcres: '', noTill: false, hayMeadowInfo: '',
          halfCutting: false, halfCuttingAcres: '', halfCuttingCount: '', halfCuttingInfo: '',
          woodyPlant: false, woodyPattern: '', woodyStripsWidth: '',
          woodyAcresLength: '', woodySpacing: '', woodySpecies: '', woodyInfo: '',
          snagDevelopment: false, snagSpecies: '', snagSize: '',
          snagPerAcre: '', snagInfo: ''
        },
        census: {
          spotlightCounts: false, spotlightSpecies: '', spotlightRouteLength: '',
          spotlightVisibility: '', spotlightDateA: '', spotlightDateB: '',
          spotlightDateC: '', spotlightInfo: '',
          incidentalObservations: false, incidentalSpecies: '',
          incidentalSources: [], incidentalDates: '', incidentalInfo: '',
          standCounts: false, standCountStands: '', standCountDates: '', standCountInfo: '',
          aerialCounts: false, aerialSpecies: '', aerialType: '', aerialCoverage: '',
          aerialCoverageOther: '', aerialInfo: '',
          trackCounts: false, trackCountTypes: [], trackCountInfo: '',
          daylightCounts: false, daylightSpecies: [], daylightInfo: '',
          harvestData: false, harvestTypes: [], harvestAttributes: [], harvestInfo: '',
          browseUtilization: false, browseInfo: '',
          endangeredCensus: false, endangeredSpecies: '', endangeredMethod: '', endangeredInfo: '',
          nongameCensus: false, nongameSpecies: '', nongameMethod: '', nongameInfo: '',
          miscCounts: false, miscSpecies: '', miscMethods: [], miscInfo: ''
        }
      },
      reports: {},
      log: []
    };
  }

  // The five qualifying practices that used to live as categories of a single
  // "Activity" event type are now first-class event types of their own.
  var PROMOTED_PRACTICES = {
    'Habitat Control': 1, 'Erosion Control': 1,
    'Supplemental Water': 1, 'Supplemental Food': 1, 'Supplemental Shelter': 1
  };

  // Turn a legacy "Activity" entry into its dedicated event type. Promoted
  // practices simply adopt the category as their type (fields are unchanged).
  // The two categories that always had richer dedicated forms (Predator
  // Control, Census) fold into those types, preserving the notes.
  // Move the old generic ac-name/ac-acres/ac-notes onto a practice-typed
  // entry's own fields (acres into its acres field, the rest into its notes).
  function foldGenericPracticeFields(e) {
    if (!('ac-name' in e) && !('ac-acres' in e) && !('ac-notes' in e)) return;
    var acresF = window.PRACTICE_ACRES_FIELD[e.type];
    if (acresF && e['ac-acres'] && !e[acresF]) e[acresF] = e['ac-acres'];
    var notesF = (window.PRACTICE_FIELDS[e.type] || []).reduce(function(acc, f) {
      return f.type === 'textarea' ? f.id : acc;
    }, null);
    if (notesF) {
      var carry = [e['ac-name'], (acresF ? '' : (e['ac-acres'] ? e['ac-acres'] + ' acres' : '')), e['ac-notes']]
        .filter(Boolean).join(' — ');
      if (carry) e[notesF] = [carry, e[notesF]].filter(Boolean).join('\n');
    }
    delete e['ac-name']; delete e['ac-acres']; delete e['ac-notes'];
  }

  function migrateActivityEntry(e) {
    var cat = e['ac-category'];
    var note = [e['ac-name'], e['ac-acres'] ? e['ac-acres'] + ' acres' : '', e['ac-notes']]
      .filter(Boolean).join(' — ');
    if (PROMOTED_PRACTICES[cat]) {
      // Promoted practice: adopt the category as the type; per-practice fields
      // are filled in by foldGenericPracticeFields below.
      e.type = cat;
      delete e['ac-category'];
      return e;
    }
    if (cat === 'Predator Control') {
      e.type = 'Predator Control';
      if (note) e['pc-notes'] = [note, e['pc-notes']].filter(Boolean).join('\n');
    } else if (cat === 'Census') {
      e.type = 'Census';
      if (note) e['ce-notes'] = [note, e['ce-notes']].filter(Boolean).join('\n');
    } else {
      // No usable category — keep it as a General note rather than lose it.
      e.type = 'General';
      e['f-name'] = e.name = (e['ac-name'] || 'Activity');
      e['f-description'] = e.description = note;
    }
    delete e['ac-category'];
    delete e['ac-name']; delete e['ac-acres']; delete e['ac-notes'];
    return e;
  }

  // Apply the realignment affine m (see realignLocations) to a position; null
  // when it lands outside the new image.
  function moveFraction(m, p) {
    var EPS = 0.002; // forgive rounding right at the edge
    var x = m[0] * p.x + m[1] * p.y + m[2];
    var y = m[3] * p.x + m[4] * p.y + m[5];
    if (x < -EPS || x > 1 + EPS || y < -EPS || y > 1 + EPS) return null;
    return {
      x: Math.round(Math.min(1, Math.max(0, x)) * 1000) / 1000,
      y: Math.round(Math.min(1, Math.max(0, y)) * 1000) / 1000
    };
  }

  // Move every position placed on realign.fromId onto image toId, using the
  // affine transform the user built by pinning matching spots on both images
  // (m = [a, b, c, d, e, f]: x' = a*x + b*y + c, y' = d*x + e*y + f, all in
  // 0..1 image fractions). Spots that land outside the new image stay on the
  // old one so they still display correctly there. Routes move all-or-nothing.
  function realignLocations(d, realign, toId) {
    var m = realign && realign.m;
    var fromId = realign && realign.fromId;
    if (!fromId || !Array.isArray(m) || m.length !== 6 || !m.every(isFinite)) return null;
    function xf(p) { return moveFraction(m, p); }
    var counts = { moved: 0, kept: 0 };
    function moveLoc(obj) {
      if (!obj || !obj.loc || obj.loc.img !== fromId) return;
      var p = xf(obj.loc);
      if (!p) { counts.kept++; return; }
      obj.loc = { img: toId, x: p.x, y: p.y };
      counts.moved++;
    }
    (d.log || []).forEach(moveLoc);
    (d.assets || []).forEach(moveLoc);
    (d.pois || []).forEach(moveLoc);
    (d.routes || []).forEach(function(r) {
      if (!r || r.imageId !== fromId) return;
      var pts = (r.points || []).map(xf);
      if (pts.some(function(p) { return !p; })) { counts.kept++; return; }
      r.points = pts;
      r.imageId = toId;
      counts.moved++;
    });
    return counts;
  }

  // ── GPS: an image's reference points and an entry's reading ──
  // The maths on them is in geo.js, which this file can't depend on because it
  // loads first.

  var MAX_GEO_POINTS = 8;

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function isLatLon(lat, lon) {
    return isNum(lat) && isNum(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  }
  function isAccuracy(v) { return isNum(v) && v >= 0; }
  function isGeoPoint(p) {
    return !!p && isNum(p.x) && isNum(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 && isLatLon(p.lat, p.lon);
  }

  // Why reference points can't be stored, or ''.
  function geoError(body) {
    if (!Array.isArray(body.points)) return 'Reference points must be a list.';
    if (!body.points.length) return ''; // clears them
    if (body.points.length > MAX_GEO_POINTS) return 'An image can have at most ' + MAX_GEO_POINTS + ' reference points.';
    if (!isNum(body.aspect) || body.aspect <= 0) return 'Reference points need the image\'s aspect: its width divided by its height.';
    for (var i = 0; i < body.points.length; i++) {
      var p = body.points[i], which = 'Reference point ' + (i + 1);
      if (!isGeoPoint(p)) return which + ' needs a spot on the image and valid coordinates.';
      if (p.acc !== undefined && p.acc !== null && !isAccuracy(p.acc)) return which + ' has an invalid accuracy.';
      if (p.source !== undefined && p.source !== 'gps' && p.source !== 'typed') return which + ' has an unknown source.';
    }
    return '';
  }

  // The stored form of points that passed geoError.
  function geoPoints(points, now) {
    var used = {};
    return points.map(function(p) {
      var id = p.id === undefined || p.id === null ? '' : String(p.id);
      if (!id || used['#' + id]) {
        id = newId(points.concat(Object.keys(used).map(function(k) { return { id: k.slice(1) }; })));
      }
      used['#' + id] = true;
      return {
        id: id, x: p.x, y: p.y, lat: p.lat, lon: p.lon,
        acc: isAccuracy(p.acc) ? p.acc : null,
        source: p.source || 'typed',
        at: typeof p.at === 'string' && p.at ? p.at : now
      };
    });
  }

  // The reference points of a replaced image moved onto the new one, or null
  // when fewer than two land on it. Same as carry() in geo.js; keep in step.
  function carryGeo(geo, m, aspect) {
    if (!geo || !isNum(aspect) || aspect <= 0) return null;
    if (!Array.isArray(m) || m.length !== 6 || !m.every(isNum)) return null;
    var points = [];
    geo.points.filter(isGeoPoint).forEach(function(p) {
      var to = moveFraction(m, p);
      if (to) points.push(Object.assign({}, p, to));
    });
    return points.length < 2 ? null : { aspect: aspect, points: points };
  }

  // An entry's raw GPS reading: tidied, or removed when null or unusable.
  function cleanEntryGps(entry) {
    var g = entry.gps;
    if (g === undefined) return;
    if (!g || !isLatLon(g.lat, g.lon)) { delete entry.gps; return; }
    entry.gps = {
      lat: g.lat, lon: g.lon,
      acc: isAccuracy(g.acc) ? g.acc : null,
      at: typeof g.at === 'string' && g.at ? g.at : null
    };
  }

  // Until the report editor's field paths were fixed, everything edited in
  // Part IV of an annual report was stored under an empty-string key
  // (report['']) — while new reports are seeded, and the PDF prints, from the
  // report's top level. Fold those edits into the top level: any value the
  // user actually set wins; untouched blanks don't erase what was there.
  function hoistReportEdits(r) {
    var stray = r && r[''];
    if (!stray || typeof stray !== 'object' || Array.isArray(stray)) return;
    Object.keys(stray).forEach(function(section) {
      if (section === '__proto__' || section === 'constructor' || section === 'prototype') return;
      var from = stray[section];
      if (!from || typeof from !== 'object' || Array.isArray(from)) return;
      if (!r[section] || typeof r[section] !== 'object' || Array.isArray(r[section])) r[section] = {};
      Object.keys(from).forEach(function(k) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
        var v = from[k];
        var isSet = Array.isArray(v) ? v.length > 0 : (v !== '' && v !== false && v != null);
        if (isSet) r[section][k] = v;
      });
    });
    delete r[''];
  }

  function migrateData(d) {
    if (!d.log) d.log = [];
    if (!d.propertyImages) d.propertyImages = [];
    d.propertyImages.forEach(function(img) {
      if (img && img.geo !== undefined && !(img.geo && Array.isArray(img.geo.points))) delete img.geo;
    });
    if (!d.routes) d.routes = [];
    if (!d.settings) d.settings = {};
    if (!d.settings.photoQuality) d.settings.photoQuality = 'balanced';
    if (!d.bucks) d.bucks = [];
    if (!d.censusCampaigns) d.censusCampaigns = [];
    if (!d.assets) d.assets = [];
    if (!d.pois) d.pois = [];
    if (!d.reminders) d.reminders = [];
    if (!d.customEvents) d.customEvents = [];
    if (!Array.isArray(d.targets)) d.targets = [];
    d.targets = d.targets.filter(function(t) { return t && typeof t === 'object' && !Array.isArray(t); });
    if (!d.reportsMeta) d.reportsMeta = {};
    Object.keys(d.reports || {}).forEach(function(y) { hoistReportEdits(d.reports[y]); });
    d.log.forEach(function(e) {
      if (!e) return;
      if (e.type === 'Activity') migrateActivityEntry(e);
      // Fold any leftover generic fields onto practice-typed entries (covers
      // entries created by the interim single-shared-form version too).
      if (window.PRACTICE_FIELDS[e.type]) foldGenericPracticeFields(e);
    });
    return d;
  }

  function loadData() {
    return kvGet('data').then(function(d) {
      if (!d) {
        d = defaultData();
        return kvSet('data', d).then(function() { return migrateData(d); });
      }
      return migrateData(d);
    });
  }

  function saveData(d) {
    // Change stamp used by google-sync.js to detect local edits between syncs.
    d.lastModifiedAt = new Date().toISOString();
    return kvSet('data', d).then(function(r) {
      // Lets google-sync.js debounce an auto-sync after edits settle.
      try { window.dispatchEvent(new CustomEvent('wm-data-changed')); } catch (e) {}
      return r;
    });
  }

  // ── Helpers ──

  function mimeFromName(name) {
    var ext = String(name).split('.').pop().toLowerCase();
    // Raster formats only — no svg. SVG can carry scripts, and these files
    // round-trip through user-importable backups, so a crafted backup must
    // never produce a record the service worker serves as image/svg+xml.
    var map = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
    return map[ext] || 'image/jpeg';
  }

  function stripDataUrl(s) {
    return String(s || '').replace(/^data:[^,]*,/, '');
  }

  function json(body, status) {
    return new Response(JSON.stringify(body), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  function parseBody(init) {
    try { return init && init.body ? JSON.parse(init.body) : {}; }
    catch (e) { return {}; }
  }

  // Delete an entry's photo files + thumbnails
  function deleteEntryPhotos(entry) {
    var ops = [];
    (entry && entry.photos || []).forEach(function(f) {
      ops.push(fileDelete('/photos/' + f));
      ops.push(fileDelete('/photos/thumb-' + f));
    });
    return Promise.all(ops);
  }

  // Collect all files under a prefix as { filename: b64 }
  function collectFiles(prefix) {
    return fileKeys().then(function(keys) {
      var mine = (keys || []).filter(function(k) { return k.indexOf(prefix) === 0; });
      return Promise.all(mine.map(function(k) { return fileGet(k); })).then(function(vals) {
        var out = {};
        mine.forEach(function(k, i) {
          if (vals[i]) out[k.slice(prefix.length)] = vals[i].b64;
        });
        return out;
      });
    });
  }

  function clearFilesUnder(prefix) {
    return fileKeys().then(function(keys) {
      return Promise.all((keys || []).filter(function(k) { return k.indexOf(prefix) === 0; })
        .map(function(k) { return fileDelete(k); }));
    });
  }

  // After a restore: delete stored files under `prefix` that the restored
  // backup doesn't contain (same key rule as writeFilesUnder).
  function removeFilesNotIn(prefix, map) {
    var keep = {};
    Object.keys(map || {}).forEach(function(f) { keep[prefix + f.replace(/[\\/]/g, '')] = true; });
    return fileKeys().then(function(keys) {
      return Promise.all((keys || []).filter(function(k) { return k.indexOf(prefix) === 0 && !keep[k]; })
        .map(function(k) { return fileDelete(k); }));
    });
  }

  // Why a backup can't be imported, or '' when its structure is sound. Checked
  // before an import touches anything.
  function archiveShapeError(archive) {
    function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
    var d = archive.data;
    if (!isObj(d)) return 'it has no data section.';
    var lists = ['log', 'propertyImages', 'routes', 'bucks', 'censusCampaigns', 'assets', 'pois', 'reminders', 'customEvents', 'targets'];
    for (var i = 0; i < lists.length; i++) {
      if (d[lists[i]] !== undefined && !Array.isArray(d[lists[i]])) return 'its "' + lists[i] + '" section is not a list.';
    }
    var objs = ['plan', 'activities', 'reports', 'reportsMeta', 'settings'];
    for (var k = 0; k < objs.length; k++) {
      if (d[objs[k]] !== undefined && !isObj(d[objs[k]])) return 'its "' + objs[k] + '" section is malformed.';
    }
    if ((d.log || []).some(function(e) { return !isObj(e); })) return 'its activity log contains an invalid entry.';
    var files = archive.files;
    if (files !== undefined && !isObj(files)) return 'its files section is malformed.';
    var groups = ['photos', 'property-images'];
    for (var g = 0; g < groups.length; g++) {
      var m = (files || {})[groups[g]];
      if (m === undefined) continue;
      if (!isObj(m)) return 'its ' + groups[g] + ' section is malformed.';
      var names = Object.keys(m);
      for (var n = 0; n < names.length; n++) {
        if (typeof m[names[n]] !== 'string') return 'one of its images is not stored correctly.';
      }
    }
    return '';
  }

  function writeFilesUnder(prefix, map, skipExisting) {
    if (!map) return Promise.resolve();
    var names = Object.keys(map);
    return fileKeys().then(function(keys) {
      var existing = {};
      (keys || []).forEach(function(k) { existing[k] = true; });
      return Promise.all(names.map(function(f) {
        var key = prefix + f.replace(/[\\/]/g, ''); // no path tricks
        if (skipExisting && existing[key]) return Promise.resolve();
        // Thumbnails are always JPEG bytes, whatever extension they inherit
        // from the original (same as on upload)
        return filePut(key, map[f], /^thumb-/.test(f) ? 'image/jpeg' : mimeFromName(f));
      }));
    });
  }

  // Record ids are millisecond timestamps (kept as-is: existing data, deep
  // links and sync all carry them). Two records created in the same
  // millisecond used to get the same id; bump until it is free in its list.
  function newId(list) {
    var n = Date.now();
    var taken = {};
    (list || []).forEach(function(x) { if (x && x.id != null) taken[x.id] = true; });
    while (taken[String(n)]) n++;
    return String(n);
  }

  // ── API implementation (mirrors the old server routes) ──

  var CAMPAIGN_KEYS = ['year', 'name', 'species', 'surveyType', 'routeId', 'routeMiles',
    'interval', 'readings', 'visibleAcresOverride', 'propertyAcres', 'targetCounts',
    'windowStart', 'windowEnd', 'targetAcresPerDeer', 'observers', 'light', 'notes'];

  // What an edit to a plan target may change (not its id or `since`).
  var TARGET_KEYS = ['practice', 'label', 'amount', 'unit', 'entryType', 'surveyType',
    'windowStart', 'windowEnd'];
  // Same names as PRACTICES in practices.js, which this file can't depend on
  // because it loads first; keep the two in step.
  var TARGET_PRACTICES = ['Habitat Control', 'Erosion Control', 'Predator Control',
    'Census', 'Supplemental Water', 'Supplemental Food', 'Supplemental Shelter'];
  var TARGET_UNITS = ['entries', 'acres', 'months'];

  // Copy a request's target fields onto `target`; all but the amount are text.
  function applyTargetFields(target, body) {
    TARGET_KEYS.forEach(function(k) {
      if (body[k] === undefined) return;
      target[k] = k === 'amount' ? body[k] : String(body[k] === null ? '' : body[k]).trim();
    });
    return target;
  }

  // Why a target can't be stored, or ''. Only what would break the data; the
  // finer rules the form applies are Targets.validate() in targets.js.
  function targetError(t) {
    function isMonthDay(v) {
      var md = /^(\d{2})-(\d{2})$/.exec(v);
      return !!md && +md[1] >= 1 && +md[1] <= 12 && +md[2] >= 1 &&
        +md[2] <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][md[1] - 1];
    }
    if (TARGET_PRACTICES.indexOf(t.practice) === -1) return 'A target needs one of the seven practices.';
    if (!t.label) return 'A target needs a label.';
    if (typeof t.amount !== 'number' || !isFinite(t.amount) || t.amount <= 0) return 'A target needs an amount greater than zero.';
    if (TARGET_UNITS.indexOf(t.unit) === -1) return 'A target needs a unit: entries, acres or months.';
    if ((t.windowStart || t.windowEnd) &&
        (!isMonthDay(t.windowStart) || !isMonthDay(t.windowEnd) || t.windowStart > t.windowEnd)) {
      return 'A target window needs a start and an end as MM-DD, with the start first.';
    }
    return '';
  }

  async function handleApi(method, pathname, init) {
    var data = await loadData();
    var body = parseBody(init);
    var m;
    var now = new Date().toISOString();

    // The plan editor saves only its own two sections. POST /api/data used to
    // replace the whole blob with the request body, so a page holding a copy
    // loaded earlier (another tab, or before a sync) silently erased log
    // entries, reports, etc. added since. It is kept as an alias for a plan
    // save so an older cached plan page can't do that either.
    if ((pathname === '/api/plan' || pathname === '/api/data') && method === 'POST') {
      if (!body.plan || typeof body.plan !== 'object') return json({ error: 'plan required' }, 400);
      data.plan = body.plan;
      if (body.activities && typeof body.activities === 'object') data.activities = body.activities;
      data.planUpdatedAt = now;
      await saveData(data);
      return json({ ok: true });
    }

    if (pathname === '/api/data' && method === 'GET') return json(data);

    if (pathname === '/api/years' && method === 'GET') {
      return json({
        planUpdatedAt: data.planUpdatedAt || null,
        years: Object.keys(data.reports || {}).sort().reverse().map(function(y) {
          return { year: y, updatedAt: (data.reportsMeta[y] || {}).updatedAt || null };
        })
      });
    }

    if ((m = pathname.match(/^\/api\/reports\/([^/]+)$/))) {
      var ry = m[1];
      if (method === 'POST') {
        if (!data.reports) data.reports = {};
        data.reports[ry] = body;
        data.reportsMeta[ry] = { updatedAt: now };
        await saveData(data);
        return json({ ok: true });
      }
      if (method === 'DELETE') {
        if (!data.reports || !data.reports[ry]) return json({ error: 'Report not found' }, 404);
        delete data.reports[ry];
        delete data.reportsMeta[ry];
        await saveData(data);
        return json({ ok: true });
      }
    }

    if (pathname === '/api/log') {
      if (method === 'GET') return json(data.log || []);
      if (method === 'POST') {
        body.id = newId(data.log);
        cleanEntryGps(body);
        data.log.push(body);
        await saveData(data);
        return json(body);
      }
    }

    if ((m = pathname.match(/^\/api\/log\/([^/]+)$/))) {
      var lid = m[1];
      if (method === 'PUT') {
        var idx = data.log.findIndex(function(e) { return e.id === lid; });
        if (idx === -1) return json({ error: 'Entry not found' }, 404);
        body.id = lid;
        cleanEntryGps(body);
        data.log[idx] = body;
        await saveData(data);
        return json(body);
      }
      if (method === 'DELETE') {
        var entry = data.log.find(function(e) { return e.id === lid; });
        await deleteEntryPhotos(entry);
        data.log = data.log.filter(function(e) { return e.id !== lid; });
        await saveData(data);
        return json({ ok: true });
      }
    }

    if (pathname === '/api/photos' && method === 'POST') {
      var origName = body.filename || 'photo.jpg';
      var ext = origName.split('.').pop().toLowerCase() || 'jpg';
      var pid = Date.now() + '-' + Math.random().toString(36).slice(2) + '.' + ext;
      await filePut('/photos/' + pid, stripDataUrl(body.dataUrl), mimeFromName(pid));
      if (body.thumbUrl) {
        await filePut('/photos/thumb-' + pid, stripDataUrl(body.thumbUrl), 'image/jpeg');
      }
      return json({ ok: true, filename: pid });
    }

    if ((m = pathname.match(/^\/api\/photos\/([^/]+)$/)) && method === 'DELETE') {
      var pf = decodeURIComponent(m[1]);
      await fileDelete('/photos/' + pf);
      await fileDelete('/photos/thumb-' + pf);
      return json({ ok: true });
    }

    if (pathname === '/api/property-images') {
      if (method === 'GET') {
        return json({ images: data.propertyImages, currentId: data.currentPropertyImageId || null });
      }
      if (method === 'POST') {
        var iname = body.filename || 'property.jpg';
        var iext = iname.split('.').pop().toLowerCase() || 'jpg';
        var iid = Date.now() + '-' + Math.random().toString(36).slice(2);
        var ifn = iid + '.' + iext;
        await filePut('/property-images/' + ifn, stripDataUrl(body.dataUrl), mimeFromName(ifn));
        if (body.thumbUrl) {
          await filePut('/property-images/thumb-' + ifn, stripDataUrl(body.thumbUrl), 'image/jpeg');
        }
        var newImg = { id: iid, filename: ifn, name: iname, uploadedAt: now };
        var fromImg = body.realign && data.propertyImages.find(function(i) { return i.id === body.realign.fromId; });
        var carried = fromImg ? carryGeo(fromImg.geo, body.realign.m, body.aspect) : null;
        if (carried) newImg.geo = carried;
        data.propertyImages.push(newImg);
        data.currentPropertyImageId = iid;
        var moved = body.realign ? realignLocations(data, body.realign, iid) : null;
        await saveData(data);
        return json({ ok: true, id: iid, filename: ifn, moved: moved, geoCarried: carried ? carried.points.length : 0 });
      }
    }

    if ((m = pathname.match(/^\/api\/property-images\/([^/]+)\/geo$/)) && method === 'PUT') {
      var geoImg = data.propertyImages.find(function(i) { return i.id === m[1]; });
      if (!geoImg) return json({ error: 'Image not found' }, 404);
      var badGeo = geoError(body);
      if (badGeo) return json({ error: badGeo }, 400);
      if (body.points.length) geoImg.geo = { aspect: body.aspect, points: geoPoints(body.points, now) };
      else delete geoImg.geo;
      await saveData(data);
      return json({ ok: true, geo: geoImg.geo || null });
    }

    if ((m = pathname.match(/^\/api\/property-images\/([^/]+)\/activate$/)) && method === 'POST') {
      var img = data.propertyImages.find(function(i) { return i.id === m[1]; });
      if (!img) return json({ error: 'Image not found' }, 404);
      data.currentPropertyImageId = img.id;
      await saveData(data);
      return json({ ok: true });
    }

    if (pathname === '/api/routes') {
      if (method === 'GET') return json(data.routes);
      if (method === 'POST') {
        var route = {
          id: newId(data.routes),
          name: body.name || 'Unnamed Route',
          imageId: body.imageId || null,
          points: body.points || [],
          createdAt: now
        };
        data.routes.push(route);
        await saveData(data);
        return json(route);
      }
    }

    if ((m = pathname.match(/^\/api\/routes\/([^/]+)$/))) {
      var rid = m[1];
      if (method === 'PUT') {
        var r = data.routes.find(function(x) { return x.id === rid; });
        if (!r) return json({ error: 'Route not found' }, 404);
        if (body.name !== undefined) r.name = body.name;
        if (body.points !== undefined) r.points = body.points;
        await saveData(data);
        return json(r);
      }
      if (method === 'DELETE') {
        data.routes = data.routes.filter(function(x) { return x.id !== rid; });
        await saveData(data);
        return json({ ok: true });
      }
    }

    if (pathname === '/api/bucks') {
      if (method === 'GET') return json(data.bucks);
      if (method === 'POST') {
        var buck = {
          id: newId(data.bucks),
          name: body.name || 'Unnamed Buck',
          notes: body.notes || '',
          birthYear: body.birthYear || '',
          status: 'Watching',
          createdAt: now
        };
        data.bucks.push(buck);
        await saveData(data);
        return json(buck);
      }
    }

    if ((m = pathname.match(/^\/api\/bucks\/([^/]+)$/))) {
      var bid = m[1];
      if (method === 'PUT') {
        var b = data.bucks.find(function(x) { return x.id === bid; });
        if (!b) return json({ error: 'Buck not found' }, 404);
        ['name', 'notes', 'status', 'birthYear'].forEach(function(k) {
          if (body[k] !== undefined) b[k] = body[k];
        });
        await saveData(data);
        return json(b);
      }
      if (method === 'DELETE') {
        data.bucks = data.bucks.filter(function(x) { return x.id !== bid; });
        data.log.forEach(function(e) {
          if (e['hv-buckId'] === bid) e['hv-buckId'] = '';
          if (e['si-buckId'] === bid) e['si-buckId'] = '';
        });
        await saveData(data);
        return json({ ok: true });
      }
    }

    // Census campaigns: one year's survey setup (route, visibility readings,
    // property acres, survey window), entered once. Census log entries link
    // to a campaign via ce-campaignId and roll up on the /census page.
    if (pathname === '/api/census-campaigns') {
      if (method === 'GET') return json(data.censusCampaigns);
      if (method === 'POST') {
        var camp = { id: newId(data.censusCampaigns), createdAt: now, updatedAt: now };
        CAMPAIGN_KEYS.forEach(function(k) { if (body[k] !== undefined) camp[k] = body[k]; });
        if (!camp.name) camp.name = (camp.year || '') + ' Census';
        data.censusCampaigns.push(camp);
        await saveData(data);
        return json(camp);
      }
    }

    if ((m = pathname.match(/^\/api\/census-campaigns\/([^/]+)$/))) {
      var cid = m[1];
      if (method === 'PUT') {
        var c = data.censusCampaigns.find(function(x) { return x.id === cid; });
        if (!c) return json({ error: 'Campaign not found' }, 404);
        CAMPAIGN_KEYS.forEach(function(k) { if (body[k] !== undefined) c[k] = body[k]; });
        c.updatedAt = now;
        await saveData(data);
        return json(c);
      }
      if (method === 'DELETE') {
        data.censusCampaigns = data.censusCampaigns.filter(function(x) { return x.id !== cid; });
        // Keep the counts in the log, just unlinked
        data.log.forEach(function(e) {
          if (e['ce-campaignId'] === cid) e['ce-campaignId'] = '';
        });
        await saveData(data);
        return json({ ok: true });
      }
    }

    if (pathname === '/api/assets') {
      if (method === 'GET') return json(data.assets);
      if (method === 'POST') {
        var asset = {
          id: newId(data.assets),
          name: body.name || 'Unnamed Asset',
          category: body.category || 'Other',
          location: body.location || '',
          loc: body.loc || null,
          acquired: body.acquired || '',
          notes: body.notes || '',
          status: 'Active',
          createdAt: now
        };
        data.assets.push(asset);
        await saveData(data);
        return json(asset);
      }
    }

    if ((m = pathname.match(/^\/api\/assets\/([^/]+)$/))) {
      var aid = m[1];
      if (method === 'PUT') {
        var asset2 = data.assets.find(function(x) { return x.id === aid; });
        if (!asset2) return json({ error: 'Asset not found' }, 404);
        ['name', 'category', 'location', 'loc', 'acquired', 'notes', 'status'].forEach(function(k) {
          if (body[k] !== undefined) asset2[k] = body[k];
        });
        await saveData(data);
        return json(asset2);
      }
      if (method === 'DELETE') {
        data.assets = data.assets.filter(function(x) { return x.id !== aid; });
        data.reminders = data.reminders.filter(function(x) { return x.assetId !== aid; });
        data.log.forEach(function(e) {
          if (e['ma-assetId'] === aid) e['ma-assetId'] = '';
        });
        await saveData(data);
        return json({ ok: true });
      }
    }

    // Points of interest: named, reusable spots on the property map that an
    // entry can use as its location. Entries keep a copy of the POI's loc
    // (plus poiId) so every view that reads e.loc keeps working; moving a POI
    // moves its linked entries, deleting one leaves them at its last spot.
    if (pathname === '/api/pois') {
      if (method === 'GET') return json(data.pois);
      if (method === 'POST') {
        var poi = {
          id: newId(data.pois),
          name: body.name || 'Unnamed Point',
          notes: body.notes || '',
          loc: body.loc || null,
          createdAt: now
        };
        data.pois.push(poi);
        await saveData(data);
        return json(poi);
      }
    }

    if ((m = pathname.match(/^\/api\/pois\/([^/]+)$/))) {
      var poiId = m[1];
      if (method === 'PUT') {
        var poi2 = data.pois.find(function(x) { return x.id === poiId; });
        if (!poi2) return json({ error: 'Point of interest not found' }, 404);
        ['name', 'notes', 'loc'].forEach(function(k) {
          if (body[k] !== undefined) poi2[k] = body[k];
        });
        if (body.loc !== undefined) {
          data.log.forEach(function(e) {
            if (e && e.poiId === poiId) e.loc = poi2.loc ? { img: poi2.loc.img, x: poi2.loc.x, y: poi2.loc.y } : null;
          });
        }
        await saveData(data);
        return json(poi2);
      }
      if (method === 'DELETE') {
        data.pois = data.pois.filter(function(x) { return x.id !== poiId; });
        data.log.forEach(function(e) {
          if (e && e.poiId === poiId) e.poiId = '';
        });
        await saveData(data);
        return json({ ok: true });
      }
    }

    if (pathname === '/api/reminders') {
      if (method === 'GET') return json(data.reminders);
      if (method === 'POST') {
        var rem = {
          id: newId(data.reminders),
          text: body.text || 'Reminder',
          date: body.date || '',
          assetId: body.assetId || '',
          createdAt: now
        };
        data.reminders.push(rem);
        await saveData(data);
        return json(rem);
      }
    }

    if ((m = pathname.match(/^\/api\/reminders\/([^/]+)$/))) {
      var remId = m[1];
      if (method === 'PUT') {
        var rem2 = data.reminders.find(function(x) { return x.id === remId; });
        if (!rem2) return json({ error: 'Reminder not found' }, 404);
        ['text', 'date', 'assetId'].forEach(function(k) {
          if (body[k] !== undefined) rem2[k] = body[k];
        });
        await saveData(data);
        return json(rem2);
      }
      if (method === 'DELETE') {
        data.reminders = data.reminders.filter(function(x) { return x.id !== remId; });
        await saveData(data);
        return json({ ok: true });
      }
    }

    // Plan targets: the owner's yearly commitments, in force from `since` on.
    // Progress toward them is worked out in targets.js, never stored.
    if (pathname === '/api/targets') {
      if (method === 'GET') return json(data.targets);
      if (method === 'POST') {
        var tgt = applyTargetFields({
          id: newId(data.targets), practice: '', label: '', amount: 0, unit: '',
          entryType: '', surveyType: '', windowStart: '', windowEnd: '',
          since: /^[1-9]\d{3}$/.test(String(body.since)) ? Number(body.since) : new Date().getFullYear(),
          createdAt: now, updatedAt: now
        }, body);
        var tgtError = targetError(tgt);
        if (tgtError) return json({ error: tgtError }, 400);
        data.targets.push(tgt);
        await saveData(data);
        return json(tgt);
      }
    }

    if ((m = pathname.match(/^\/api\/targets\/([^/]+)$/))) {
      var tgtId = m[1];
      if (method === 'PUT') {
        var tgt2 = data.targets.find(function(x) { return x.id === tgtId; });
        if (!tgt2) return json({ error: 'Target not found' }, 404);
        applyTargetFields(tgt2, body);
        var tgt2Error = targetError(tgt2);
        if (tgt2Error) return json({ error: tgt2Error }, 400); // tgt2 is this call's own copy; nothing is saved
        tgt2.updatedAt = now;
        await saveData(data);
        return json(tgt2);
      }
      if (method === 'DELETE') {
        data.targets = data.targets.filter(function(x) { return x.id !== tgtId; });
        await saveData(data);
        return json({ ok: true });
      }
    }

    if (pathname === '/api/custom-events') {
      if (method === 'GET') return json(data.customEvents);
      if (method === 'POST') {
        var cev = {
          id: newId(data.customEvents),
          name: body.name || 'Event',
          date: body.date || '',
          endDate: body.endDate || '',
          annual: !!body.annual,
          details: body.details || '',
          createdAt: now
        };
        data.customEvents.push(cev);
        await saveData(data);
        return json(cev);
      }
    }

    if ((m = pathname.match(/^\/api\/custom-events\/([^/]+)$/))) {
      var cevId = m[1];
      if (method === 'PUT') {
        var cev2 = data.customEvents.find(function(x) { return x.id === cevId; });
        if (!cev2) return json({ error: 'Event not found' }, 404);
        ['name', 'date', 'endDate', 'annual', 'details'].forEach(function(k) {
          if (body[k] !== undefined) cev2[k] = body[k];
        });
        await saveData(data);
        return json(cev2);
      }
      if (method === 'DELETE') {
        data.customEvents = data.customEvents.filter(function(x) { return x.id !== cevId; });
        await saveData(data);
        return json({ ok: true });
      }
    }

    if (pathname === '/api/settings') {
      if (method === 'GET') return json(data.settings);
      if (method === 'POST') {
        Object.keys(body).forEach(function(k) { data.settings[k] = body[k]; });
        await saveData(data);
        return json(data.settings);
      }
    }

    if (pathname === '/api/calendar') {
      if (method === 'GET') return json(data.calendar || null);
      if (method === 'POST') {
        var cal = body;
        if (!cal || !cal.meta || !cal.meta.season_year || !Array.isArray(cal.groups)) {
          return json({ error: 'Not a valid wildlife calendar file — expected meta.season_year and a groups array.' }, 400);
        }
        for (var ci = 0; ci < cal.groups.length; ci++) {
          if (!cal.groups[ci].group || !Array.isArray(cal.groups[ci].events)) {
            return json({ error: 'Not a valid wildlife calendar file — every group needs a name and an events array.' }, 400);
          }
        }
        cal._importedAt = now; // staleness warnings key off this
        data.calendar = cal;
        await saveData(data);
        return json({ ok: true });
      }
      if (method === 'DELETE') {
        delete data.calendar;
        await saveData(data);
        return json({ ok: true });
      }
    }

    if (pathname === '/api/rainfall') {
      if (method === 'GET') return json(data.rainfallHistory || null);
      if (method === 'POST') {
        var rh = body;
        if (!rh || rh.format !== 'wildlife-rainfall-history' || !Array.isArray(rh.monthly)) {
          return json({ error: 'Not a rainfall history file — expected format "wildlife-rainfall-history" and a monthly array.' }, 400);
        }
        for (var ri = 0; ri < rh.monthly.length; ri++) {
          var row = rh.monthly[ri];
          if (!row || typeof row.year !== 'number' || typeof row.month !== 'number' ||
              row.month < 1 || row.month > 12 || typeof row.inches !== 'number' || row.inches < 0) {
            return json({ error: 'Invalid monthly row #' + (ri + 1) + ' — each needs numeric year, month (1-12), and inches.' }, 400);
          }
        }
        rh._importedAt = now;
        data.rainfallHistory = rh;
        await saveData(data);
        return json({ ok: true });
      }
      if (method === 'DELETE') {
        delete data.rainfallHistory;
        await saveData(data);
        return json({ ok: true });
      }
    }

    if (pathname === '/api/export' && method === 'GET') {
      var photos = await collectFiles('/photos/');
      var propImgs = await collectFiles('/property-images/');
      return json({
        format: EXPORT_FORMAT,
        version: EXPORT_VERSION,
        exportedAt: now,
        data: data,
        files: { photos: photos, 'property-images': propImgs }
      });
    }

    if (pathname === '/api/import' && method === 'POST') {
      var archive = body.archive;
      var mode = body.mode;
      if (!archive || archive.format !== EXPORT_FORMAT) {
        return json({ error: 'Not a Wildlife Management Tool export file.' }, 400);
      }
      if (SUPPORTED_IMPORT_VERSIONS.indexOf(archive.version) === -1) {
        return json({ error: 'Unsupported export version ' + archive.version + '. This app supports: ' + SUPPORTED_IMPORT_VERSIONS.join(', ') + '.' }, 400);
      }
      var files = archive.files || {};
      var summary = { log: 0, reports: 0, propertyImages: 0, routes: 0 };
      var shapeError = archiveShapeError(archive);
      if (shapeError) return json({ error: 'This backup file is damaged — ' + shapeError + ' Nothing was changed.' }, 400);

      if (mode === 'replace') {
        // Order matters: everything that can fail happens before anything is
        // deleted. Prepare the data, write the backup's images, save — and
        // only then remove the images the backup doesn't have. A bad file or
        // a full disk part-way through leaves the current data intact.
        var nd = migrateData(JSON.parse(JSON.stringify(archive.data)));
        var blank = defaultData();
        if (!nd.plan || typeof nd.plan !== 'object') nd.plan = blank.plan;
        if (!nd.activities || typeof nd.activities !== 'object') nd.activities = blank.activities;
        if (!nd.reports || typeof nd.reports !== 'object') nd.reports = {};
        await writeFilesUnder('/photos/', files.photos, false);
        await writeFilesUnder('/property-images/', files['property-images'], false);
        await saveData(nd);
        await removeFilesNotIn('/photos/', files.photos);
        await removeFilesNotIn('/property-images/', files['property-images']);
        summary.log = (nd.log || []).length;
        summary.reports = Object.keys(nd.reports || {}).length;
        summary.propertyImages = (nd.propertyImages || []).length;
        summary.routes = (nd.routes || []).length;
      } else {
        var inc = archive.data || {};
        (inc.log || []).forEach(function(e) {
          if (data.log.some(function(x) { return x.id === e.id; })) return;
          data.log.push(e);
          summary.log++;
        });
        if (!data.reports) data.reports = {};
        Object.keys(inc.reports || {}).forEach(function(y) {
          if (!data.reports[y]) {
            data.reports[y] = inc.reports[y];
            if (inc.reportsMeta && inc.reportsMeta[y]) data.reportsMeta[y] = inc.reportsMeta[y];
            summary.reports++;
          }
        });
        (inc.propertyImages || []).forEach(function(img2) {
          if (!data.propertyImages.some(function(x) { return x.id === img2.id; })) {
            data.propertyImages.push(img2);
            summary.propertyImages++;
          }
        });
        if (!data.currentPropertyImageId && inc.currentPropertyImageId) {
          data.currentPropertyImageId = inc.currentPropertyImageId;
        }
        (inc.routes || []).forEach(function(r2) {
          if (!data.routes.some(function(x) { return x.id === r2.id; })) {
            data.routes.push(r2);
            summary.routes++;
          }
        });
        (inc.bucks || []).forEach(function(b2) {
          if (!data.bucks.some(function(x) { return x.id === b2.id; })) data.bucks.push(b2);
        });
        (inc.censusCampaigns || []).forEach(function(c3) {
          if (!data.censusCampaigns.some(function(x) { return x.id === c3.id; })) data.censusCampaigns.push(c3);
        });
        (inc.assets || []).forEach(function(a2) {
          if (!data.assets.some(function(x) { return x.id === a2.id; })) data.assets.push(a2);
        });
        (inc.pois || []).forEach(function(p3) {
          if (!data.pois.some(function(x) { return x.id === p3.id; })) data.pois.push(p3);
        });
        (inc.reminders || []).forEach(function(r3) {
          if (!data.reminders.some(function(x) { return x.id === r3.id; })) data.reminders.push(r3);
        });
        (inc.customEvents || []).forEach(function(c2) {
          if (!data.customEvents.some(function(x) { return x.id === c2.id; })) data.customEvents.push(c2);
        });
        (inc.targets || []).forEach(function(t2) { // absent from backups made before targets existed
          if (t2 && !data.targets.some(function(x) { return x.id === t2.id; })) data.targets.push(t2);
        });
        await saveData(data);
        await writeFilesUnder('/photos/', files.photos, true);
        await writeFilesUnder('/property-images/', files['property-images'], true);
      }
      return json({ ok: true, mode: mode, summary: summary });
    }

    if (pathname === '/api/clear-data' && method === 'POST') {
      await clearStore('kv');
      await clearStore('files');
      return json({ ok: true });
    }

    return json({ error: 'Unknown endpoint ' + method + ' ' + pathname }, 404);
  }

  // ── Qualifying-practice event types (shared by every page) ──

  // Single source of truth for the five qualifying-practice event types that
  // were split out of the old generic "Activity" type. Each has its own set
  // of fields that make sense for that practice. The activity log renders its
  // entry form from this, and the log/report/print/map views read summaries
  // and roll-ups from it, so the shape only has to be defined once.
  window.PRACTICE_FIELDS = {
    'Habitat Control': [
      { id: 'hc-method', label: 'Method', type: 'select', options: ['Prescribed Burning','Brush Management','Native Grass / Forb Planting','Mowing / Shredding','Disking','Herbicide / Chemical','Riparian / Wetland Enhancement','Wildlife-friendly Fencing','Other'] },
      { id: 'hc-area', label: 'Area / Pasture', type: 'text' },
      { id: 'hc-acres', label: 'Acres Treated', type: 'number' },
      { id: 'hc-notes', label: 'Notes', type: 'textarea' }
    ],
    'Erosion Control': [
      { id: 'ec-method', label: 'Method', type: 'select', options: ['Reseeding / Revegetation','Gully Shaping & Repair','Check Dams (rock / brush)','Terracing / Contour','Pond / Tank Construction','Streamside / Riparian Protection','Water Diversion','Other'] },
      { id: 'ec-location', label: 'Location / Site', type: 'text' },
      { id: 'ec-acres', label: 'Acres Stabilized', type: 'number' },
      { id: 'ec-notes', label: 'Notes', type: 'textarea' }
    ],
    'Supplemental Water': [
      { id: 'sw-source', label: 'Water Source', type: 'select', options: ['Trough','Wildlife Guzzler','Pond / Tank','Spring Development','Well / Windmill','Marsh / Wetland','Other'] },
      { id: 'sw-action', label: 'Action', type: 'select', options: ['Installed','Maintained / Cleaned','Filled / Refilled','Repaired'] },
      { id: 'sw-count', label: 'Number of Sources', type: 'number' },
      { id: 'sw-notes', label: 'Notes', type: 'textarea' }
    ],
    'Supplemental Food': [
      { id: 'sf-type', label: 'Food Type', type: 'select', options: ['Protein Feeder','Corn / Grain Feeder','Food Plot','Mineral Station','Hay / Forage','Other'] },
      { id: 'sf-count', label: 'Feeders / Stations', type: 'number' },
      { id: 'sf-acres', label: 'Food-plot Acres', type: 'number' },
      { id: 'sf-notes', label: 'Notes', type: 'textarea' }
    ],
    'Supplemental Shelter': [
      { id: 'ss-type', label: 'Shelter Type', type: 'select', options: ['Brush Pile','Nest Box','Half-cutting','Woody Cover Planting','Snag Retention','Hay Meadow Management','Fencerow / Edge','Other'] },
      { id: 'ss-count', label: 'Structures Placed', type: 'number' },
      { id: 'ss-acres', label: 'Acres', type: 'number' },
      { id: 'ss-species', label: 'Target Species', type: 'text' },
      { id: 'ss-notes', label: 'Notes', type: 'textarea' }
    ]
  };

  window.PRACTICE_TYPES = Object.keys(window.PRACTICE_FIELDS);

  // Which field holds "acres treated" for each practice (Supplemental Water
  // has none), used for the home-page acres roll-up and milestones.
  window.PRACTICE_ACRES_FIELD = {
    'Habitat Control': 'hc-acres', 'Erosion Control': 'ec-acres',
    'Supplemental Food': 'sf-acres', 'Supplemental Shelter': 'ss-acres'
  };

  // Practical, practice-specific advice shown above each practice form.
  window.PRACTICE_TIPS = {
    'Habitat Control': "💡 <strong>Tip:</strong> Habitat is the foundation — <strong>no amount of feed makes up for worn-out range</strong>. Keep brush in a mosaic (roughly half cover, half open) and treat in strips rather than clearing whole pastures. Time brush work and prescribed burns for late winter so native forbs respond in spring. Record acres treated and take before/after photos.",
    'Erosion Control': "💡 <strong>Tip:</strong> Hit bare ground and active gullies <strong>before they widen</strong> — head-cuts march uphill fast in a Texas downpour. Reseed disturbed soil with native grasses, set small rock checks in draws, and rest healing ground from grazing. Record acres stabilized and photograph the work; appraisers want to see it actually happened.",
    'Supplemental Water': "💡 <strong>Tip:</strong> Space water so animals are <strong>never more than about a mile from a drink</strong> — quail and fawns need it closer. Fit every trough with an escape ramp (rocks or wire) so birds and small game don't drown. In drought, check and top off on a set schedule and log each visit — reliable water is what holds wildlife on your place.",
    'Supplemental Food': "💡 <strong>Tip:</strong> Feed <strong>supplements</strong> good habitat, it doesn't replace it. Protein (16%+) pays off most April–September for antler growth and fawn survival; keep feeders clean and spread out to limit disease. A cool-season legume / forb food plot often beats bagged feed per dollar. Record what you put out, where, and how much.",
    'Supplemental Shelter': "💡 <strong>Tip:</strong> Build cover where it's missing — <strong>half-cut brush, brush piles, and left-standing fencerows</strong> give escape and thermal cover plus nesting sites. For quail, aim for scattered shrub clumps a covey can reach in a quick dash. Nest boxes only help where natural cavities are scarce. Note acres or the number of structures."
  };

  // Build the entry-form HTML for a practice type from its field definitions.
  window.renderPracticeForm = function(type) {
    var defs = window.PRACTICE_FIELDS[type] || [];
    function fieldHtml(f) {
      var inner;
      if (f.type === 'select') {
        inner = '<select id="' + f.id + '"><option value="">--</option>' +
          f.options.map(function(o) { return '<option>' + o + '</option>'; }).join('') + '</select>';
      } else if (f.type === 'textarea') {
        inner = '<textarea id="' + f.id + '" rows="3"></textarea>';
      } else {
        inner = '<input type="' + (f.type === 'number' ? 'number' : 'text') + '" id="' + f.id + '">';
      }
      return '<div class="form-group"><label>' + f.label + '</label>' + inner + '</div>';
    }
    var rows = defs.filter(function(f) { return f.type !== 'textarea'; });
    var areas = defs.filter(function(f) { return f.type === 'textarea'; });
    return '<div class="entry-tip">' + (window.PRACTICE_TIPS[type] || '') + '</div>' +
      '<div class="form-row">' + rows.map(fieldHtml).join('') + '</div>' +
      areas.map(fieldHtml).join('');
  };

  // Short title for a practice log entry: the first filled descriptive field
  // (a method/type/name select or text — not a bare acres/count number, and
  // not the long notes), falling back to the practice name itself.
  window.practiceTitle = function(e) {
    var defs = window.PRACTICE_FIELDS[e.type] || [];
    for (var i = 0; i < defs.length; i++) {
      var f = defs[i];
      if ((f.type === 'select' || f.type === 'text') && e[f.id]) return e[f.id];
    }
    return e.type;
  };

  // [label, value] pairs for a practice entry's filled fields, for summaries.
  window.practiceSummaryPairs = function(e) {
    return (window.PRACTICE_FIELDS[e.type] || [])
      .filter(function(f) { return e[f.id]; })
      .map(function(f) { return [f.label, e[f.id]]; });
  };

  // ── fetch patch ──

  // Photo/property-image filenames round-trip through user-importable backup
  // files, so pages must treat them as untrusted before splicing them into
  // HTML attributes (src/onerror/href). Shared here since every page loads
  // store.js first.
  window.sanFn = function(name) {
    return String(name == null ? '' : name).replace(/[^A-Za-z0-9._-]/g, '');
  };

  // Every API call is load-the-blob → change it → write it back, with awaits
  // in between. Run them one at a time, or two overlapping calls both start
  // from the same copy and the second write silently erases the first.
  // The Web Locks API extends the same queue across tabs of this app; where
  // it's missing, calls are still serialized within the page.
  var apiQueue = Promise.resolve();
  function serialized(fn) {
    if (navigator.locks && navigator.locks.request) {
      return navigator.locks.request('wildlife-mgmt-data', fn);
    }
    var run = apiQueue.then(fn, fn);
    apiQueue = run.then(function() {}, function() {});
    return run;
  }

  // ── Persistent storage ──
  // Without this grant the browser may evict everything above when it runs low
  // on space. Asked for after the first successful write rather than on page
  // load, because some browsers show a permission prompt, and at most once per
  // page session. Settings → Data Management shows the state and lets the user
  // ask again. None of these promises ever reject.

  function persistenceStatus() {
    try {
      var s = navigator.storage;
      if (!s || !s.persisted || !s.persist) return Promise.resolve('unsupported');
      return Promise.resolve(s.persisted()).then(
        function(ok) { return ok ? 'persisted' : 'not-persisted'; },
        function() { return 'unsupported'; }
      );
    } catch (e) { return Promise.resolve('unsupported'); }
  }

  function requestPersistence() {
    return persistenceStatus().then(function(status) {
      if (status !== 'not-persisted') return status;
      return navigator.storage.persist().then(function(ok) {
        return ok ? 'persisted' : 'not-persisted';
      });
    }).catch(function() { return 'not-persisted'; }).then(function(status) {
      try {
        window.dispatchEvent(new CustomEvent('wm-storage-persistence', { detail: status }));
      } catch (e) { /* the event is only a refresh hint */ }
      return status;
    });
  }

  window.storagePersistence = { status: persistenceStatus, request: requestPersistence };

  var persistenceAutoAsked = false;
  function askPersistenceOnce() {
    if (persistenceAutoAsked) return;
    persistenceAutoAsked = true;
    requestPersistence(); // fire-and-forget: the write must not wait for it
  }

  var realFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    var url = (typeof input === 'string') ? input : input.url;
    var a = document.createElement('a');
    a.href = url;
    if (a.pathname.indexOf('/api/') === 0 || a.pathname.indexOf('api/') === 0) {
      var pathname = a.pathname.charAt(0) === '/' ? a.pathname : '/' + a.pathname;
      var method = ((init && init.method) || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
      return serialized(function() { return handleApi(method, pathname, init); }).catch(function(err) {
        return json({ error: String(err && err.message || err) }, 500);
      }).then(function(res) {
        // Every non-GET call that succeeds has changed data. Background writes
        // (a sync download on page load) opt out with ?background=1, so a
        // permission prompt only ever follows something the user did.
        if (method !== 'GET' && res.ok && a.search.indexOf('background=1') < 0) askPersistenceOnce();
        return res;
      });
    }
    return realFetch(input, init);
  };

  // ── Service worker: serves /photos/* and /property-images/* from IndexedDB ──

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(function() { /* images degrade */ });
  }
})();
