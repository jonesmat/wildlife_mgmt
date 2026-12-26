# Feature roadmap

Written 25 December 2026, from a review of the app against its stated goal.

## The goal these features serve

The app is a companion for keeping Texas land under the TPWD 1-d-1 wildlife
valuation: log the work as it happens, and the Wildlife Management Plan
(PWD 885) and the Annual Report (PWD 888) build themselves.

Each milestone below closes part of the gap between "something was logged" and
"the owner can file with confidence". Sizes are relative (S, M, L), not time
estimates.

## Order at a glance

| # | Milestone | Size | Depends on |
|---|---|---|---|
| 0 | Groundwork: shared practice evidence, storage protection, tests | M | none |
| 1 | Ready-to-file check on the annual report | S–M | 0 |
| 2 | Plan-versus-actual tracker | L | 0, 1 |
| 3 | Year-by-year compliance history | S | 0 |
| 4 | Field capture on a phone | M–L | 0 (4c also needs Settings work) |
| 5 | Overview map page in the report | S–M | none |
| 6 | Map zooming on desktop and phone | S–M | none (helps 4c) |

Milestones 3 and 5 are small and independent; either can be pulled forward
whenever a short piece of work is wanted. Milestone 4 is three separable
pieces; 4a is cheap and protects data, so it should not wait for 4c.

---

## Milestone 0: Groundwork

Three things the later milestones all lean on. None is a visible feature.

**0a. One definition of "evidence for a practice".** (S)
The home-page ring, the report's "Update from Activity Log" and (later) the
readiness check, tracker and history all need the same answer to "which log
entries count toward which practice in which year". Today the ring
(`index.html`) and the report (`report.html`, the `QUAL` table) each have
their own mapping.

- Move the mapping into one shared script: given the log and a year, return
  per practice the entries, how many have photos, acres where recorded, and
  for Census the split between counts and harvest records.
- Switch the ring and the report to it.

Done when: there is one mapping, and the ring and the report agree on every
entry type, including Purchase entries tagged with a practice.

**0b. Ask the browser to keep the data.** (S)
All data lives in the browser, but the app never calls
`navigator.storage.persist()`. Without it a browser may clear the data under
storage pressure, and Safari clears script-written storage for sites that go
unvisited for a week unless the site is installed to the home screen (verify
the current Safari rule before writing user-facing copy about it).

- Request persistent storage after the first save, and show the result in
  Settings → Data Management ("This browser will keep your data" or a plain
  warning with the backup options).

Done when: Settings shows whether storage is protected, on desktop and phone.

**0c. Tests and CI for the data layer.** (M)
The repo has no automated tests. The tracker (milestone 2) changes the stored
data shape, which is where a regression costs the most.

- Unit tests for `store.js` migrations, import and export, the sync merge, and
  the shared evidence function from 0a.
- Run them, plus a syntax check of every page script, on pull requests.

Done when: a pull request that breaks a migration or the merge fails CI.

---

## Milestone 1: Ready-to-file check

**Why.** Today nothing tells the owner that a report is incomplete. The PDF
prints whatever is there.

**What.** A "Check this report" panel on the annual report page, also run
before "Generate PDF". It lists problems and links to the field or page that
fixes each one. It never blocks printing; it informs.

Checks, in two groups:

- *Will the form be rejected or look wrong?*
  - Owner name, mailing address, county or appraisal-district account number
    missing.
  - Fewer than three practices ticked in Part II.
  - A practice ticked in Part II with nothing filled in for it in Part IV.
- *Is the evidence there?*
  - A practice ticked with no log entries that year.
  - A practice in the management plan that is not ticked and has no entries.
  - A practice supported only by entries with no photos.
  - Census ticked on harvest records alone.
  - Log entries in the report year that are excluded from the report.

**Builds on.** The shared evidence function (0a); the report's existing
"Update from Activity Log" and its dialog.

**Done when.** A report with each problem above shows it with a working link,
a clean report shows "Nothing found", and the panel says plainly that it
checks the paperwork, not whether the practices met the required level.

**Open questions.**
- Which owner fields does your appraisal district treat as required?
- Should "no photos" be a warning at all, or only a note?

---

## Milestone 2: Plan-versus-actual tracker

**Why.** The ring counts practices that have at least one entry. The plan
commits to more than that: three spotlight counts, feeders kept filled, so
many nest boxes checked. The Census Campaign page already tracks this for one
practice; this generalises it.

**What.**

- **2a. Targets.** (M) For each practice in the plan, the owner can add
  yearly targets: a short label, a number, a unit (entries, acres, counts,
  months with an entry), an optional window (for example August to October),
  and which entry type counts toward it. Targets are the owner's own; the app
  suggests none, because the required level depends on the plan and the
  regional guidelines.
- **2b. Progress.** (M) The home page shows each target with progress for the
  year ("Spotlight counts 2 of 3, window closes 15 Oct"). The ring's chips
  show a practice as complete only when its targets are met, and as started
  when there are entries but targets remain.
- **2c. Reminders.** (S) A target with a window puts an item on the Season
  Calendar when the window opens and again shortly before it closes if the
  target is unmet.
- The readiness check (milestone 1) gains "target not met" lines.

**Builds on.** `plan.qualifyingActivities`, the Census Campaign's count
tracking, the home calendar and reminders, the evidence function (0a).

**Data change.** A new `targets` list in the stored data, synced and exported
like the rest. This is the first milestone that changes the data shape, so it
should follow 0c.

**Done when.** A target can be added, edited and removed; progress is correct
for each unit; a census campaign's counts satisfy a matching target without
double entry; an unmet target shows on the calendar and in the readiness
check; a backup made before this milestone still imports.

**Open questions.**
- Do targets belong on the Management Plan page (they are commitments) or in
  Settings (they are not part of the printed PWD 885)?
- Should targets carry over to the next year automatically?
- "Months with an entry" suits feeders and water; is there a practice it
  misrepresents?

---

## Milestone 3: Year-by-year compliance history

**Why.** An appraisal district can ask whether the land has kept qualifying.
The data to answer is already in the log; no page shows it.

**What.** One printable page: practices down the side, years across the top.
Each cell shows whether the practice was in that year's report, how many
entries and photos support it, and (after milestone 2) whether its targets
were met. A row under the table shows whether a report exists for the year.

**Builds on.** The evidence function (0a); the Trends page's year handling;
the print stylesheet.

**Done when.** The table matches the ring for the current year and the stored
reports for past years, prints on one page for up to ten years, and links
each cell to the filtered Activity Log.

---

## Milestone 4: Field capture on a phone

**Why.** Everything depends on entries being logged when the work happens.
The app works offline, but it cannot be installed, and pinning a location
means finding yourself on an aerial photo.

- **4a. Install to the home screen.** (S) Add a web app manifest and icons so
  the app installs on Android and iOS, opens full screen and offline. Pairs
  with 0b: an installed app is also the case where the browser keeps the data.
- **4b. Quick entry.** (S–M) One tap from the home page to "photo first":
  take or pick a photo, choose the type, save. Date and time default to now;
  everything else can be filled in later from the entry's card.
- **4c. Use my location.** (M–L) Entry locations are stored as a position on
  the property image, not as coordinates, so GPS needs the image tied to the
  ground first.
  - In Settings → Property, mark two or three spots on the image and give
    each its coordinates (stand there and tap "I'm here", or type them in).
  - Entries then get a "Use my location" button that drops the pin, with the
    reported accuracy shown, and a clear message when the position falls
    outside the image.
  - Replacing the property image keeps working through the existing
    realignment step.

**Done when.** The app installs on an Android phone and an iPhone and opens
offline; a photo-first entry takes three taps; with the image calibrated, a
pin placed by GPS lands within the reported accuracy of the true spot at
three test points.

**Open questions.**
- Is an aerial photo accurate enough for two reference points, or should
  three be required to correct rotation and skew?
- Which phones do you and anyone else logging actually use?

---

## Milestone 5: Overview map page in the report

**Why.** PWD 888 asks for supporting documentation such as maps. The printed
report already shows each entry's own location; it has no single map of the
year.

**What.** An optional page in the printed report: the property image with
the year's pins coloured by practice, census routes drawn, and a legend with
counts. A tick box in the report editor turns it on.

**Builds on.** The Property Map's pin and route drawing; the report print's
existing use of property images.

**Done when.** The page prints legibly in black and white as well as colour,
shows only entries included in the report, and is left out when the property
has no image or the year has no pinned entries.

---

## Milestone 6: Map zooming on desktop and phone

**Why.** Placing or finding a pin means working on an aerial photo of the
whole property, where a feeder or a gully is a few pixels wide. Zooming is
uneven today:

- The entry location picker (Activity Log) zooms only with its + and −
  buttons, in fixed steps up to 6×, and the photo starts fitted to 65% of the
  window height, so it is small on a wide screen and tiny on a phone.
- The Map page has no zoom at all.
- The realignment step in Settings has its own 1×, 2× and 4× buttons.

**What.** One shared zoom-and-pan behaviour for all three.

- *Desktop widths.* Wheel or trackpad zooms toward the cursor; drag pans;
  double-click zooms in; + and − keys work; the photo uses the space a wide
  window has.
- *Phone widths.* Pinch zooms toward the fingers; one finger pans without
  dropping a pin by accident (a tap places it, a drag does not); the buttons
  are large enough to hit; the page behind does not scroll or zoom instead.
- Pins and labels keep their on-screen size while the photo scales, and the
  zoom level and position survive placing a pin.

**Done when.** On a desktop window and on a phone, a pin can be placed within
a few metres' worth of pixels on a full-property photo without using the
buttons, and the Map page can be zoomed and panned the same way.

**Open questions.**
- Which map bothers you most: the entry picker, the Map page, or both?
- Should a phone open the picker already zoomed in around the last pin
  placed, since consecutive entries are often in the same area?

---

## Not scheduled

These came out of the review but do not move the filing goal enough to place
yet.

- **More than one property.** One browser holds one property. Supporting
  several touches storage, sync and every page. (L)
- **Shared logging.** A second person can contribute only by sharing the
  Google account. Doing this properly needs a different sync model. (L)
- **Trail-camera bulk import.** Read dates from photo files and create
  Sighting entries in bulk. Helps Buck Watch more than the paperwork. (M)

## Related work outside this plan

The review also left bug fixes and usability items that are not new features:
failed reads shown as empty data, an image upload that can hang, the activity
log breaking on a malformed imported entry, keyboard access, form labels, the
activity log's year filter, phone layout, and making sync failures visible.
