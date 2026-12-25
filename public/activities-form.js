// Debounced autosave shared by the plan and report editors.
//
// Listens on the form's own container, so the listeners disappear with the
// page — a listener on `document` survives a soft navigation and keeps saving
// this page's (by then stale) data from whatever page comes next. A pending
// save is flushed when the page is left: by a soft navigation (spa.js leave
// hook, which runs while the form is still in the DOM), a real unload, or the
// tab being hidden.
//
// `save` must read the form synchronously, before its first await.
function setupFormAutoSave(root, save) {
  var timer = null;
  var dirty = false;
  function run() {
    clearTimeout(timer);
    timer = null;
    dirty = false;
    return save();
  }
  function schedule() {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(run, 1000);
  }
  function flush() { if (dirty) run(); }
  function onHide() { if (document.visibilityState === 'hidden') flush(); }

  root.addEventListener('input', schedule);
  root.addEventListener('change', schedule);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', onHide);
  if (window.spaOnLeave) {
    spaOnLeave(function() {
      flush();
      clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
    });
  }
  return { flush: flush };
}

function renderActivities(dataPrefix, activitiesData) {
  const container = document.getElementById('activitiesSection');
  if (!container) return;
  container.innerHTML = getActivitiesHTML(dataPrefix);
}

function getActivitiesHTML(prefix) {
  // Path prefix for every field. The plan stores Part VIII under
  // "activities."; a report stores Part IV at its top level, so its prefix is
  // empty — and must not leave a leading dot, or the fields read and write
  // report[''].… while the PDF prints report.… (the two never met).
  const p = prefix ? prefix + '.' : '';
  return `
    <!-- 1. Habitat Control -->
    <div class="section" id="habitat">
      <div class="section-title">Part VIII — 1. Habitat Control</div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.grazingManagement"> <strong>Grazing Management</strong></label>
        <div class="hint" style="margin-left:22px">Rotational grazing allows vegetation recovery between grazing periods, improving habitat structure and forage quality for wildlife</div>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Grazing system:</label>
            <div class="checkbox-grid">
              <label class="checkbox-item"><input type="radio" name="grazingSystem" value="1herd3pasture" data-path="${p}habitatControl.grazingSystem"> 1 herd/3 pasture</label>
              <label class="checkbox-item"><input type="radio" name="grazingSystem" value="1herd4pasture" data-path="${p}habitatControl.grazingSystem"> 1 herd/4 pasture</label>
              <label class="checkbox-item"><input type="radio" name="grazingSystem" value="1herdMultiple" data-path="${p}habitatControl.grazingSystem"> 1 herd/multiple pasture</label>
              <label class="checkbox-item"><input type="radio" name="grazingSystem" value="hilf" data-path="${p}habitatControl.grazingSystem"> High intensity/low frequency (HILF)</label>
              <label class="checkbox-item"><input type="radio" name="grazingSystem" value="shortDuration" data-path="${p}habitatControl.grazingSystem"> Short duration system</label>
              <label class="checkbox-item"><input type="radio" name="grazingSystem" value="other" data-path="${p}habitatControl.grazingSystem"> Other</label>
            </div>
          </div>
          <div class="form-group"><label>Other grazing system description / Additional Information</label><input type="text" data-path="${p}habitatControl.grazingInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.prescribedBurning"> <strong>Prescribed Burning</strong></label>
        <div class="hint" style="margin-left:22px">Stimulates new plant growth, controls brush encroachment, and improves habitat for many wildlife species. Consult your local TPWD biologist or NRCS for burn plan guidance before burning.</div>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Acres to be burned</label><input type="number" data-path="${p}habitatControl.burnAcres"></div>
            <div class="form-group"><label>Planned burn date</label><input type="text" data-path="${p}habitatControl.burnDate"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}habitatControl.burnInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.rangeEnhancement"> <strong>Range Enhancement (Range Reseeding)</strong></label>
        <div class="hint" style="margin-left:22px">Use locally adapted native plant species when possible. Native grasses and forbs provide better year-round wildlife habitat than improved varieties.</div>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Acres to be seeded</label><input type="number" data-path="${p}habitatControl.reseededAcres"></div>
            <div class="form-group"><label>Date to be seeded</label><input type="text" data-path="${p}habitatControl.reseededDate"></div>
          </div>
          <div class="form-group"><label>Seeding Method</label>
            <div class="checkbox-grid">
              <label class="checkbox-item"><input type="radio" name="${prefix}seedMethod" value="broadcast" data-path="${p}habitatControl.seedingMethod"> Broadcast</label>
              <label class="checkbox-item"><input type="radio" name="${prefix}seedMethod" value="drilled" data-path="${p}habitatControl.seedingMethod"> Drilled</label>
              <label class="checkbox-item"><input type="radio" name="${prefix}seedMethod" value="nativeHay" data-path="${p}habitatControl.seedingMethod"> Native Hay</label>
            </div>
          </div>
          <div class="form-group"><label>Seeding mixture to be used</label><input type="text" data-path="${p}habitatControl.seedingMixture"></div>
          <div class="row">
            <div class="form-group"><label>Fertilized?</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}reseedFert" value="true" data-path="${p}habitatControl.reseededFertilized"> Yes</label>
                <label class="radio-item"><input type="radio" name="${prefix}reseedFert" value="false" data-path="${p}habitatControl.reseededFertilized"> No</label>
              </div>
            </div>
            <div class="form-group"><label>Weed control needed?</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}reseedWeed" value="true" data-path="${p}habitatControl.reseededWeedControl"> Yes</label>
                <label class="radio-item"><input type="radio" name="${prefix}reseedWeed" value="false" data-path="${p}habitatControl.reseededWeedControl"> No</label>
              </div>
            </div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}habitatControl.reseededInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.brushManagement"> <strong>Brush Management</strong></label>
        <div class="hint" style="margin-left:22px">Design brush work in patterns (blocks, strips, or mosaics) to maximize edge habitat between brush and open areas. Avoid clearing more than 50% of a pasture at one time.</div>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Acres to be treated</label><input type="number" data-path="${p}habitatControl.brushAcres"></div>
          <div class="form-group"><label>Mechanical methods:</label>
            <div class="checkbox-grid">
              <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.brushMechanical"> Mechanical</label>
              <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.brushChemical"> Chemical</label>
            </div>
          </div>
          <div class="form-group"><label>Mechanical method details (grubber, chain, roller chopper, brush hog, dozer, chainsaw, hydraulic shears, etc.)</label><input type="text" data-path="${p}habitatControl.brushMechanicalDetail"></div>
          <div class="row">
            <div class="form-group"><label>Chemical kind</label><input type="text" data-path="${p}habitatControl.brushChemicalKind"></div>
            <div class="form-group"><label>Rate</label><input type="text" data-path="${p}habitatControl.brushChemicalRate"></div>
          </div>
          <div class="form-group"><label>Brush management design</label>
            <div class="checkbox-grid">
              <label class="checkbox-item"><input type="radio" name="${prefix}brushDesign" value="block" data-path="${p}habitatControl.brushDesign"> Block</label>
              <label class="checkbox-item"><input type="radio" name="${prefix}brushDesign" value="mosaic" data-path="${p}habitatControl.brushDesign"> Mosaic</label>
              <label class="checkbox-item"><input type="radio" name="${prefix}brushDesign" value="strips" data-path="${p}habitatControl.brushDesign"> Strips</label>
            </div>
          </div>
          <div class="row">
            <div class="form-group"><label>Strip width</label><input type="text" data-path="${p}habitatControl.brushStripsWidth"></div>
            <div class="form-group"><label>Strip length</label><input type="text" data-path="${p}habitatControl.brushStripsLength"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}habitatControl.brushInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.fenceModification"> <strong>Fence Modification</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Target species</label>
            <div class="checkbox-grid">
              <label class="checkbox-item"><input type="radio" name="${prefix}fenceSpecies" value="pronghorn" data-path="${p}habitatControl.fenceTargetSpecies"> Pronghorn antelope</label>
              <label class="checkbox-item"><input type="radio" name="${prefix}fenceSpecies" value="bighorn" data-path="${p}habitatControl.fenceTargetSpecies"> Bighorn sheep</label>
            </div>
          </div>
          <div class="form-group"><label>Technique / Gap width / Miles</label><input type="text" data-path="${p}habitatControl.fenceInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.riparian"> <strong>Riparian Management and Enhancement</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Fencing of riparian area</label>
            <div class="radio-group">
              <label class="radio-item"><input type="radio" name="${prefix}riparianFence" value="complete" data-path="${p}habitatControl.riparianFencing"> Complete fencing</label>
              <label class="radio-item"><input type="radio" name="${prefix}riparianFence" value="partial" data-path="${p}habitatControl.riparianFencing"> Partial fencing</label>
              <label class="radio-item"><input type="radio" name="${prefix}riparianFence" value="none" data-path="${p}habitatControl.riparianFencing"> None</label>
            </div>
          </div>
          <div class="form-group"><label>Deferment from livestock grazing</label>
            <div class="radio-group">
              <label class="radio-item"><input type="radio" name="${prefix}riparianDefer" value="complete" data-path="${p}habitatControl.riparianDeferment"> Complete deferment</label>
              <label class="radio-item"><input type="radio" name="${prefix}riparianDefer" value="partial" data-path="${p}habitatControl.riparianDeferment"> Partial deferment</label>
              <label class="radio-item"><input type="radio" name="${prefix}riparianDefer" value="none" data-path="${p}habitatControl.riparianDeferment"> None</label>
            </div>
          </div>
          <div class="form-group"><label>Season deferred</label><input type="text" data-path="${p}habitatControl.riparianDefermentSeason"></div>
          <div class="row">
            <div class="form-group"><label>Trees established (list species)</label><input type="text" data-path="${p}habitatControl.riparianTrees"></div>
            <div class="form-group"><label>Shrubs established (list species)</label><input type="text" data-path="${p}habitatControl.riparianShrubs"></div>
            <div class="form-group"><label>Herbaceous species</label><input type="text" data-path="${p}habitatControl.riparianHerbaceous"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}habitatControl.riparianInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.wetlandEnhancement"> <strong>Wetland Enhancement</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.wetlandSeasonal"> Provide seasonal water</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.wetlandPermanent"> Provide permanent water</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.wetlandMoistSoil"> Moist soil management</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Other / Additional Information</label><input type="text" data-path="${p}habitatControl.wetlandInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.habitatProtection"> <strong>Habitat Protection for Species of Concern</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.hpFencing"> Fencing</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.hpFirebreaks"> Firebreaks</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.hpBurning"> Prescribed burning</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.hpNestParasites"> Control of nest parasites</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.hpHabManip"> Habitat manipulation (thinning, etc.)</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.hpUngulate"> Native/exotic ungulate control</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Other / Additional Information</label><input type="text" data-path="${p}habitatControl.habitatProtectionInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.prescribedControl"> <strong>Prescribed Control of Native, Exotic and Feral Species</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.prescribedControlVegetation"> Prescribed control of vegetation</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.prescribedControlAnimals"> Prescribed control of animal species</label>
          </div>
          <div class="row" style="margin-top:8px">
            <div class="form-group"><label>Species being controlled</label><input type="text" data-path="${p}habitatControl.prescribedControlSpecies"></div>
            <div class="form-group"><label>Method of control</label><input type="text" data-path="${p}habitatControl.prescribedControlMethod"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}habitatControl.prescribedControlInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.wildlifeRestoration"> <strong>Wildlife Restoration</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.restorationHabitat"> Habitat restoration</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}habitatControl.restorationWildlife"> Wildlife restoration</label>
          </div>
          <div class="row" style="margin-top:8px">
            <div class="form-group"><label>Target species</label><input type="text" data-path="${p}habitatControl.restorationTargetSpecies"></div>
            <div class="form-group"><label>Method of restoration</label><input type="text" data-path="${p}habitatControl.restorationMethod"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}habitatControl.restorationInfo"></div>
        </div>
      </div>
    </div>

    <!-- 2. Erosion Control -->
    <div class="section" id="erosion">
      <div class="section-title">Part VIII — 2. Erosion Control</div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.pondConstruction"> <strong>Pond Construction and Repair</strong></label>
        <div class="hint" style="margin-left:22px">Fencing livestock away from ponds greatly improves water quality and riparian vegetation for wildlife. Include livestock exclusion if constructing or repairing.</div>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Surface area (acres)</label><input type="number" data-path="${p}erosionControl.pondSurfaceArea"></div>
            <div class="form-group"><label>Cubic yards of soil displaced</label><input type="number" data-path="${p}erosionControl.pondCubicYards"></div>
            <div class="form-group"><label>Length of dam (feet)</label><input type="number" data-path="${p}erosionControl.pondDamLength"></div>
            <div class="form-group"><label>Planned date of construction</label><input type="text" data-path="${p}erosionControl.pondDate"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}erosionControl.pondInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.gullyShaping"> <strong>Gully Shaping</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Total acres to be treated</label><input type="number" data-path="${p}erosionControl.gullyAcres"></div>
            <div class="form-group"><label>Acres treated annually</label><input type="number" data-path="${p}erosionControl.gullyAcresAnnual"></div>
            <div class="form-group"><label>Planned date</label><input type="text" data-path="${p}erosionControl.gullyDate"></div>
          </div>
          <div class="form-group"><label>Seeding mix for vegetation reestablishment</label><input type="text" data-path="${p}erosionControl.gullySeedingMix"></div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}erosionControl.gullyInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.streamside"> <strong>Streamside, Pond, and Wetland Revegetation</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.streamsideHayBales"> Native hay bales</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.streamsideFencing"> Fencing</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.streamsideFilterStrips"> Filter strips</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.streamsideUplandBuffer"> Seeding upland buffer</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.streamsideRiprap"> Rip-rap, etc.</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.streamsideCrossings"> Stream crossings</label>
          </div>
          <div class="row" style="margin-top:8px">
            <div class="form-group"><label>Other techniques</label><input type="text" data-path="${p}erosionControl.streamsideOther"></div>
            <div class="form-group"><label>Planned date</label><input type="text" data-path="${p}erosionControl.streamsideDate"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}erosionControl.streamsideInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.plantEstablishment"> <strong>Herbaceous and/or Woody Plant Establishment on Critical Areas</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.peWindbreak"> Establish windbreak</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.peShrubMottes"> Establish shrub mottes</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.pePlantDiversity"> Improve plant diversity</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.peWildlifeHabitat"> Improve wildlife habitat</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.peNoTill"> Conservation/no-till practices</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.peCRP"> Manage CRP cover</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Additional Information</label><input type="text" data-path="${p}erosionControl.plantEstablishmentInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.dikeLevee"> <strong>Dike/Levee Construction/Management</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.dikeReshaping"> Reshaping/repairing erosion damage</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.dikeReveg"> Revegetating/stabilize levee areas</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.dikeWaterControl"> Install water control structure</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.dikeFencing"> Fencing</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Additional Information</label><input type="text" data-path="${p}erosionControl.dikeInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}erosionControl.waterDiversion"> <strong>Establish Water Diversion</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Type</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}wdType" value="channel" data-path="${p}erosionControl.waterDiversionType"> Channel</label>
                <label class="radio-item"><input type="radio" name="${prefix}wdType" value="ridge" data-path="${p}erosionControl.waterDiversionType"> Ridge</label>
              </div>
            </div>
            <div class="form-group"><label>Slope</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}wdSlope" value="level" data-path="${p}erosionControl.waterDiversionSlope"> Level</label>
                <label class="radio-item"><input type="radio" name="${prefix}wdSlope" value="graded" data-path="${p}erosionControl.waterDiversionSlope"> Graded</label>
              </div>
            </div>
            <div class="form-group"><label>Length (feet)</label><input type="number" data-path="${p}erosionControl.waterDiversionLength"></div>
          </div>
          <div class="row">
            <div class="form-group"><label>Vegetated native species</label><input type="text" data-path="${p}erosionControl.waterDiversionNative"></div>
            <div class="form-group"><label>Vegetated crop</label><input type="text" data-path="${p}erosionControl.waterDiversionCrop"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}erosionControl.waterDiversionInfo"></div>
        </div>
      </div>
    </div>

    <!-- 3. Predator Control -->
    <div class="section" id="predator">
      <div class="section-title">Part VIII — 3. Predator Control</div>
      <div class="hint-block">List all predator species actively controlled and the methods used. Some methods require state or federal licenses — see notes on individual items below.</div>
      <div class="sub-section">
        <div class="section-subtitle" style="margin-top:0">Birds</div>
        <div class="checkbox-grid">
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.fireAnts"> Imported red fire ants <span class="hint" style="font-style:italic">(verify product is labeled for pasture use before applying)</span></label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.cowbirds"> Control of cowbirds</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.grackles"> Grackle/starling/house sparrow control</label>
        </div>
        <div class="form-group" style="margin-top:8px"><label>Method of bird control:</label>
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.birdTrapping"> Trapping</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.birdShooting"> Shooting</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.birdBaiting"> Baiting</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.birdScare"> Scare tactics</label>
          </div>
        </div>
        <div class="section-subtitle">Mammals</div>
        <div class="checkbox-grid">
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.coyotes"> Coyotes</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.feralHogs"> Feral hogs</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.raccoon"> Raccoon</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.skunk"> Skunk</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.bobcat"> Bobcat</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.mountainLion"> Mountain lion</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.ratSnakes"> Rat snakes</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.feralCatsDogs"> Feral cats/dogs</label>
        </div>
        <div class="form-group" style="margin-top:8px"><label>Method of mammal control:</label>
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.mammalTrapping"> Trapping</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.mammalShooting"> Shooting</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.mammalM44"> M-44 <span class="hint">(licensed applicators only)</span></label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}predatorControl.mammalPoison"> Poison collars <span class="hint">(1080 certified &amp; licensed applicator only)</span></label>
          </div>
        </div>
        <div class="form-group"><label>Other method / Additional Information</label><input type="text" data-path="${p}predatorControl.additionalInfo"></div>
      </div>
    </div>

    <!-- 4. Supplemental Water -->
    <div class="section" id="water">
      <div class="section-title">Part VIII — 4. Supplemental Water</div>
      <div class="hint-block">Reliable water sources are critical in arid regions. Recommended spacing: quail within ¼ mile, deer within ½ mile. Ensure water is accessible to wildlife, not just livestock.</div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.marshWetland"> <strong>Marsh/Wetland Restoration or Development</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.mwGreentree"> Greentree reservoirs</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.mwRoostPond"> Shallow roost pond development</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.mwFloodedCrops"> Seasonally flooded crops</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.mwArtificial"> Artificially created wetlands</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.mwMarshRestore"> Marsh restoration/development/protection</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.mwPrairiePothole"> Prairie pothole restoration/development/protection</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.mwMoistSoil"> Moist soil management units</label>
          </div>
          <div class="row" style="margin-top:8px">
            <div class="form-group"><label>Planned date of construction</label><input type="text" data-path="${p}supplementalWater.marshDate"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalWater.marshInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.wellTrough"> <strong>Well/Trough/Windmill/Other Wildlife Watering Facilities</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.drillNewWell"> Drill new well</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.windmill"> Windmill</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.pump"> Pump</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.pipeline"> Pipeline</label>
          </div>
          <div class="row" style="margin-top:8px">
            <div class="form-group"><label>Well depth</label><input type="text" data-path="${p}supplementalWater.wellDepth"></div>
            <div class="form-group"><label>GPM</label><input type="number" data-path="${p}supplementalWater.wellGPM"></div>
            <div class="form-group"><label>Pipeline size</label><input type="text" data-path="${p}supplementalWater.pipelineSize"></div>
            <div class="form-group"><label>Pipeline length</label><input type="text" data-path="${p}supplementalWater.pipelineLength"></div>
          </div>
          <div class="form-group"><label>Modification of existing water source (fencing, overflow, trough modification, pipeline)</label><input type="text" data-path="${p}supplementalWater.modifyDetail"></div>
          <div class="form-group"><label>Distance between water sources</label><input type="text" data-path="${p}supplementalWater.distanceBetween"></div>
          <div class="form-group"><label>Type(s) of wildlife watering facility (PVC pipe, drum, small game guzzler, big game guzzler, etc.) and counts</label><textarea data-path="${p}supplementalWater.facilityInfo" style="min-height:60px"></textarea><div class="hint">List each type with quantity, e.g. "2 big game guzzlers, 3 small game guzzlers, 1 PVC pipe facility"</div></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.springDevelopment"> <strong>Spring Development and/or Enhancement</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.springFencing"> Fencing</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.springDiversion"> Water diversion/pipeline</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.springBrushRemoval"> Brush removal</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalWater.springCleanOut"> Spring clean out</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Other / Additional Information</label><input type="text" data-path="${p}supplementalWater.springInfo"></div>
        </div>
      </div>
    </div>

    <!-- 5. Supplemental Food -->
    <div class="section" id="food">
      <div class="section-title">Part VIII — 5. Providing Supplemental Food</div>
      <div class="hint-block">Food supplementation reduces nutritional stress during drought and winter. Native food sources (grazing management, prescribed burning, range enhancement) are preferred over artificial feeders as primary food sources.</div>

      <div class="sub-section">
        <div class="checkbox-grid">
          <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.grazingManagement"> Grazing management</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.prescribedBurning"> Prescribed burning</label>
          <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.rangeEnhancement"> Range enhancement</label>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.foodPlots"> <strong>Food Plots</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Size</label><input type="text" data-path="${p}supplementalFood.foodPlotSize"></div>
            <div class="form-group"><label>Fenced?</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}fpFenced" value="true" data-path="${p}supplementalFood.foodPlotFenced"> Yes</label>
                <label class="radio-item"><input type="radio" name="${prefix}fpFenced" value="false" data-path="${p}supplementalFood.foodPlotFenced"> No</label>
              </div>
            </div>
            <div class="form-group"><label>Irrigated?</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}fpIrrig" value="true" data-path="${p}supplementalFood.foodPlotIrrigated"> Yes</label>
                <label class="radio-item"><input type="radio" name="${prefix}fpIrrig" value="false" data-path="${p}supplementalFood.foodPlotIrrigated"> No</label>
              </div>
            </div>
          </div>
          <div class="row">
            <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalFood.coolSeasonCrops"> Cool season annual crops</label><input type="text" data-path="${p}supplementalFood.coolSeasonCropsDetail"></div>
            <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalFood.warmSeasonCrops"> Warm season annual crops</label><input type="text" data-path="${p}supplementalFood.warmSeasonCropsDetail"></div>
            <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalFood.annualNativeMix"> Annual mix of native plants</label><input type="text" data-path="${p}supplementalFood.annualNativeMixDetail"></div>
            <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalFood.perennialNativeMix"> Perennial mix of native plants</label><input type="text" data-path="${p}supplementalFood.perennialNativeMixDetail"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalFood.foodPlotInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.feeders"> <strong>Feeders and Mineral Supplementation</strong></label>
        <div class="hint" style="margin-left:22px">Year-round protein feeders (20%+ protein) support antler development, body condition, and fawn survival. Mineral supplementation is most beneficial April–September during antler growth.</div>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Purpose</label>
            <div class="radio-group">
              <label class="radio-item"><input type="radio" name="${prefix}feederPurpose" value="supplementation" data-path="${p}supplementalFood.feederPurpose"> Supplementation</label>
              <label class="radio-item"><input type="radio" name="${prefix}feederPurpose" value="harvesting" data-path="${p}supplementalFood.feederPurpose"> Harvesting of wildlife</label>
            </div>
          </div>
          <div class="row">
            <div class="form-group"><label>Targeted wildlife species</label><input type="text" data-path="${p}supplementalFood.feederTargetSpecies"></div>
            <div class="form-group"><label>Feed type</label><input type="text" data-path="${p}supplementalFood.feedType"></div>
            <div class="form-group"><label>Mineral type</label><input type="text" data-path="${p}supplementalFood.mineralType"></div>
          </div>
          <div class="row">
            <div class="form-group"><label>Feeder type</label><input type="text" data-path="${p}supplementalFood.feederType"></div>
            <div class="form-group"><label>Number of feeders</label><input type="number" data-path="${p}supplementalFood.feederCount"></div>
            <div class="form-group"><label>Method of mineral dispensing</label><input type="text" data-path="${p}supplementalFood.mineralMethod"></div>
            <div class="form-group"><label>Number of mineral locations</label><input type="number" data-path="${p}supplementalFood.mineralLocations"></div>
          </div>
          <div class="row">
            <div class="form-group"><label>Year round?</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}feederYr" value="true" data-path="${p}supplementalFood.feederYearRound"> Yes</label>
                <label class="radio-item"><input type="radio" name="${prefix}feederYr" value="false" data-path="${p}supplementalFood.feederYearRound"> No</label>
              </div>
            </div>
            <div class="form-group"><label>If not, state when</label><input type="text" data-path="${p}supplementalFood.feederWhen"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalFood.feederInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.tamePasture"> <strong>Managing Tame Pasture, Old Fields and Croplands</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.tamePastureOverseeding"> Overseeding cool/warm season legumes and/or small grains</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.tamePastureDisturbance"> Periodic disturbance (Discing/Mowing/Shredding)</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.tamePastureNoTill"> Conservation/no-till</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Additional Information</label><input type="text" data-path="${p}supplementalFood.tamePastureInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.tameGrass"> <strong>Transition Management of Tame Grass Monocultures</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Overseed 25% of tame grass pastures with locally adapted legumes. Species planted:</label>
            <div class="checkbox-grid">
              <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.tameGrassClover"> Clover</label>
              <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.tameGrassPeas"> Peas</label>
              <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalFood.tameGrassVetch"> Vetch</label>
            </div>
          </div>
          <div class="form-group"><label>Other species / Additional Information</label><input type="text" data-path="${p}supplementalFood.tameGrassInfo"></div>
        </div>
      </div>
    </div>

    <!-- 6. Supplemental Shelter -->
    <div class="section" id="shelter">
      <div class="section-title">Part VIII — 6. Providing Supplemental Shelter</div>
      <div class="hint-block">Shelter provides thermal cover, escape cover, and nesting sites. Brush piles, woody thickets, and native plantings benefit a wider variety of species than artificial structures alone.</div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.nestBoxes"> <strong>Nest Boxes</strong></label>
        <div class="hint" style="margin-left:22px">Box dimensions and entrance hole size are species-specific. Consult TPWD guidelines for Eastern bluebird, wood duck, screech owl, kestrel, and other cavity-nesting species.</div>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Target species</label><input type="text" data-path="${p}supplementalShelter.nestBoxTargetSpecies"></div>
          <div class="row">
            <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalShelter.nestBoxCavity"> Cavity type #</label><input type="number" data-path="${p}supplementalShelter.nestBoxCavityCount"></div>
            <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalShelter.nestBoxBat"> Bat boxes #</label><input type="number" data-path="${p}supplementalShelter.nestBoxBatCount"></div>
            <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalShelter.nestBoxRaptor"> Raptor pole #</label><input type="number" data-path="${p}supplementalShelter.nestBoxRaptorCount"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalShelter.nestBoxInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.brushPiles"> <strong>Brush Piles and Slash Retention</strong></label>
        <div class="hint" style="margin-left:22px">3–5 brush piles per acre benefit quail, small mammals, and other ground-dwelling species. Piles should be 4–6 feet tall and 8–10 feet in diameter.</div>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Type</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}brushPileType" value="slash" data-path="${p}supplementalShelter.brushPileType"> Slash</label>
                <label class="radio-item"><input type="radio" name="${prefix}brushPileType" value="brushPiles" data-path="${p}supplementalShelter.brushPileType"> Brush piles</label>
              </div>
            </div>
            <div class="form-group"><label>Number per acre</label><input type="number" data-path="${p}supplementalShelter.brushPilePerAcre"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalShelter.brushPileInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.fenceLineMgmt"> <strong>Fence Line Management</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Length</label><input type="text" data-path="${p}supplementalShelter.fenceLineLength"></div>
            <div class="form-group"><label>Initial establishment?</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}flInitial" value="true" data-path="${p}supplementalShelter.fenceLineInitial"> Yes</label>
                <label class="radio-item"><input type="radio" name="${prefix}flInitial" value="false" data-path="${p}supplementalShelter.fenceLineInitial"> No</label>
              </div>
            </div>
          </div>
          <div class="form-group"><label>Plant type established</label>
            <div class="checkbox-grid">
              <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.flTrees"> Trees</label>
              <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.flShrubs"> Shrubs</label>
              <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.flForbs"> Forbs</label>
              <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.flGrasses"> Grasses</label>
            </div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalShelter.fenceLineInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.hayMeadow"> <strong>Hay Meadow, Pasture and Cropland Management for Wildlife</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Acres treated</label><input type="number" data-path="${p}supplementalShelter.hayMeadowAcres"></div>
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.hmRoadside"> Roadside management</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.hmTerrace"> Terrace/wind breaks</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.hmFieldBorders"> Field borders</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.hmShelterbelts"> Shelterbelts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.hmCRP"> Conservation Reserve Program lands management</label>
          </div>
          <div class="row" style="margin-top:8px">
            <div class="form-group"><label>Vegetation type</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}hmVeg" value="annual" data-path="${p}supplementalShelter.hayMeadowVegType"> Annual</label>
                <label class="radio-item"><input type="radio" name="${prefix}hmVeg" value="perennial" data-path="${p}supplementalShelter.hayMeadowVegType"> Perennial</label>
              </div>
            </div>
          </div>
          <div class="form-group"><label>Species and percent of mixture</label><input type="text" data-path="${p}supplementalShelter.hayMeadowSpeciesMix"></div>
          <div class="row">
            <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalShelter.deferredMowing"> Deferred mowing — period of deferment</label><input type="text" data-path="${p}supplementalShelter.deferredMowingPeriod"></div>
            <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalShelter.mowing"> Mowing — acres mowed annually</label><input type="number" data-path="${p}supplementalShelter.mowingAcres"></div>
          </div>
          <div class="form-group"><label><input type="checkbox" data-path="${p}supplementalShelter.noTill"> No till/minimum till</label></div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalShelter.hayMeadowInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.halfCutting"> <strong>Half-Cutting Trees or Shrubs</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Acreage treated annually</label><input type="number" data-path="${p}supplementalShelter.halfCuttingAcres"></div>
            <div class="form-group"><label>Number of half-cuts annually</label><input type="number" data-path="${p}supplementalShelter.halfCuttingCount"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalShelter.halfCuttingInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.woodyPlant"> <strong>Woody Plant/Shrub Establishment</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Pattern</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}woodyPattern" value="block" data-path="${p}supplementalShelter.woodyPattern"> Block</label>
                <label class="radio-item"><input type="radio" name="${prefix}woodyPattern" value="mosaic" data-path="${p}supplementalShelter.woodyPattern"> Mosaic</label>
                <label class="radio-item"><input type="radio" name="${prefix}woodyPattern" value="strips" data-path="${p}supplementalShelter.woodyPattern"> Strips</label>
              </div>
            </div>
            <div class="form-group"><label>Strip width</label><input type="text" data-path="${p}supplementalShelter.woodyStripsWidth"></div>
          </div>
          <div class="row">
            <div class="form-group"><label>Acreage/length established annually</label><input type="text" data-path="${p}supplementalShelter.woodyAcresLength"></div>
            <div class="form-group"><label>Spacing</label><input type="text" data-path="${p}supplementalShelter.woodySpacing"></div>
            <div class="form-group"><label>Shrub/tree species used</label><input type="text" data-path="${p}supplementalShelter.woodySpecies"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalShelter.woodyInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}supplementalShelter.snagDevelopment"> <strong>Natural Cavity/Snag Development</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Species of snag</label><input type="text" data-path="${p}supplementalShelter.snagSpecies"></div>
            <div class="form-group"><label>Size of snags</label><input type="text" data-path="${p}supplementalShelter.snagSize"></div>
            <div class="form-group"><label>Number/acre</label><input type="number" data-path="${p}supplementalShelter.snagPerAcre"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}supplementalShelter.snagInfo"></div>
        </div>
      </div>
    </div>

    <!-- 7. Census -->
    <div class="section" id="census">
      <div class="section-title">Part VIII — 7. Census</div>
      <div class="hint-block">Population surveys provide the data needed to make sound harvest and management decisions. At least one census method should be conducted annually. Keep written records — they may be requested by the county appraiser.</div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.spotlightCounts"> <strong>Spotlight Counts</strong></label>
        <div class="hint" style="margin-left:22px"><strong>3 count dates are required.</strong> Conduct counts on the same route under similar conditions (no rain, low wind). Record all deer seen by sex and age class.</div>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Targeted species</label><input type="text" data-path="${p}census.spotlightSpecies"></div>
            <div class="form-group"><label>Length of route</label><input type="text" data-path="${p}census.spotlightRouteLength"></div>
            <div class="form-group"><label>Visibility of route</label><input type="text" data-path="${p}census.spotlightVisibility"></div>
          </div>
          <div class="row">
            <div class="form-group"><label>Date A</label><input type="text" data-path="${p}census.spotlightDateA"></div>
            <div class="form-group"><label>Date B</label><input type="text" data-path="${p}census.spotlightDateB"></div>
            <div class="form-group"><label>Date C</label><input type="text" data-path="${p}census.spotlightDateC"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}census.spotlightInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.incidentalObservations"> <strong>Standardized Incidental Observations</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Targeted species</label><input type="text" data-path="${p}census.incidentalSpecies"></div>
          <div class="form-group"><label>Observations from:</label>
            <div class="checkbox-grid">
              <label class="checkbox-item"><input type="checkbox" data-path="${p}census.incidentalFeeders"> Feeders</label>
              <label class="checkbox-item"><input type="checkbox" data-path="${p}census.incidentalFoodPlots"> Food plots</label>
              <label class="checkbox-item"><input type="checkbox" data-path="${p}census.incidentalBlinds"> Blinds</label>
              <label class="checkbox-item"><input type="checkbox" data-path="${p}census.incidentalVehicle"> Vehicle</label>
            </div>
          </div>
          <div class="form-group"><label>Other sources / Dates</label><input type="text" data-path="${p}census.incidentalDates"></div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}census.incidentalInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.standCounts"> <strong>Stand Counts of Deer</strong> <span style="font-weight:normal;font-size:0.85rem">(5 one-hour counts per stand required)</span></label>
        <div class="hint" style="margin-left:22px"><strong>5 one-hour observation sessions per stand are required.</strong> Conduct during early morning or late evening. Record all deer seen by sex and age class each session.</div>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Number of stands</label><input type="number" data-path="${p}census.standCountStands"></div>
            <div class="form-group"><label>Dates</label><input type="text" data-path="${p}census.standCountDates"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}census.standCountInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.aerialCounts"> <strong>Aerial Counts</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Species counted</label><input type="text" data-path="${p}census.aerialSpecies"></div>
            <div class="form-group"><label>Survey type</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}aerialType" value="helicopter" data-path="${p}census.aerialType"> Helicopter</label>
                <label class="radio-item"><input type="radio" name="${prefix}aerialType" value="fixedWing" data-path="${p}census.aerialType"> Fixed-wing</label>
              </div>
            </div>
            <div class="form-group"><label>% area surveyed</label>
              <div class="radio-group">
                <label class="radio-item"><input type="radio" name="${prefix}aerialCoverage" value="total" data-path="${p}census.aerialCoverage"> Total</label>
                <label class="radio-item"><input type="radio" name="${prefix}aerialCoverage" value="50pct" data-path="${p}census.aerialCoverage"> 50%</label>
                <label class="radio-item"><input type="radio" name="${prefix}aerialCoverage" value="other" data-path="${p}census.aerialCoverage"> Other</label>
              </div>
            </div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}census.aerialInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.trackCounts"> <strong>Track Counts</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.trackPredators"> Predators</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.trackFurbearers"> Furbearers</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.trackDeer"> Deer</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Other / Additional Information</label><input type="text" data-path="${p}census.trackCountInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.daylightCounts"> <strong>Daylight Deer Herd/Wildlife Composition Counts</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.daylightDeer"> Deer</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.daylightTurkey"> Turkey</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.daylightDove"> Dove</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.daylightQuail"> Quail</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Other / Additional Information</label><input type="text" data-path="${p}census.daylightInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.harvestData"> <strong>Harvest Data Collection/Record Keeping</strong></label>
        <div class="hint" style="margin-left:22px">Consistent harvest records are one of the most valuable long-term management tools. Photograph harvested deer and record weight, age (tooth wear or cementum annuli), sex, antler measurements, and date. Keep records for each year.</div>
        <div class="indent" style="margin-top:8px">
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.harvestDeer"> Deer</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.harvestGameBirds"> Game birds</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.harvestAge"> Age</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.harvestWeight"> Weight</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.harvestSex"> Sex</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.harvestAntler"> Antler data</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.harvestDate"> Harvest date</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Additional Information</label><input type="text" data-path="${p}census.harvestInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.browseUtilization"> <strong>Browse Utilization Surveys</strong> <span style="font-weight:normal;font-size:0.85rem">(thirty 12-foot circular plots required)</span></label>
        <div class="hint" style="margin-left:22px"><strong>Thirty 12-foot circular plots are required.</strong> Randomly place plots across representative habitat types. Record key browse species and percent utilization in each plot. High utilization (&gt;50%) may indicate overpopulation.</div>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}census.browseInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.endangeredCensus"> <strong>Census of Endangered, Threatened, or Protected Wildlife</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Species</label><input type="text" data-path="${p}census.endangeredSpecies"></div>
            <div class="form-group"><label>Method and dates</label><input type="text" data-path="${p}census.endangeredMethod"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}census.endangeredInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.nongameCensus"> <strong>Census and Monitoring of Nongame Wildlife Species</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="row">
            <div class="form-group"><label>Species</label><input type="text" data-path="${p}census.nongameSpecies"></div>
            <div class="form-group"><label>Method and dates</label><input type="text" data-path="${p}census.nongameMethod"></div>
          </div>
          <div class="form-group"><label>Additional Information</label><input type="text" data-path="${p}census.nongameInfo"></div>
        </div>
      </div>

      <div class="sub-section">
        <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscCounts"> <strong>Miscellaneous Counts</strong></label>
        <div class="indent" style="margin-top:8px">
          <div class="form-group"><label>Species being counted</label><input type="text" data-path="${p}census.miscSpecies"></div>
          <div class="checkbox-grid">
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscCameras"> Remote detection (cameras)</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscHahn"> Hahn (walking) line</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscRoost"> Roost counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscBooming"> Booming ground counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscTimeArea"> Time/area counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscSongbird"> Songbird transects and counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscQuailCall"> Quail call and covey counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscPointCounts"> Point counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscSmallMammalTraps"> Small mammal traps</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscDriftFences"> Drift fences and pitfall traps</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscBatDepartures"> Bat departures</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscDoveCall"> Dove call counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscChachalaca"> Chachalaca counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscTurkeyHen"> Turkey hen/poultry counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscWaterfowl"> Waterfowl/water bird counts</label>
            <label class="checkbox-item"><input type="checkbox" data-path="${p}census.miscAlligator"> Alligator nest/census counts</label>
          </div>
          <div class="form-group" style="margin-top:8px"><label>Other / Additional Information</label><input type="text" data-path="${p}census.miscInfo"></div>
        </div>
      </div>
    </div>
  `;
}
