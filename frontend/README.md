# Frontend — Shaadi Seating Studio

React 19 + TypeScript + Vite 8 application pairing a procedural **Three.js 3D winter glasshouse pavilion** with an accessible **2D SVG floorplan fallback**, Hinglish quick-rule drafting, Chaos Cap candidate review, CSV roster import/export, and optimistic-concurrency API synchronization.

## Tech Stack

- **UI & Build:** React 19.2, TypeScript 5.8 (`strict`, `noUncheckedIndexedAccess`), Vite 8, Tailwind CSS 4, `lucide-react`
- **3D Rendering:** Three.js 0.187 (`OrbitControls`, `RoomEnvironment`, `PMREMGenerator`, `EffectComposer`, `UnrealBloomPass`, `OutputPass`, `mergeGeometries`)
- **Typography:** Cormorant Garamond (editorial display) & Plus Jakarta Sans (UI)
- **Testing:** Vitest 4, React Testing Library, `@testing-library/user-event`, `jsdom`

## Directory Structure

```text
frontend/
├── index.html                  # App metadata & Google Fonts
├── public/favicon.svg          # Lotus brand mark
└── src/
    ├── App.tsx                 # Top-level workspace layout & modal orchestration
    ├── styles.css              # Editorial theme tokens, glass-panel chrome & responsive rules
    ├── types/contracts.ts      # TypeScript mirrors of backend Pydantic contracts
    ├── api/
    │   ├── client.ts           # Typed fetch wrapper with AbortSignal & ApiClientError
    │   └── client.test.ts      # 7 API contract tests
    ├── hooks/
    │   └── useEventFlow.ts     # Async state machine: polling, stale detection & cleanup
    ├── components/
    │   ├── Topbar.tsx          # Brand bar, sync status, Chaos Cap selector, Reset & Late RSVP
    │   ├── Sidebar.tsx         # Rules & Guests tabs, Hinglish quick-rule bar, search & CRUD
    │   ├── VenuePanel.tsx      # 3D/2D stage, camera toolbar, table inspector & summary footer
    │   ├── CandidateReview.tsx # Diff review dock, movement budget bar & recovery actions
    │   ├── PlanProof.tsx       # Verification popover backed by persisted plan + job metadata
    │   ├── ConstraintEditor.tsx# Typed rule form (Keep Apart, Min Comfort, Prefer Warm, Lock)
    │   ├── AddFamilyModal.tsx  # Add household modal with wheelchair & priority toggles
    │   ├── ImportCsvModal.tsx  # CSV upload, validation preview & Replace/Append mode picker
    │   └── Modal.tsx           # Portal dialog with Escape key & focus restoration
    └── venue/
        ├── adapter.ts          # Projects EventSnapshot + Plan into VenueModel + central aisle offset
        ├── scene.js            # Procedural Three.js pavilion (daylight/dusk, thermal halos, arcs)
        ├── scene.d.ts          # Type definitions for scene.js
        ├── SceneView.tsx       # React bridge with WebGL fallback & full GPU resource disposal
        ├── FloorplanSvg.tsx    # Interactive keyboard-accessible 2D SVG floorplan & diff arcs
        ├── ruleSuggestions.ts  # Local English/Hinglish rule draft parser (never auto-saves)
        ├── partyCsv.ts         # RFC-style CSV parser, validator & template generator
        ├── csv.ts              # Active plan CSV exporter with formula-injection neutralization
        ├── diff.ts             # Converts PlanDiff into 3D scene highlights & move arcs
        └── chaos.ts            # Chaos Cap presets [0, 10, 20, 50, null] & recovery helper
```

## Key Features

### Dual-Engine Venue Visualization

- **3D Glasshouse Pavilion (`venue/scene.js`):** procedural lawn and flagstone textures, mandap with stylized porcelain-and-terracotta figures and brass urlis, patio heaters with soft amber light pools, cold draught fan at the open lawn entrance, HTML-projected table tags, and animated movement arcs for candidate plans.
- **Camera Presets:** `3D View` (`glasshouse`), `Aisle`, `Top View`, and `Mandap`, plus zoom buttons, table focus (`double-click` or **Focus**), and rule highlight framing.
- **Lighting & Overlays:** toggle between **Daylight** and **Golden Dusk** (respects `prefers-reduced-motion`), toggle **Thermal zones** halos, and cycle **Table tags** (`Minimal` → `Detailed` → `Off`).
- **2D SVG Fallback (`FloorplanSvg.tsx`):** automatically activated if WebGL initialization fails or context is lost, and selectable directly via **2D SVG**. Supports keyboard navigation, zone coloring (`Warm` ≥ 76, `Neutral` 43–75, `Draught` ≤ 42), accessibility markers, lock dots, and dashed movement arcs.

### Hinglish Quick-Rule Suggestions (`venue/ruleSuggestions.ts`)

Runs 100% locally in the browser and **always opens a draft in `ConstraintEditor`** — nothing is saved until confirmed:
- `"Mehta aur Kapoor alag"` → `separate` (hard)
- `"Gupta ji heater ke paas"` → `prefer_warm` (soft)
- `"Lock Table T08"` → `lock_table` (hard)
- `"Comfort at least 70 for Gupta"` → `min_comfort` (hard)

### Resilient Event Flow (`hooks/useEventFlow.ts`)

- Polls `GET /jobs/{jobId}` every `1000 ms` with `AbortController` cleanup on unmount or reset.
- Preserves the live active plan while solving or reviewing candidates.
- Handles `INFEASIBLE_WITH_CHAOS_CAP` with one-click recovery (e.g., **Try Cap 20** after `K = 0` fails).
- Detects `409 Conflict` / rule or roster mutations and marks open candidates outdated (`STALE`).
- Automatically cleans up an unassigned canonical late-arrival party (`P111`) when cancelling or discarding a late-RSVP review (never touches a party already seated in the active plan).

### CSV Import & Export Contracts

- **Import (`venue/partyCsv.ts`):** handles UTF-8 BOM, CRLF/LF, quoted fields, escaped quotes, flexible booleans (`true`/`false`, `yes`/`no`, `1`/`0`), row-level validation preview, and `Replace` vs `Append` modes. Required headers:
  ```csv
  party_name,size,wheelchair_count,elderly,draught_sensitive,infant
  ```
- **Export (`venue/csv.ts`):** exports the **active** plan sorted by table and party ID, neutralizing spreadsheet formula prefixes (`=`, `+`, `-`, `@`, tab, CR) in both exported plans and downloadable templates.

## Local Setup & Commands

```bash
cd frontend
npm install

# Configure the backend API Gateway URL
cp .env.example .env.local
# Edit .env.local -> VITE_API_BASE_URL=https://<api-id>.execute-api.<region>.amazonaws.com

# Start development server (http://localhost:5173)
npm run dev

# Typecheck, run tests, and build production bundle
npm run typecheck
npm test
npm run build
npm run preview
```

## Verification Status

- **TypeScript (`tsc --noEmit`):** 0 errors
- **Vitest (`npm test`):** **49 / 49 tests passing** across 9 test files (`App.test.tsx`, `client.test.ts`, `CandidateReview.test.tsx`, `PlanProof.test.tsx`, `adapter.test.ts`, `csv.test.ts`, `diff.test.tsx`, `partyCsv.test.ts`, `ruleSuggestions.test.ts`)
