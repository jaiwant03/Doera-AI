# Implementation Plan — DOERA AI Local Service Research Accuracy Fix

**Do NOT touch:** `documentAgent.js`, `dataAnalysisAgent.js`, `visionAgent.js`, `planningAgent.js`, `communicationAgent.js`, or any intent routing that is not `LOCAL_RESEARCH` / `LOCATION_DISCOVERY`. These files own the five protected features.

---

- [ ] 1. **Extend `LOCAL_CATEGORY_CATALOG` with all missing categories and fix OSM tag query list**

  Add 16 missing category entries to `LOCAL_CATEGORY_CATALOG` in `localServiceResearcher.js`: tourist attractions, museums, historical monuments, viewpoints, parks (already present — verify OSM tags), zoos, nature reserves, galleries, theme parks, dental clinics, resorts (standalone), guest houses (standalone), ATMs (standalone), libraries, schools, colleges, universities. Each entry must include `key`, `serviceCategory`, `categoryTitle`, `searchTerms`, `osmTags` (using the `[key=value]` format already established), `allowedOsmTypes`, `rejectOsmTypes`, `positiveNamePattern`, `matchPattern`, and `rejectPattern`.

  Simultaneously fix `discoverProviders()`: replace the `nominatimQueries` array construction so it no longer includes `params.osmTags` entries (which are `[amenity=hospital]` style strings). The array must contain only `searchTerms` plain-text strings. OSM-tag-based discovery must flow through `searchOverpassProgressive` exclusively.

  Mirror all new category keys and their plain-English aliases in `CATEGORY_ALIASES` in `backend/src/services/nlp/requestUnderstanding.js` so that `classifyLocalRequest()` returns a valid category for every new category.

  Files to modify:
  - `backend/src/services/localServiceResearcher.js` — `LOCAL_CATEGORY_CATALOG` array and `discoverProviders()` Nominatim query loop
  - `backend/src/services/nlp/requestUnderstanding.js` — `CATEGORY_ALIASES` array

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceCategoryRouting` — existing category routing tests pass and new categories resolve correctly.

---

- [ ] 2. **Fix the radius filter — eliminate the 25 km floor and the `null`-distance bypass**

  In `localServiceResearcher.js`, `discoverProviders()`, replace the two-tier radius filter with a single consistent rule:

  - When `params.center` is set (i.e., any search with a resolved location, whether the user said "within X km" or not), apply `radiusKm` as a hard maximum for all results whose `distanceKmNum` is not `null`. Never use `Math.max(radiusKm * 1.5, 25)` as the cutoff.
  - Results with `distanceKmNum === null` (coordinates could not be parsed) must be **rejected**, not silently included. Set `distanceKmNum = null` results to status `rejected` and exclude them from `retained`.
  - `isBrandMatch` results that exceed the radius must still be excluded from `retained`. Display them separately with a `brandNotFoundNotice` message, as already done, but do not include them in the returned providers list.
  - When the user does **not** explicitly state a radius and fewer than `targetCount` verified results exist within `radiusKm`, do not silently expand. Instead, return only the verified results and append the message: `"Only N verified matching places were found within the [radius] km search area."` (using the already-present `searchState: 'PARTIAL_RESULTS'` path).
  - Apply the same `radiusKm` cap to all Photon results (the `maxAllowedDist` currently passed to `parsePhotonPlace` is `radiusKm * 2.5` — change this to `radiusKm` exactly when `params.hasExplicitRadius` is true, and `radiusKm * 1.2` otherwise).

  Verify the fix by confirming that the existing test at `backend/tests/localServiceOverpassAndLocality.test.js` still passes, then add a fixture-based test: a mock result at distance 28.2 km must be excluded when radius is 15 km.

  Files to modify:
  - `backend/src/services/localServiceResearcher.js` — the radius filter block inside `discoverProviders()` (the section after `// Distance filtering: strict...`)

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearch` — radius-related assertions pass, specifically that no result with `distanceKmNum > radiusKm` appears in `result.providers`.

---

- [ ] 3. **Fix geographic boundary validation for named-city and country/continent searches**

  In `localServiceResearcher.js`, `extractResearchParameters()`, modify the geocoding block for `extractedPlace` to:

  1. After calling `locationService.geocode(extractedPlace)`, extract the Nominatim `boundingbox` field. The `locationService.geocode()` function in `locationService.js` currently discards `boundingbox` from the Nominatim response — add `boundingbox` to the returned geocode result object.
  2. Store the bounding box as `params.boundingBox = { minLat, maxLat, minLng, maxLng }` (parse the Nominatim `boundingbox` array which is `[south, north, west, east]`).
  3. In `discoverProviders()`, when `params.boundingBox` is set, construct the Overpass bounding box from `params.boundingBox` instead of the fixed `center ± radiusKm/111` formula. Overpass `around:` queries use the center point; for named-area searches use Overpass's `[bbox:south,west,north,east]` global filter instead of `around:`.
  4. For the Nominatim viewbox in step 3, use `params.boundingBox` values directly instead of the computed `delta`.

  This corrects both country-level searches (Japan, Europe) and large-city searches (London) where the current fixed-radius viewbox misses most of the requested area.

  For continent-level searches (e.g., "Find places in Europe"), set `radiusKm` to `null` and use only the bounding box. Never fabricate a center point for a continent.

  Files to modify:
  - `backend/src/services/locationService.js` — `geocode()`: add `boundingbox` field to returned result
  - `backend/src/services/localServiceResearcher.js` — `extractResearchParameters()` geocoding block; `discoverProviders()` viewbox and Overpass bounding logic

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearch` — the existing tests continue to pass. Manually test that "tourist attractions in Japan" returns results whose coordinates fall within Japan's bounding box (lat 24–46, lng 122–146).

---

- [ ] 4. **Enforce strict category validation — OSM tag match required for Overpass; keyword match for Nominatim/Photon as `unverified_candidate` only**

  In `localServiceResearcher.js`:

  1. Modify `annotateVerificationLabels()` to set `categoryVerificationStatus` to one of three values: `'verified_match'` (OSM tag confirmed), `'unverified_candidate'` (name keyword match only, no OSM tag), or `'rejected'` (failed reject pattern or no positive match). Currently `categoryVerified` is a boolean — extend it to this three-state field.
  2. Modify `evaluateProviders()` to separate results into `confirmed` (verified_match) and `candidates` (unverified_candidate). Return both arrays. `result.providers` must contain **only** verified_match results. `result.unverifiedCandidates` contains the rest.
  3. Update `buildRecommendation()` to operate only on `confirmed` results.
  4. Update `buildLocationMapData()` to build map pins only from `confirmed` results.
  5. In `localServiceResearcher.researchLocalServices()`, add `unverifiedCandidates` to the returned object. In `universalResponseBuilder.js` (the response shaping layer), if `unverifiedCandidates.length > 0`, append a clearly-labelled section: `"**Other nearby places (not verified as [category]):**"`.

  Strict rejection rule: a result that has only a keyword match in its name (e.g., "Police Station Hospital Road") but whose `osmType` is not in `allowedOsmTypes` must be classified `'unverified_candidate'`, not `'verified_match'`.

  Files to modify:
  - `backend/src/services/localServiceResearcher.js` — `annotateVerificationLabels()`, `evaluateProviders()`, `buildRecommendation()`, `buildLocationMapData()`, `researchLocalServices()` return value
  - `backend/src/services/universalResponseBuilder.js` — handle `unverifiedCandidates` in the local service result section

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearch` — existing tests pass. Add fixture test: a provider with `osmType: 'administrative'` and name containing "hospital" must appear in `unverifiedCandidates`, not in `providers`.

---

- [ ] 5. **Fix location handling — explicit location always overrides device geolocation; near-me only uses browser geolocation**

  In `localServiceResearcher.js`, `extractResearchParameters()`:

  1. The current logic already prioritises `extractedPlace` over `isNearMe` correctly (the `if (extractedPlace)` branch runs before the `else if (isNearMe)` branch). However, the `isNearMe` regex:
     ```js
     !/\b(?:near|of)\s+(?!me\b|here\b|my\b)[a-z0-9]/i.test(lower)
     ```
     has a bug: `\b(?:near|of)\s+` will match "near Coimbatore" and correctly set `isNearMe = false`, but it will also match "thereof" or "offer" because `of` is a short word that appears in many contexts. Use a more specific pattern: check explicitly for `\bnear\s+[A-Za-z]` (with a named location following "near") rather than the generic `/\b(?:near|of)\s+(?!me\b|here\b|my\b)/`.

  2. Remove the fallback in step 3 (the `else if (validateCoordinates(userLocation?.lat, userLocation?.lng).valid)` branch that uses the session `userLocation` as a default). This branch silently uses whatever device coordinates were last sent to the server, even for explicitly-named-location queries. This is the root cause of "Coimbatore results for a London query" when the user's browser sent Coimbatore coordinates in an earlier message in the same session.

     **Decision:** Only use `userLocation` coordinates when `isNearMe === true`. When a named location is provided, use only the geocoded coordinates. Remove step 3 entirely and merge its intent into step 2 (the `isNearMe` branch already handles the case where `userLocation` has valid GPS coordinates).

  3. If neither an explicit location is found nor `isNearMe` is true, return `isLocationRequired: true` with `locationReason: 'UNSPECIFIED'`. Never default to any city.

  Files to modify:
  - `backend/src/services/localServiceResearcher.js` — `extractResearchParameters()` location resolution logic (the `isNearMe` regex and the step 2/3 logic)

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearch` — tests that use explicit location (e.g., "hospitals in London") must not return Coimbatore-coordinate results.

---

- [ ] 6. **Fix `placesAdapter.searchLiveWebDirectory` — remove hardcoded Tamil Nadu address fabrication**

  In `integrations/placesAdapter.js`, `searchLiveWebDirectory()`:

  1. Replace `address: \`${location}, Tamil Nadu, India\`` with `address: location` (use only the user-provided location string).
  2. Add `addressVerified: false` flag to web-scraped results so downstream code can display them with a disclaimer.
  3. Restrict the DuckDuckGo scraping path to queries where `location` matches Coimbatore/Tamil Nadu patterns (the same guard that `osmVerifiedDirectory.js` uses), since the scraping currently only produces useful results for Indian medical institutions. For all other locations, return `[]` and let Overpass handle discovery.

  Files to modify:
  - `backend/src/integrations/placesAdapter.js` — `searchLiveWebDirectory()`

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearch` — no test result address contains the string "Tamil Nadu" unless the search location is actually Tamil Nadu.

---

- [ ] 7. **Fix duplicate removal — use stable OSM ID as primary deduplication key**

  In `localServiceResearcher.js`, `discoverProviders()`:

  The current deduplication uses `place.businessName.toLowerCase()` as the key in `seenNames`. This fails when two OSM nodes have the same name but are different locations (e.g., two branches of "Apollo Pharmacy"), and it also fails to deduplicate the same place found by both Overpass and Nominatim (Nominatim returns a formatted name, Overpass returns `tags.name` — these may differ slightly).

  Replace the name-based key with a composite key:
  - For Overpass results: use the OSM element ID (`el.id` as a string). This is unique per physical place.
  - For Nominatim results: use the `place_id` from the Nominatim response (`place.place_id.toString()`).
  - For Photon results (which include `osm_id` in `feature.properties`): use `${props.osm_type || 'N'}${props.osm_id}`.
  - Fallback when IDs are unavailable: use a geo-hash of `Math.round(lat * 10000) + ',' + Math.round(lng * 10000)` combined with the name's first 20 characters. This covers the "within ~50m" criterion from the requirements.

  Pass the OSM element ID through `parseOverpassElement`, `parseNominatimPlace`, and `parsePhotonPlace` as `osmId`. Store it on the provider object. Update `buildSearchCacheKey` to not include the name in the deduplication set.

  Files to modify:
  - `backend/src/services/localServiceResearcher.js` — `parseOverpassElement()`, `parseNominatimPlace()`, `parsePhotonPlace()`, the `seenNames` Set logic in `discoverProviders()`

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearch` — no duplicate entries in `result.providers` for the same physical location.

---

- [ ] 8. **Fix source information integrity — `'Not available from source'` for all missing fields**

  In `localServiceResearcher.js`, `evaluateProviders()`, `buildRecommendation()`, and `processFollowUp()`:

  1. Any field that the source (OSM) does not provide must be explicitly set to `null` in the provider object — never to a fabricated value. This is already done for `rating` and `reviewsCount`. Extend the same treatment to `openingHours`, `phone`, `website`, and `address` (address must use only OSM address tags or the place name + location string — never the DuckDuckGo fallback "Tamil Nadu" string).
  2. In `processFollowUp()`, when referencing `p.distance || p.distanceKm`, this falls back to `undefined` if neither field is set, producing "undefined away" in the markdown. Add a null guard: use `p.distanceKm || p.distance || 'Distance unavailable from source'`.
  3. In `buildPopupContent` (`MapMarker.js`), the rating fallback currently renders "Rating not verified" — this is correct. No change needed there.
  4. In `LocationResult.jsx`, the rating fallback renders "No rating from source" — this is also correct.

  Files to modify:
  - `backend/src/services/localServiceResearcher.js` — `evaluateProviders()`, `processFollowUp()` distance fallback strings
  - `backend/src/services/universalResponseBuilder.js` — any field template that may render `undefined`

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearch` — no test output contains the string "undefined" in a rendered field value.

---

- [ ] 9. **Fix result count and quality — return only verified results, honest partial-result message**

  In `localServiceResearcher.js`, `researchLocalServices()`:

  After `evaluateProviders()` returns the split `confirmed` / `unverifiedCandidates` arrays (from item 4 above), the existing `searchState` logic already handles `'PARTIAL_RESULTS'` and `'NO_RESULTS'`. Adjust the response message text for each state:

  - `NO_RESULTS`: `"No verified [category] were found within the [radius] km search area of [location]. This may mean that none are present in the OpenStreetMap dataset for this area, or the search area is too small."`
  - `PARTIAL_RESULTS`: `"Only [N] verified [category] were found within the [radius] km search area. The requested [targetCount] could not be reached without including unverified or out-of-area results."`
  - Never backfill with `unverifiedCandidates` to reach `targetCount`. Never silently expand the radius.

  In `universalResponseBuilder.js`, use `result.searchState` to generate the appropriate header message rather than always rendering a full result list header.

  Files to modify:
  - `backend/src/services/localServiceResearcher.js` — `researchLocalServices()` result assembly block
  - `backend/src/services/universalResponseBuilder.js` — partial/zero result message handling

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearch` — tests that use `simulateZeroResults` return appropriate empty-result messages; tests that use `simulatePartialResults` return honest partial-result messages.

---

- [ ] 10. **Fix recommendation generation — only recommend from confirmed, in-radius results**

  In `localServiceResearcher.js`, `buildRecommendation()`:

  The function currently operates on the `providers` array passed to it, which after item 4 will only contain `confirmed` results. No structural change is needed here beyond ensuring the caller passes `confirmed` (not the full unfiltered pool). Verify this call site.

  Additionally, in `processFollowUp()`, the `BEST_AVAILABLE` and `GENERAL_FOLLOW_UP` branches reference `sortedByDist[0]` (the closest result). This is derived from `lastResearchResults.providers` stored at search time. After item 4, this cache will contain only confirmed results, so follow-up recommendations will automatically be from the verified set.

  Files to modify:
  - `backend/src/services/localServiceResearcher.js` — verify `buildRecommendation()` call site uses only confirmed providers

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceFollowUp` — existing follow-up tests pass.

---

- [ ] 11. **Fix map data — pins must match confirmed result list exactly; fix `showBusinessList` propagation**

  In `localServiceResearcher.js`, `buildLocationMapData()`:

  The function iterates `providers` (which after item 4 will be the confirmed list). No structural change needed there. Verify that `params.center` is always the actual search origin, not the centroid of results, when a center is available.

  In `localServiceAgent.js`, the `locationData` forwarded to the frontend currently comes from `result.locationData`. Verify this is never overridden by `chatController.js`'s `enrichLocationData()` function with a different coordinate set. `enrichLocationData` geocodes `task.externalContacts` addresses when `task.locationData` is absent — ensure it only runs when `task.locationData` is truly absent and not when it was intentionally set to `null` (follow-up mode).

  In `chatController.js`, `enrichLocationData()`: add a guard:
  ```js
  if (task.locationData === null) return null; // null means "no map" — do not regenerate
  ```
  Currently `null` falls through and may produce a geocoded map from contact addresses even when the presenter said no map should be shown.

  Files to modify:
  - `backend/src/controllers/chatController.js` — `enrichLocationData()` null guard
  - `backend/src/services/localServiceResearcher.js` — verify `buildLocationMapData()` center source

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearch` — map `places` array length equals `result.providers` length in every test case.

---

- [ ] 12. **Write fixture-based unit tests covering all fixed behaviours**

  The existing test file at `backend/tests/localServiceResearch.test.js` hits live APIs. Create a new test file `backend/tests/localServiceResearchUnit.test.js` that uses only controlled fixtures (no live Nominatim, no live Overpass, no live Photon calls). Use Jest's module mocking (`jest.mock`) to intercept `axios.get` and `axios.post`.

  Tests to include:

  a. **Radius filter — hard cap at `radiusKm`:** given a provider list with a mock result at 28.2 km and `radiusKm = 15`, confirm that result is excluded from `result.providers`.

  b. **Radius filter — `null`-distance rejection:** a provider with `distanceKmNum = null` must not appear in `result.providers`.

  c. **Category validation — OSM tag confirmed:** a provider with `osmType: 'hospital'` for a hospitals search is `categoryVerificationStatus: 'verified_match'`.

  d. **Category validation — name keyword only:** a provider with `osmType: 'administrative'` and name "Hospital Road Office" for a hospitals search is `categoryVerificationStatus: 'unverified_candidate'`, not in `result.providers`.

  e. **Category validation — rejected:** a provider with `osmType: 'restaurant'` for a hospitals search is excluded entirely.

  f. **New category — tourist attractions:** `extractLocalCategory('Find tourist attractions near me')` returns `{ key: 'tourist_attractions', osmTags: ['[tourism=attraction]', ...] }`.

  g. **Near-me priority:** when `userRequest = 'Find hospitals near me'` and `userLocation` has valid coordinates, the returned `params.center` matches `userLocation.lat/lng`.

  h. **Explicit location priority over device location:** when `userRequest = 'Find hospitals in London'` and `userLocation` has Coimbatore coordinates, the returned `params.center` is London's geocoded center (mocked), not Coimbatore coordinates.

  i. **Partial result message:** when `simulatePartialResults = true` and 3 results are returned with `targetCount = 5`, `result.searchState === 'PARTIAL_RESULTS'` and `result.providers.length === 3`.

  j. **Zero result message:** when `simulateZeroResults = true`, `result.searchState === 'NO_RESULTS'` and `result.providers` is an empty array.

  k. **Haversine correctness:** `haversineDistance(11.0168, 76.9558, 11.0342, 76.9274)` returns a value between 2.5 and 3.5 km (the known approximate distance between two Coimbatore landmarks).

  l. **Duplicate deduplication by OSM ID:** two Overpass elements with the same `id` but different names produce only one entry in the candidate pool.

  File to create:
  - `backend/tests/localServiceResearchUnit.test.js`

  Verify: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --testPathPattern=localServiceResearchUnit` — all 12 assertions pass with no live API calls.

---

## Dependency Order

Items 1 and 5 are independent of each other and can run in parallel. Items 2, 3, and 4 each depend on item 1 (the category catalog must be complete before testing category validation). Items 6, 7, 8, 9, and 10 depend on items 2, 3, and 4 (the radius fix and category validation must be in place before source integrity and result count behaviour can be verified correctly). Item 11 depends on items 4 and 9. Item 12 depends on all prior items.

Recommended implementation order: **1 → 5 → 2 → 3 → 4 → 6 → 7 → 8 → 9 → 10 → 11 → 12**.
