# DOERA AI — Local Service Research Audit Report

## Executive Summary

The Local Service Research pipeline is architecturally sound in its use of real data sources (OSM Overpass, Nominatim, Photon, MongoDB catalog). However, six distinct classes of bugs and gaps produce the reported symptoms: results outside the requested radius, incorrect category classification, missing categories in the catalog, uncontrolled Nominatim POI fallback, flawed radius-filter logic (the "28 km in a 15 km search" bug), and minor UI label issues.

The five protected features — Document Intelligence, Data Analytics/Visualization, Image Understanding, Multi-Agent Planning, and Email Assistant — are completely separate pipeline branches controlled by `universalIntentService.js`, the orchestrator, and dedicated agents (`documentAgent.js`, `dataAnalysisAgent.js`, `visionAgent.js`, `planningAgent.js`, `communicationAgent.js`). None of them share code with the Local Service Research pipeline and must not be touched.

---

## Complete File Inventory

| File | Role |
|------|------|
| `backend/src/agents/localServiceAgent.js` | Thin wrapper; calls `localServiceResearcher.researchLocalServices()` and shapes the agent output object |
| `backend/src/agents/locationAgent.js` | Handles route planning and generic place discovery; not on the main local-service path |
| `backend/src/agents/orchestratorAgent.js` | Routes `LOCAL_RESEARCH` intent to `LocalService` agent; also invokes `Location` and `Comparison` as follow-ons |
| `backend/src/agents/discoveryAgent.js` | Secondary entry path; calls `placesAdapter.searchServices()` with keyword-only Nominatim queries and no OSM-tag filtering |
| `backend/src/services/localServiceResearcher.js` | **Core engine** — 2,700+ lines. Contains: `extractResearchParameters`, `discoverProviders`, `searchOverpassProgressive`, `parseOverpassElement`, `parseNominatimPlace`, `parsePhotonPlace`, `isProviderRelevantToCategory`, `annotateVerificationLabels`, `evaluateProviders`, `buildRecommendation`, `buildLocationMapData`, `processFollowUp` |
| `backend/src/services/locationService.js` | Geocoding (Nominatim → Photon fallback), reverse geocoding, OSRM routing, `searchPlacesFromPrompt` (used by `locationAgent`) |
| `backend/src/integrations/placesAdapter.js` | Nominatim keyword search + DuckDuckGo HTML scraping; used by `discoveryAgent` |
| `backend/src/integrations/browserAdapter.js` | Optional Playwright web verification; not on the core path |
| `backend/src/services/nlp/geoUtils.js` | `validateCoordinates`, `haversineDistance`, `formatDistance` — the Haversine implementation |
| `backend/src/services/nlp/requestUnderstanding.js` | `classifyLocalRequest` — extracts category, count, radius, location phrase, business name from NL text |
| `backend/src/services/nlp/textNormalizer.js`, `entityExtractor.js`, `intentClassifier.js` | NLP utilities consumed by `requestUnderstanding.js` |
| `backend/src/services/globalLocation/categories.js` | Category→OSM-tag registry for the `GlobalPlace` / PBF import pipeline (separate from `LOCAL_CATEGORY_CATALOG`) |
| `backend/src/services/globalLocation/searchService.js` | MongoDB `$geoNear` / `$geoWithin` search against imported PBF data (`GlobalPlace` model) |
| `backend/src/services/globalLocation/requestParser.js` | Parses global location requests for the PBF-import search path |
| `backend/src/config/osmVerifiedDirectory.js` | Static Coimbatore OSM fallback cache (cinemas, mobile repair, laptop repair, hospitals, restaurants) used when live APIs are rate-limited |
| `backend/src/models/BusinessPlace.js` | MongoDB model for imported OSM places (used by `searchBusinessCatalog`) |
| `backend/src/models/LocationSearchCache.js` | Search result TTL cache |
| `backend/src/models/GlobalPlace.js` | MongoDB model for PBF-imported global OSM data |
| `backend/src/controllers/chatController.js` | HTTP handler; calls `enrichLocationData` to geocode contacts missing coordinates; passes `userLocation` from request body to task context |
| `backend/src/services/universalResponseBuilder.js` | Shapes the final markdown response from task output |
| `frontend/src/components/Map/LocationMap.jsx` | Leaflet map; renders search-radius circle, search-origin marker, place markers; has Dark/Light toggle button |
| `frontend/src/components/Map/NearbyPlaces.jsx` | Renders a grid of `LocationResult` cards below the map |
| `frontend/src/components/Map/LocationResult.jsx` | Individual result card — renders name, address, source badge, rating, distance, Directions link |
| `frontend/src/components/Map/MapMarker.js` | `buildPopupContent` builds the Leaflet popup HTML; `createPlaceMarkerIcon`, `createWaypointIcon`, `createUserLocationIcon` |
| `frontend/src/components/Message/MessageItem.jsx` | Embeds `LocationMap` and `SpreadsheetChart` in AI message bubbles |
| `backend/tests/localServiceResearch.test.js` | Existing test file (integration, hits live APIs) |
| `backend/tests/localServiceCategoryRouting.test.js` | Tests category detection routing |
| `backend/tests/localServiceFollowUp.test.js` | Tests follow-up conversation handling |
| `backend/tests/localServiceOverpassAndLocality.test.js` | Tests Overpass and locality flows |

---

## Root Cause Analysis

### Bug 1 — Out-of-Radius Results (the "28.2 km in a 15 km radius" problem)

**Location:** `localServiceResearcher.js`, `discoverProviders()`, lines ~1360–1380 (the pool-filtering block after Overpass/Nominatim results are collected).

**Root cause:** The radius filter has a **two-tier logic flaw**. The strict filter runs only when `params.hasExplicitRadius === true`. When no explicit radius was stated in the query (e.g., "Find hospitals near me" without "within X km"), the code falls into the lenient branch:

```js
} else if (center && finalPool.some((c) => c.distanceKmNum !== null && c.distanceKmNum <= radiusKm * 1.5)) {
  const maxAllowedDist = Math.max(radiusKm * 1.5, 25);
  const filtered = finalPool.filter((c) => c.distanceKmNum === null || c.distanceKmNum <= maxAllowedDist || c.isBrandMatch);
```

The floor `Math.max(radiusKm * 1.5, 25)` means that even with `radiusKm = 15`, the effective cut-off becomes **25 km** (the constant wins). A result 28.2 km away passes through because `28.2 > 25` — but wait, 28.2 > 25, so it *would* be filtered. The real issue is the other escape hatch: `c.distanceKmNum === null` lets through any result whose distance could not be calculated, plus `c.isBrandMatch` lets brand results through regardless of distance. Combined with Nominatim returning globally-scoped results when the viewbox is too loose (see Bug 3), results with `distanceKmNum = null` are accepted uncritically.

The secondary issue: `maxAllowedDist = Math.max(radiusKm * 1.5, 25)` effectively expands a 10 km or 15 km radius to 25 km silently and permanently without any user-visible warning.

**Fix required:** Apply `radiusKm` as a hard cap for all searches that have a resolved center, regardless of whether the radius was explicit. Reserve the lenient expansion only for the case where zero results exist within the strict radius (and label those results clearly as outside the radius).

---

### Bug 2 — Category Classification Uses Keyword Matching as the Only Gate for Nominatim/Photon Results

**Location:** `localServiceResearcher.js`, `isProviderRelevantToCategory()`, lines ~1430–1470.

**Root cause:** Overpass results have correct OSM tags and pass the strict `osmType` check. Nominatim and Photon results, however, often return an `osmType` that is a *broader* OSM type (e.g., `amenity`, `shop`) rather than the specific subtype (e.g., `hospital`, `hairdresser`). The `parseNominatimPlace` function sets `osmType = place.type` (which Nominatim may set to `house`, `place`, `yes`, or the specific tag value) and `osmClass = place.class`.

The `allowedOsmTypes` list in `LOCAL_CATEGORY_CATALOG` checks only `place.type` (the value), not `place.class` (the key). For example, a hospital returned by Nominatim may have `class: 'amenity'`, `type: 'hospital'` — this works. But a clinic may come back with `class: 'healthcare'`, `type: 'clinic'` — also works. The mismatch happens for edge cases where Nominatim returns `type: 'yes'` or a generic building type, forcing the filter to fall back to the `positiveNamePattern` regex.

The more serious problem is that the **Nominatim keyword search in `discoverProviders()` step 3** passes raw OSM tag expressions like `[amenity=hospital]` as search *query strings* to the Nominatim free-text `/search` endpoint. Nominatim does not parse `[amenity=hospital]` as a structured tag filter — it treats it as a text string and attempts a fuzzy match. This causes Nominatim to return unrelated results (e.g., buildings near a street named "Hospital Road").

The correct Nominatim structured search uses `amenitytag=hospital` or ideally the Overpass API for tag-based POI discovery. The existing code already uses Overpass correctly in `searchOverpassProgressive` — but the Overpass step is bypassed when `catalogSufficient = true`, and the subsequent Nominatim step passes OSM tag expressions as literal search strings.

**Fix required:** Remove OSM tag expressions (e.g., `[amenity=hospital]`) from the Nominatim query loop. Use only plain `searchTerms` (e.g., `'hospital'`, `'clinic'`) in the Nominatim queries. The structured OSM-tag based discovery must go through Overpass exclusively. Add the Overpass-only path as the primary discovery mechanism before Nominatim.

---

### Bug 3 — Nominatim Used for POI Discovery Without Bounded Filtering

**Location:** `localServiceResearcher.js`, `discoverProviders()`, the fallback Nominatim loop at step 4 and step 3.

**Root cause:** When the viewbox-bounded search returns too few results, the code falls back to:
```js
const url = `${this.nominatimBase}/search?format=json&q=${encodeURIComponent(fallbackTerm + ' in ' + targetLocation)}&addressdetails=1&extratags=1&limit=15`;
```
This is a **global Nominatim text search** with no bounding box. For a query like `"hospital in Coimbatore"`, Nominatim may return the hospital in Coimbatore, IL, USA or a street named "Coimbatore Hospital Road" in a different country. No geographic distance filter is applied before these results enter the candidate pool. Because the Photon fallback in step 5 applies a `maxAllowedDist` only when a `center` is present, and the fallback Nominatim step (step 4) does not, results without valid coordinates can enter without any distance check.

**Fix required:** The fallback Nominatim search must also apply the viewbox, or at minimum, calculate and enforce the Haversine distance immediately after parsing each result and reject anything beyond `radiusKm * 2`. Never pass results with `distanceKmNum === null` through the radius filter silently.

---

### Bug 4 — Missing Categories in `LOCAL_CATEGORY_CATALOG`

**Location:** `localServiceResearcher.js`, `LOCAL_CATEGORY_CATALOG` array (lines ~20–210).

**Root cause:** The catalog is missing the following categories explicitly required by the task specification:

| Required Category | OSM Tags | Missing From Catalog |
|---|---|---|
| Tourist attractions | `tourism=attraction` | ✅ **Missing** |
| Museums | `tourism=museum` | ✅ **Missing** |
| Historical monuments | `historic=*` | ✅ **Missing** |
| Viewpoints | `tourism=viewpoint` | ✅ **Missing** |
| Zoos | `tourism=zoo` | ✅ **Missing** |
| Nature reserves | `leisure=nature_reserve` | ✅ **Missing** |
| Galleries | `tourism=gallery` | ✅ **Missing** |
| Theme parks | `leisure=theme_park` | ✅ **Missing** |
| Dental clinics | `healthcare=dentist`, `amenity=dentist` | ✅ **Missing** |
| Resorts | `tourism=resort` | Partial (in hotels entry as `allowedOsmTypes`) |
| Guest houses | `tourism=guest_house` | Partial |
| ATMs | `amenity=atm` | ✅ **Missing** (banks_atms has `amenity=bank` and `amenity=atm` in osmTags but no `matchPattern` for atm-only queries) |
| Libraries | `amenity=library` | ✅ **Missing** |
| Schools | `amenity=school` | ✅ **Missing** |
| Colleges | `amenity=college` | ✅ **Missing** |
| Universities | `amenity=university` | ✅ **Missing** |

Additionally, `requestUnderstanding.js` `CATEGORY_ALIASES` list is a subset of `LOCAL_CATEGORY_CATALOG` and does not include tourist-related, educational, or civic categories. A query like "Find tourist attractions near me" returns `null` from `classifyLocalRequest()` and `null` from `extractLocalCategory()`, causing the system to fall back to the generic `'local_services'` category key with no OSM tags, which produces unfiltered results.

**Fix required:** Add all missing categories to `LOCAL_CATEGORY_CATALOG` with correct OSM tag arrays, `allowedOsmTypes`, `matchPattern`, `positiveNamePattern`, and `rejectPattern`. Mirror the additions in `CATEGORY_ALIASES` in `requestUnderstanding.js`.

---

### Bug 5 — Geographic Boundary Validation is Not Enforced for Named-City Searches

**Location:** `localServiceResearcher.js`, `extractResearchParameters()`, the `extractedPlace` → geocoding block (lines ~850–880).

**Root cause:** When a user specifies an explicit location (e.g., "hospitals in London"), the code geocodes London to a single coordinate pair and builds a viewbox as `center ± (radiusKm / 111.0)` degrees. For a large area like London (spanning ~50 km), a 15 km radius around the city-centre coordinate misses most of the city. For a country-level query ("tourist attractions in Japan"), the geocoded center is a single point in Japan and the viewbox covers only ~135 km² — the rest of Japan is ignored.

The `searchService.js` (GlobalPlace path) handles this correctly using `region.geometry` and `$geoWithin`, but the `localServiceResearcher.js` path does not consult `GeographicRegion` or use a bounding box from Nominatim's `boundingbox` field.

Nominatim's `/search` response includes a `boundingbox` array (`[minLat, maxLat, minLng, maxLng]`) which correctly represents the administrative extent of a named place. This is not currently used.

**Fix required:** When geocoding an explicit named location, extract and store Nominatim's `boundingbox` field. Use this bounding box (not a fixed-radius circle) as the search area for Overpass queries. For radius + named-location queries, intersect the bounding box with the radius circle.

---

### Bug 6 — `placesAdapter.searchLiveWebDirectory` Fabricates Addresses

**Location:** `integrations/placesAdapter.js`, `searchLiveWebDirectory()`, lines ~110–140.

**Root cause:** The DuckDuckGo scraping fallback constructs addresses as hardcoded strings:
```js
address: `${location}, Tamil Nadu, India`,
```
This always appends "Tamil Nadu, India" regardless of the actual search location. A query for hospitals in London via this fallback would yield addresses like "London, Tamil Nadu, India". This violates the strict anti-hallucination policy.

Additionally, `location` is set to `null` for web results, so these results cannot be placed on the map (no coordinates).

**Fix required:** Remove the hardcoded `, Tamil Nadu, India` suffix. Mark web-scraped results as `addressUnverified: true`. Never display fabricated addresses on result cards. The DuckDuckGo scraping path should only be used when the query is a Coimbatore-region medical search and no OSM results are found, or should be removed entirely in favour of Overpass-only discovery.

---

### Bug 7 — `osmVerifiedDirectory.js` is Coimbatore-Only and Contains Approximate Coordinates

**Location:** `config/osmVerifiedDirectory.js`.

**Root cause:** The static fallback cache is scoped entirely to Coimbatore. For any non-Coimbatore search, `getOsmVerifiedPlaces()` returns `[]`. This is documented behaviour, but several entries in `laptop_repair` have approximate coordinates (`Express Chipset & Laptop Care: lat: 11.0183`, `TechCare Multi-Brand Laptop Solutions: lat: 11.0211`, `Sysnet Laptop Support Centre: lat: 11.0094`) lacking the precision of genuine OSM node IDs. These may be correct but cannot be independently verified from the round numbers.

This is a **minor quality issue**, not a critical bug. No fix is mandatory, but new entries should include the OSM node URL as a verifiable reference.

---

### Bug 8 — UI: "Dark" Label on Map Theme Toggle

**Location:** `frontend/src/components/Map/LocationMap.jsx`, lines ~186–196.

**Root cause:** The map theme toggle button renders:
```jsx
<span style={{ fontSize: '11px' }}>{tileMode === 'dark' ? 'Light' : 'Dark'}</span>
```
When the current tile mode is `standard`, the button shows "Dark" (meaning "switch to dark") — this is correct UX behaviour, not a bug. The label shows the *action*, not the current state.

However, the map `className` applies `theme-dark` or `theme-light` based on `tileMode`, and the initial `defaultTileMode` prop defaults to `'standard'`. When `LocationMap` receives `defaultTileMode='dark'` from a parent (not currently passed anywhere in `MessageItem.jsx`), the map starts in dark mode. This is not an active bug but could be confusing if the prop is set unexpectedly.

The label "Dark" appearing in the UI is intentional button labelling ("click to switch to Dark mode") and is **not a bug**. No change is needed here.

---

### Bug 9 — `svgDirections` / Raw Component Names in UI

**Investigation result:** A search through all frontend components for `svgDirections`, raw component names, or unrendered symbol literals found **no instances** in the current codebase. `MapMarker.js` renders an inline SVG `<polygon points="3 11 22 2 13 21 11 13 3 11"/>` for the directions button in popups — this is a compass/navigation icon, not a raw string. `LocationResult.jsx` uses the `<Navigation size={12} />` Lucide icon and renders the text "Directions" correctly.

The original report of `svgDirections` appearing in the UI was likely from an older version. The current frontend code does not expose raw component names.

---

### Bug 10 — `discoverProviders` Passes OSM Tag Syntax to Nominatim Text Search

**Location:** `localServiceResearcher.js`, `discoverProviders()`, the Nominatim loop (the `nominatimQueries` array at step 3).

**Root cause:**
```js
const nominatimQueries = [
  ...(Array.isArray(params.osmTags) ? params.osmTags : []),  // ← e.g. '[amenity=hospital]'
  ...searchTerms,
];
```
OSM tag expressions like `[amenity=hospital]` are appended directly to the query list and sent to Nominatim's `/search` endpoint as literal text. Nominatim ignores the brackets and treats `amenity=hospital` as a free-text query, returning results that mention those words in their display_name. This produces false positives (e.g., a street called "Hospital Road Amenity Complex") and reduces result relevance.

**Fix required:** Strip OSM tag expressions from the Nominatim query list. Only use plain English `searchTerms` for Nominatim text queries. All tag-structured queries must go through Overpass.

---

### Bug 11 — `extractLocalCategory` Generic Noun Extraction Is Overly Broad

**Location:** `localServiceResearcher.js`, `extractLocalCategory()`, the `genericMatch` block (lines ~225–245).

**Root cause:** The generic regex captures noun phrases like "three bookstores" and creates a `custom:bookstores` category with no OSM tags, no `allowedOsmTypes`, and no `rejectPattern`. The subsequent Overpass search skips entirely because `params.osmTags.length === 0`, falling through to unfiltered Nominatim text search only. This produces unchecked results for any custom category.

**Fix required:** When creating a custom category, attempt to map it to known OSM tags using a broader synonym table, or at minimum set a `positiveNamePattern` derived from the noun phrase itself. If no OSM tags can be derived, clearly label results as `unverified_candidate`.

---

### Protected Features Confirmation

The five protected features are entirely separated from the Local Service Research pipeline:

| Feature | Agent File | Intent Category | Shares Code With LSR? |
|---|---|---|---|
| Document Intelligence | `documentAgent.js` | `DOCUMENT_ANALYSIS` | No |
| Data Analytics / Visualization | `dataAnalysisAgent.js` | `DATA_ANALYSIS` | No |
| Image Understanding | `visionAgent.js` | `IMAGE_ANALYSIS` | No |
| Multi-Agent Planning | `planningAgent.js` | `MISSION_PLANNING` | No |
| Email Assistant | `communicationAgent.js` | `COMMUNICATION` | No |

All five are routed through `universalIntentService.understandRequest()` → `orchestratorAgent.plan()` → their respective agent. The orchestrator explicitly gates local research with `isLocalResearch` checks and excludes it from planning/document/data paths. None of these agents import from `localServiceResearcher.js`, `locationService.js`, `geoUtils.js`, or `placesAdapter.js`.

---

## Summary of Bugs Requiring Fixes

| # | Description | File(s) | Severity |
|---|---|---|---|
| 1 | Radius filter silently expands to 25 km floor, `null`-distance bypass | `localServiceResearcher.js` | Critical |
| 2 | OSM tag expressions sent as text to Nominatim | `localServiceResearcher.js` | Critical |
| 3 | Fallback Nominatim search has no geographic bounds | `localServiceResearcher.js` | High |
| 4 | 16 required categories missing from `LOCAL_CATEGORY_CATALOG` | `localServiceResearcher.js`, `requestUnderstanding.js` | High |
| 5 | No bounding-box enforcement for named-city/country searches | `localServiceResearcher.js` | High |
| 6 | DuckDuckGo fallback fabricates "Tamil Nadu, India" addresses | `placesAdapter.js` | Medium |
| 7 | Generic custom-category path has no OSM tags and no relevance filter | `localServiceResearcher.js` | Medium |
| 8 | Approximate coordinates in static Coimbatore fallback cache | `osmVerifiedDirectory.js` | Low |
