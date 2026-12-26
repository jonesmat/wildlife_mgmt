// The "Check this plan" rules: what the wildlife management plan (PWD 885) is
// missing before it is filed. Attached as window.PlanCheck.
//
// Pure functions only: no DOM, so Node can require() it too. The plan looks
// ahead, so nothing here reads the Activity Log. What the PDF prints
// (plan-print.html, print-helpers.js) decides what counts as filled in.
(function() {
  var SCOPE_NOTE = 'This checks that the plan is filled in and that its parts agree with each other. ' +
    'It can’t tell whether the practices and levels you describe meet TPWD’s regional guidelines, ' +
    'or whether the appraisal district will accept the plan.';

  var MIN_PRACTICES = 3;

  // Same list as in report-check.js; a test keeps the two in step.
  var OWNER_FIELDS = [
    ['name', 'owner name'], ['address', 'mailing address'], ['cityStateZip', 'city/state/ZIP'],
    ['majorityCounty', 'majority county'], ['accountNumber', 'account number']
  ];

  var HABITAT_TYPES = [
    ['cropland', 'Cropland'], ['bottomlandRiparian', 'Bottomland/Riparian (Native)'],
    ['wetlands', 'Wetlands'], ['nonNativePasture', 'Non-native Pasture'],
    ['pastureGrassland', 'Pasture/Grassland'], ['timberlands', 'Timberlands'],
    ['nativeRangeBrush', 'Native Range/Brush'], ['other', 'Other']
  ];

  var SPECIES = ['deer', 'turkey', 'quail', 'songbirds', 'waterfowl', 'doves', 'bats'];
  // The groups that ask for a list. The PDF prints the list and not the tick.
  var SPECIES_LISTS = [
    ['neotropical', 'Neotropical Songbirds'], ['reptiles', 'Reptiles'], ['amphibians', 'Amphibians'],
    ['smallMammals', 'Small Mammals'], ['insects', 'Insects'],
    ['speciesOfConcern', 'Species of Concern'], ['other', 'Other']
  ];

  // The practices in Part VIII's order: the wording of each in Part V, its
  // section on the page and the key of its answers, then its fields there.
  //   always      fields that print whatever else is ticked
  //   activities  checkbox → [its name, the detail fields printed under it].
  //               Those print only while the checkbox is ticked.
  // A test compares both with what print-helpers.js really prints.
  var FORM = [
    { practice: 'Habitat Control', label: 'Habitat control', section: 'habitat', key: 'habitatControl',
      always: '',
      activities: {
        grazingManagement: ['Grazing Management', 'grazingSystem grazingInfo'],
        prescribedBurning: ['Prescribed Burning', 'burnAcres burnDate burnInfo'],
        rangeEnhancement: ['Range Enhancement (Range Reseeding)', 'reseededAcres reseededDate seedingMethod seedingMixture reseededFertilized reseededWeedControl reseededInfo'],
        brushManagement: ['Brush Management', 'brushAcres brushMechanical brushChemical brushMechanicalDetail brushChemicalKind brushChemicalRate brushDesign brushStripsWidth brushStripsLength brushInfo'],
        fenceModification: ['Fence Modification', 'fenceTargetSpecies fenceInfo'],
        riparian: ['Riparian Management and Enhancement', 'riparianFencing riparianDeferment riparianDefermentSeason riparianTrees riparianShrubs riparianHerbaceous riparianInfo'],
        wetlandEnhancement: ['Wetland Enhancement', 'wetlandSeasonal wetlandPermanent wetlandMoistSoil wetlandInfo'],
        habitatProtection: ['Habitat Protection for Species of Concern', 'hpFencing hpFirebreaks hpBurning hpNestParasites hpHabManip hpUngulate habitatProtectionInfo'],
        prescribedControl: ['Prescribed Control of Native, Exotic and Feral Species', 'prescribedControlVegetation prescribedControlAnimals prescribedControlSpecies prescribedControlMethod prescribedControlInfo'],
        wildlifeRestoration: ['Wildlife Restoration', 'restorationHabitat restorationWildlife restorationTargetSpecies restorationMethod restorationInfo']
      } },
    { practice: 'Erosion Control', label: 'Erosion control', section: 'erosion', key: 'erosionControl',
      always: '',
      activities: {
        pondConstruction: ['Pond Construction and Repair', 'pondSurfaceArea pondCubicYards pondDamLength pondDate pondInfo'],
        gullyShaping: ['Gully Shaping', 'gullyAcres gullyAcresAnnual gullyDate gullySeedingMix gullyInfo'],
        streamside: ['Streamside, Pond, and Wetland Revegetation', 'streamsideHayBales streamsideFencing streamsideFilterStrips streamsideUplandBuffer streamsideRiprap streamsideCrossings streamsideOther streamsideDate streamsideInfo'],
        plantEstablishment: ['Herbaceous and/or Woody Plant Establishment on Critical Areas', 'peWindbreak peShrubMottes pePlantDiversity peWildlifeHabitat peNoTill peCRP plantEstablishmentInfo'],
        dikeLevee: ['Dike/Levee Construction/Management', 'dikeReshaping dikeReveg dikeWaterControl dikeFencing dikeInfo'],
        waterDiversion: ['Establish Water Diversion', 'waterDiversionType waterDiversionSlope waterDiversionLength waterDiversionNative waterDiversionCrop waterDiversionInfo']
      } },
    { practice: 'Predator Control', label: 'Predator control', section: 'predator', key: 'predatorControl',
      always: 'fireAnts cowbirds grackles birdTrapping birdShooting birdBaiting birdScare coyotes feralHogs raccoon skunk bobcat mountainLion ratSnakes feralCatsDogs mammalTrapping mammalShooting mammalM44 mammalPoison additionalInfo',
      activities: {} },
    { practice: 'Supplemental Water', label: 'Provide supplemental supplies of water', section: 'water', key: 'supplementalWater',
      always: '',
      activities: {
        marshWetland: ['Marsh/Wetland Restoration or Development', 'mwGreentree mwRoostPond mwFloodedCrops mwArtificial mwMarshRestore mwPrairiePothole mwMoistSoil marshDate marshInfo'],
        wellTrough: ['Well/Trough/Windmill/Other Wildlife Watering Facilities', 'drillNewWell windmill pump pipeline wellDepth wellGPM pipelineSize pipelineLength modifyDetail distanceBetween facilityInfo'],
        springDevelopment: ['Spring Development and/or Enhancement', 'springFencing springDiversion springBrushRemoval springCleanOut springInfo']
      } },
    { practice: 'Supplemental Food', label: 'Provide supplemental supplies of food', section: 'food', key: 'supplementalFood',
      always: 'grazingManagement prescribedBurning rangeEnhancement',
      activities: {
        foodPlots: ['Food Plots', 'foodPlotSize foodPlotFenced foodPlotIrrigated coolSeasonCrops coolSeasonCropsDetail warmSeasonCrops warmSeasonCropsDetail annualNativeMix annualNativeMixDetail perennialNativeMix perennialNativeMixDetail foodPlotInfo'],
        feeders: ['Feeders and Mineral Supplementation', 'feederPurpose feederTargetSpecies feedType mineralType feederType feederCount mineralMethod mineralLocations feederYearRound feederWhen feederInfo'],
        tamePasture: ['Managing Tame Pasture, Old Fields and Croplands', 'tamePastureOverseeding tamePastureDisturbance tamePastureNoTill tamePastureInfo'],
        tameGrass: ['Transition Management of Tame Grass Monocultures', 'tameGrassClover tameGrassPeas tameGrassVetch tameGrassInfo']
      } },
    { practice: 'Supplemental Shelter', label: 'Provide shelters', section: 'shelter', key: 'supplementalShelter',
      always: '',
      activities: {
        nestBoxes: ['Nest Boxes', 'nestBoxTargetSpecies nestBoxCavity nestBoxCavityCount nestBoxBat nestBoxBatCount nestBoxRaptor nestBoxRaptorCount nestBoxInfo'],
        brushPiles: ['Brush Piles and Slash Retention', 'brushPileType brushPilePerAcre brushPileInfo'],
        fenceLineMgmt: ['Fence Line Management', 'fenceLineLength fenceLineInitial flTrees flShrubs flForbs flGrasses fenceLineInfo'],
        hayMeadow: ['Hay Meadow, Pasture and Cropland Management for Wildlife', 'hayMeadowAcres hmRoadside hmTerrace hmFieldBorders hmShelterbelts hmCRP hayMeadowVegType hayMeadowSpeciesMix deferredMowing deferredMowingPeriod mowing mowingAcres noTill hayMeadowInfo'],
        halfCutting: ['Half-Cutting Trees or Shrubs', 'halfCuttingAcres halfCuttingCount halfCuttingInfo'],
        woodyPlant: ['Woody Plant/Shrub Establishment', 'woodyPattern woodyStripsWidth woodyAcresLength woodySpacing woodySpecies woodyInfo'],
        snagDevelopment: ['Natural Cavity/Snag Development', 'snagSpecies snagSize snagPerAcre snagInfo']
      } },
    { practice: 'Census', label: 'Making census counts to determine population', section: 'census', key: 'census',
      always: '',
      activities: {
        spotlightCounts: ['Spotlight Counts', 'spotlightSpecies spotlightRouteLength spotlightVisibility spotlightDateA spotlightDateB spotlightDateC spotlightInfo'],
        incidentalObservations: ['Standardized Incidental Observations', 'incidentalSpecies incidentalFeeders incidentalFoodPlots incidentalBlinds incidentalVehicle incidentalDates incidentalInfo'],
        standCounts: ['Stand Counts of Deer', 'standCountStands standCountDates standCountInfo'],
        aerialCounts: ['Aerial Counts', 'aerialSpecies aerialType aerialCoverage aerialInfo'],
        trackCounts: ['Track Counts', 'trackPredators trackFurbearers trackDeer trackCountInfo'],
        daylightCounts: ['Daylight Deer Herd/Wildlife Composition Counts', 'daylightDeer daylightTurkey daylightDove daylightQuail daylightInfo'],
        harvestData: ['Harvest Data Collection/Record Keeping', 'harvestDeer harvestGameBirds harvestAge harvestWeight harvestSex harvestAntler harvestDate harvestInfo'],
        browseUtilization: ['Browse Utilization Surveys', 'browseInfo'],
        endangeredCensus: ['Census of Endangered, Threatened, or Protected Wildlife', 'endangeredSpecies endangeredMethod endangeredInfo'],
        nongameCensus: ['Census and Monitoring of Nongame Wildlife Species', 'nongameSpecies nongameMethod nongameInfo'],
        miscCounts: ['Miscellaneous Counts', 'miscSpecies miscCameras miscHahn miscRoost miscBooming miscTimeArea miscSongbird miscQuailCall miscPointCounts miscSmallMammalTraps miscDriftFences miscBatDepartures miscDoveCall miscChachalaca miscTurkeyHen miscWaterfowl miscAlligator miscInfo']
      } }
  ];

  // The page's section ids → the part of the form each one is. Anything not
  // listed is one of Part VIII's.
  var PARTS = {
    owner: 'Part I', property: 'Part II', species: 'Part III', goals: 'Part IV',
    qualifying: 'Part V', deer: 'Part VI', association: 'Part VII'
  };
  function partLabel(id) { return PARTS[id] || 'Part VIII'; }

  function obj(v) { return v && typeof v === 'object' ? v : {}; }

  // Text and number fields; an object can't be the answer to one.
  function isBlank(v) {
    return v === null || v === undefined || typeof v === 'object' || String(v).trim() === '';
  }

  // The number in a field, or NaN when it is blank or isn't one.
  function toNumber(v) {
    return isBlank(v) || typeof v === 'boolean' ? NaN : Number(v);
  }

  // A Yes/No question answered Yes: 'true' from the form, true in older data.
  function isYes(v) { return v === true || v === 'true'; }

  // As in report-check.js: unticked boxes are false, blank fields '', and "No"
  // is the string 'false', which describes no work either.
  function hasAnswer(v) {
    if (v === true) return true;
    if (typeof v === 'string') return v.trim() !== '' && v.trim() !== 'false';
    if (typeof v === 'number') return !isNaN(v) && v !== 0;
    return Object.keys(obj(v)).some(function(k) { return hasAnswer(v[k]); });
  }

  // "a", "a and b", "a, b and c"
  function joinWords(words) {
    if (words.length < 2) return words.join('');
    return words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
  }

  function quote(name) { return '“' + name + '”'; }
  function second(pair) { return pair[1]; }
  function quoteAll(pairs) { return joinWords(pairs.map(second).map(quote)); }

  function acres(n) { return (Math.round(n * 100) / 100).toLocaleString('en-US'); }

  // What one practice's part of Part VIII holds:
  //   prints    something for it will be on the PDF
  //   unprinted a detail is typed under an activity that isn't ticked
  //   bare      names of the ticked activities with no detail filled in
  function readSection(form, answers) {
    answers = obj(answers);
    function any(fields) {
      return fields.split(' ').some(function(f) { return hasAnswer(answers[f]); });
    }
    var out = { prints: any(form.always), unprinted: false, bare: [] };
    Object.keys(form.activities).forEach(function(box) {
      var details = any(form.activities[box][1]);
      if (!answers[box]) {
        if (details) out.unprinted = true;
        return;
      }
      out.prints = true;
      if (!details) out.bare.push(form.activities[box][0]);
    });
    return out;
  }

  // The findings for the plan, in the order of the form; [] when there are none.
  //   plan        data.plan
  //   activities  data.activities (Part VIII)
  //   practices   practices.js's API (default: window.Practices)
  // Each finding: { id, group: 'form' (Parts I to VII) | 'activities' (Part VIII),
  //   level: 'problem'|'note', text, practice (when it is about one),
  //   target: { type: 'section', id } }
  function check(input) {
    input = input || {};
    var P = input.practices || window.Practices;
    var plan = obj(input.plan);
    var activities = obj(input.activities);
    var ticked = P.planPracticeNames(plan.qualifyingActivities);
    var findings = [];

    function add(group, level, id, sectionId, text, practice) {
      var f = { id: id, group: group, level: level, text: text, target: { type: 'section', id: sectionId } };
      if (practice) f.practice = practice;
      findings.push(f);
    }
    function problem(id, sectionId, text) { add('form', 'problem', id, sectionId, text); }
    function note(id, sectionId, text) { add('form', 'note', id, sectionId, text); }

    // ── Part I ──
    if (isBlank(plan.years)) {
      problem('years-missing', 'owner',
        'The plan year(s) are blank, so the title of the form will print with a gap where they go. Enter the year or years at the top of Part I.');
    }
    var owner = obj(plan.owner);
    var missing = OWNER_FIELDS.filter(function(f) { return isBlank(owner[f[0]]); }).map(second);
    if (missing.length) {
      problem('owner-missing', 'owner', 'Part I is missing your ' + joinWords(missing) + '.');
    }
    var optional = [['phone', 'phone number'], ['tractName', 'tract name']]
      .filter(function(f) { return isBlank(owner[f[0]]); }).map(second);
    if (optional.length) {
      note('owner-optional', 'owner', 'Part I has no ' + optional.join(' or ') + '. The form has a line for ' +
        (optional.length === 1 ? 'it.' : 'each.'));
    }

    // ── Part II ──
    var property = obj(plan.property);
    if (isBlank(property.legalDescription)) {
      problem('legal-missing', 'property',
        'Part II has no legal description of the property. Copy it from your deed or the county appraisal records.');
    }
    if (isBlank(property.location)) {
      note('location-missing', 'property',
        'The location in Part II is blank. Give the distance and direction from the nearest town, and the highway or road numbers.');
    }
    if (property.highFence === 'partial' && isBlank(property.highFenceDescription)) {
      note('fence-description', 'property',
        'Part II says part of the acreage is under high fence, but not which part. Describe it there.');
    }
    var total = toNumber(property.totalAcreage);
    var totalOk = total > 0 && isFinite(total);
    if (!totalOk) {
      problem('acreage', 'property', 'The total acreage in Part II is ' +
        (isBlank(property.totalAcreage) ? 'blank' : 'not a number above zero') + '. Enter the acres this plan covers.');
    }
    if (isBlank(property.ecoregion)) {
      problem('ecoregion-missing', 'property',
        'The ecoregion in Part II is blank. TPWD’s planning guidelines have a map that shows yours.');
    }

    var habitat = obj(property.habitatTypes);
    function habitatAcres(type) { return toNumber(habitat[type[0] + 'Acres']); }
    function hasAcres(type) { var n = habitatAcres(type); return n > 0 && isFinite(n); }
    var types = HABITAT_TYPES.filter(function(t) { return habitat[t[0]]; });
    if (!types.length) {
      problem('habitat-missing', 'property', 'No habitat type is ticked in Part II. Tick each type on the property and enter its acres.');
    }
    var noAcres = types.filter(function(t) { return !hasAcres(t); });
    if (noAcres.length) {
      note('habitat-no-acres', 'property', quoteAll(noAcres) + (noAcres.length === 1 ? ' is' : ' are') +
        ' ticked under habitat types in Part II with no acres. Enter the acres.');
    }
    var notTicked = HABITAT_TYPES.filter(function(t) { return !habitat[t[0]] && hasAcres(t); });
    if (notTicked.length) {
      note('habitat-not-ticked', 'property', quoteAll(notTicked) + (notTicked.length === 1 ? ' has' : ' have') +
        ' acres under habitat types in Part II but ' + (notTicked.length === 1 ? 'isn’t' : 'aren’t') +
        ' ticked, and the acres will print. Tick the box or clear the acres.');
    }
    if (habitat.other && isBlank(habitat.otherDescription)) {
      note('habitat-other', 'property', '“Other” is ticked under habitat types in Part II, but not described. Say what it is.');
    }
    if (types.length && !noAcres.length && totalOk) {
      var sum = types.reduce(function(n, t) { return n + habitatAcres(t); }, 0);
      // Whole-acre rounding is no mistake: allow an acre, or 1% on a large place.
      if (Math.abs(sum - total) > Math.max(1, total * 0.01) + 1e-6) {
        note('habitat-sum', 'property', 'The habitat types ticked in Part II add up to ' + acres(sum) +
          ' acres, but the total acreage is ' + acres(total) + '. Correct whichever is wrong.');
      }
    }

    // ── Part III ──
    var species = obj(plan.species);
    var noList = SPECIES_LISTS.filter(function(s) { return species[s[0]] && isBlank(species[s[0] + '_list']); });
    var speciesPrint = SPECIES.some(function(s) { return species[s]; }) ||
      SPECIES_LISTS.some(function(s) { return !isBlank(species[s[0] + '_list']); });
    var lists = noList.length === 1 ? ' is ticked in Part III, but its list is blank' : ' are ticked in Part III, but their lists are blank';
    if (!speciesPrint) {
      problem('species-missing', 'species', noList.length ?
        quoteAll(noList) + lists + ', so the PDF will show no species at all. List the species.' :
        'No species are ticked in Part III. Tick the ones you will manage for.');
    } else if (noList.length) {
      note('species-no-list', 'species', quoteAll(noList) + lists +
        '. The PDF shows only the list, so nothing will print for ' + (noList.length === 1 ? 'it' : 'them') + '. List the species.');
    }

    // ── Part IV ──
    if (isBlank(plan.goals)) {
      problem('goals-missing', 'goals', 'The goals and objectives in Part IV are blank. Say what you want for the property and what you will do to get there.');
    }

    // ── Part V ──
    if (ticked.length < MIN_PRACTICES) {
      problem('too-few-practices', 'qualifying',
        (ticked.length === 0 ? 'No practices are' : ticked.length === 1 ? 'Only 1 practice is' :
          'Only ' + ticked.length + ' practices are') + ' ticked in Part V. At least three are needed.');
    }

    // ── Part VI ──
    var deer = obj(plan.deerManagement);
    var hunting = isYes(deer.huntingIncluded);
    var deerDetails = ['harvestHistory', 'targetDensity', 'targetSexRatio', 'targetProduction', 'otherGoals', 'harvestStrategy']
      .some(function(f) { return hasAnswer(deer[f]); });
    if (!species.deer && (hunting || deerDetails)) {
      note('deer-not-ticked', 'species',
        'Part VI, deer management, is filled in, but “Deer” isn’t ticked in Part III. Tick it if deer are one of your target species.');
    }
    if (hunting && isBlank(deer.huntingType)) {
      note('hunting-type', 'deer', 'Part VI says hunting is part of the plan, but not what type. Choose lease, family/guests or both.');
    }
    if ((species.deer || hunting) && !deerDetails) {
      note('deer-empty', 'deer', (species.deer ? '“Deer” is ticked in Part III' : 'Part VI says hunting is part of the plan') +
        ', but Part VI has no harvest history, population goals or harvest strategy. Fill in what you have.');
    }

    // ── Part VII ──
    var association = obj(plan.association);
    if ((isYes(association.managementAssociation) || isYes(association.propertyAssociation)) && isBlank(association.associationName)) {
      note('association-name', 'association', 'Part VII says you belong to an association or co-op, but its name is blank. Enter the name.');
    }

    // ── Part VIII ──
    FORM.forEach(function(form) {
      var name = quote(form.label);
      var held = readSection(form, activities[form.key]);
      if (ticked.indexOf(form.practice) === -1) {
        if (held.prints) {
          add('activities', 'note', 'not-ticked:' + form.practice, 'qualifying',
            name + ' isn’t ticked in Part V, but Part VIII has something filled in for it, and that will print. ' +
              'Tick it in Part V, or clear it in Part VIII.', form.practice);
        }
      } else if (!held.prints) {
        add('activities', 'problem', 'part8-empty:' + form.practice, form.section, held.unprinted ?
          name + ' is ticked in Part V, but no activity is ticked for it in Part VIII, so the details typed there won’t print. ' +
            'Tick the activity they belong to.' :
          name + ' is ticked in Part V, but nothing is filled in for it in Part VIII.', form.practice);
      } else if (held.bare.length) {
        add('activities', 'note', 'no-details:' + form.practice, form.section,
          joinWords(held.bare.map(quote)) + (held.bare.length === 1 ? ' is' : ' are') + ' ticked in Part VIII with no details. ' +
            'Fill in what you plan to do.', form.practice);
      }
    });

    return findings;
  }

  var api = { SCOPE_NOTE: SCOPE_NOTE, FORM: FORM, partLabel: partLabel, check: check };
  if (typeof window !== 'undefined') window.PlanCheck = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
