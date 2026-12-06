# DOERA AI — Backend Execution Engine

Production-grade Node.js, Express, LangGraph, and MongoDB execution engine powering **DOERA AI**: an autonomous real-world task assistant.

"Don't just ask AI. Let AI get it done."

---

## 1. Agentic Architecture (LangGraph)

Coordinated using `@langchain/langgraph` state graphs with human-in-the-loop checkpoints:

1. **Orchestrator Agent** (`orchestratorAgent.js`): Understands user requests, categorizes tasks (`LOCAL_SERVICE`, `REPAIR`, `DONATION`, `COMPLAINT`, `EDUCATION`), determines required toolsets, and establishes execution plans.
2. **Discovery Agent** (`discoveryAgent.js`): Finds source-listed providers using the MongoDB geospatial catalog and public OpenStreetMap data. No paid Google Places API or demo-provider fallback is used for location results.
3. **Communication Agent** (`communicationAgent.js`): Formulates professional outreach, prepares drafts, checks human approval gates, and dispatches via Gmail OAuth2 or WhatsApp Business Cloud API.
4. **Quotation Agent** (`quotationAgent.js`): Normalizes pricing, compares provider rate cards, and computes inspection and hourly fees without fabricating values.
5. **Scheduling Agent** (`schedulingAgent.js`): Intersects calendar free/busy slots with provider availability, locks appointment windows, and generates booking reference IDs.
6. **Verification Agent** (`verificationAgent.js`): Performs evidence validation, verifies delivery statuses, and compiles structured completion reports.
7. **Recovery Agent** (`recoveryAgent.js`): Diagnoses transient API faults, activates secondary provider failover, and enforces maximum retry limits.

---

## 2. Real-World Integrations

- **Local Business Discovery**: MongoDB 2dsphere catalog with OpenStreetMap Nominatim/Overpass fallback.
- **Email**: Gmail API OAuth 2.0 with AES-256-GCM token encryption and Nodemailer transport.
- **WhatsApp**: Official Meta WhatsApp Business Cloud API v21.0.
- **Calendar**: Google Calendar API OAuth 2.0 with free/busy conflict checking.
- **Browser Automation**: Playwright headless browser for public website extraction.
- **Automation Engine**: Bidirectional webhook integration with optional independent n8n runtime (bypassed when `ENABLE_N8N=false`).

---

## 3. Standalone Backend Deployment

The backend is completely decoupled and can be deployed directly to **Render**, **Railway**, or any Node.js host without running n8n:

1. **Build Command**: `npm install`
2. **Start Command**: `npm start`
3. **Environment**: Configure MongoDB Atlas URI in `MONGODB_URI` and JWT secret in `JWT_SECRET`. Leave `ENABLE_N8N=false`.

1. `User`: Authentication, roles, and safety authorization preferences.
2. `Conversation`: Thread management and metadata.
3. `Message`: User and AI message history.
4. `Task`: Full task lifecycle states (`RECEIVED` → `UNDERSTANDING` → `PLANNING` → `AWAITING_APPROVAL` → `EXECUTING` → `VERIFYING` → `COMPLETED` / `PARTIALLY_COMPLETED` / `FAILED` / `CANCELLED`).
5. `AgentExecution`: Granular latency, input, and output traces for each agent invocation.
6. `TaskEvent`: Chronological timeline events for live frontend streaming and auditing.
7. `ExternalContact`: Discovered real businesses, verified contact info, and status.
8. `Integration`: Encrypted OAuth tokens and external connection settings.
9. `Approval`: Human-in-the-loop authorization records.
10. `Notification`: Alerts emitted to the user.

---

## 4. API Reference

### Authentication
- `POST /api/auth/register` — Register new user
- `POST /api/auth/login` — Authenticate and receive JWT
- `POST /api/auth/logout` — End session
- `GET /api/auth/me` — Current user profile

### Chat & Messaging
- `POST /api/chat/message` — Send message and launch background task
- `GET /api/chat/conversations` — List conversation threads
- `GET /api/chat/conversations/:id` — Get conversation details and messages
- `DELETE /api/chat/conversations/:id` — Delete conversation

### Tasks & Execution
- `GET /api/tasks` — List active and historical tasks
- `GET /api/tasks/:id` — Get single task state
- `POST /api/tasks/:id/approve` — Approve pending human authorization gate
- `POST /api/tasks/:id/reject` — Reject proposed external action
- `POST /api/tasks/:id/cancel` — Cancel running execution
- `POST /api/tasks/:id/resume` — Resume interrupted task
- `GET /api/tasks/:id/events` — Retrieve event timeline

### Webhooks
- `POST /api/webhooks/n8n` — Receive updates from n8n workflows
- `POST /api/webhooks/gmail` — Receive Gmail push notifications
- `GET/POST /api/webhooks/whatsapp` — Meta Cloud API verification & message receiver

### Integrations
- `GET /api/integrations` — View connected status of external services
- `POST /api/integrations/gmail/connect` — Store encrypted Gmail OAuth credentials
- `POST /api/integrations/google-calendar/connect` — Store encrypted Calendar OAuth credentials

---

## 5. Automated Tests

Run the complete test suite:

```bash
npm test
```

## OpenStreetMap business catalog

The optional `BusinessPlace` catalog stores source IDs, import timestamps, and GeoJSON points with a `2dsphere` index. To load named places from a local Overpass JSON extract:

```bash
npm run import:osm -- C:\data\overpass.json
```

Run this from the backend directory with `MONGODB_URI` configured. The importer does not fetch extracts; it validates coordinates and maps recognized OSM tags to supported categories before upserting records. Geographic coordinates are stored in GeoJSON order `[longitude, latitude]`. OpenStreetMap data is licensed under ODbL; preserve source attribution and links when redistributing it. Imported listings can be stale and are not independently confirmed as currently operating.

## Global location foundation

The separate global catalog uses `geographic_regions`, `global_places`, `global_dataset_coverage`, and `global_dataset_imports`. It does not read or write the `BusinessPlace` catalog used by Local Service Research.

1. Synchronize extract metadata from the official Geofabrik index (this does not download PBF files):

   ```bash
   npm run sync:global-coverage
   ```

2. Obtain an extract manually from its verified Geofabrik URL, then import that local file by its index extract ID:

   ```bash
   npm run import:global-osm -- <extract-id> C:\data\region.osm.pbf [dataset-version]
   ```

   The importer streams the PBF in bounded blocks, records resumable import checkpoints, stages only categorized ways and relevant relation/node geometry, and never downloads datasets automatically. Use a separate worker/host with sufficient MongoDB Atlas storage for large extracts; do not run large imports inside Vercel functions. Geometry too large or incomplete to assemble is rejected rather than presented as a valid boundary.

   Custom clipped extracts can be registered without downloading or importing them. Provide a JSON manifest with a unique, version-specific `datasetId`, `name`, `sourceProvider`, public HTTPS `sourceUrl`, `sourceDatasetId`, `sourceDatasetVersion`, ISO-8601 `sourceSnapshotDate`, `datasetVersion`, `scope` (`CITY`, `DISTRICT`, `STATE`, `COUNTRY`, `CONTINENT`, or `CUSTOM_BOUNDARY`), optional `scopeRegionId` and ISO country/subdivision codes, a GeoJSON Polygon/MultiPolygon `coverageGeometry`, and `clippingMetadata` (`method`, `strategy`, `boundarySource`, `boundaryReference`). Manifests must also declare OpenStreetMap attribution and `ODbL-1.0`; an optional SHA-256 is checked against the local PBF. Register the local file as metadata only:

   ```bash
   npm run register:global-osm -- <manifest.json> C:\data\custom-region.osm.pbf
   npm run import:global-osm -- <custom-dataset-id> C:\data\custom-region.osm.pbf
   ```

   Both commands require `GLOBAL_POI_MONGODB_URI` to point exactly to the isolated `doera_poi_test` database. Registration validates the PBF, records its checksum and extent, and never overwrites an existing dataset ID. Use a new version-specific ID for a different clipped file. The importer rechecks the registered size and checksum before writing.

3. Search imported data:

   ```http
   POST /api/global-location/search
   Content-Type: application/json

   {"query":"Find hospitals in Japan"}
   ```

   Explicit locations use imported administrative boundaries and take priority over coordinates in the request. Near-me searches require coordinates sent by a client only after browser geolocation permission; the default radius is 5 km. Coverage is reported conservatively as `IMPORTED`, `PARTIALLY_IMPORTED`, or `NOT_IMPORTED`; an imported dataset is not evidence that every category or place is present. Search results are limited to POIs belonging to the successful import version associated with each record. Results include actual `[longitude, latitude]` coordinates and OpenStreetMap attribution, and imported records remain marked as not independently verified. “Popular” ranking is unavailable without a reliable popularity source.

The frontend exposes `searchGlobalLocations` for imported records and `searchLiveGlobalLocations` for a user-triggered public OpenStreetMap query. The imported-data `/search` endpoint remains unchanged; live queries use a separate endpoint:

   ```http
   POST /api/global-location/live-search
   Content-Type: application/json

   {"query":"Find museums in Singapore"}
   ```

Live search resolves explicit locations with Nominatim (Photon is used only if Nominatim is unavailable), then uses one bounded Overpass query for the requested OSM tags. Near-me searches require coordinates sent only after browser geolocation permission. Overpass requests return tags and element centers rather than full way/relation geometry, cap each response at 50 elements, use a 10-second query limit and 12-second request timeout, and retry transient failures at most twice with exponential backoff while honoring the provider's 2-second minimum interval. Successful results are cached for five minutes; the last successful result is retained for up to 30 minutes as a clearly labeled fallback. The cache uses the existing Redis service when `REDIS_URL` is configured and bounded in-memory storage otherwise; no MongoDB cache or new database connection is used. Provider failures produce a user-safe temporary-unavailability response, while empty and partial results are reported separately. Results remain explicitly non-exhaustive. The chat has a narrow deterministic route for general POI requests and follow-up “more” queries. Repair/service-provider, booking, and attachment requests continue through the existing chat routing and Local Service Research pipeline.

Live search is not an offline catalog and does not imply imported coverage. Place classification is based on actual OSM tags; provider results are not independently verified. Preserve `© OpenStreetMap contributors` attribution and ODbL 1.0 obligations.

Geofabrik's index identifies available extracts, not complete place coverage. A region can be recognized before its boundary or places have been imported. OpenStreetMap data is licensed under ODbL; preserve attribution and source links and review ODbL obligations before redistributing derived databases.
