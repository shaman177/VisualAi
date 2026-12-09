# PlantGuard CMMS — Repository Audit (`docs/AUDIT.md`)

**Date:** 2026-12-09  
**Scope:** Full inventory of existing frontend, backend, database schema, 3D assets, tests, and local environment against the Master Prompt.

---

## 1. Environment & Tooling Status

- **Python:** `3.14.4` available on PATH. No `backend/.venv` directory exists yet.
- **Node / npm:** `Node v24.14.1` available; `package-lock.json` is present, but `node_modules/` is not installed yet (`tsc` and `eslint` are unavailable until `npm install` runs).
- **Database:** `backend/.env` does not exist; `backend/app/config.py` defaults to SQLite (`sqlite:///./cmms_dev.db`). Native PostgreSQL was not found under `C:\Program Files\PostgreSQL`.
- **Ollama:** Installed at `C:\Users\shama\AppData\Local\Programs\Ollama\ollama.exe`, currently not running/listening on `127.0.0.1:11434`.

---

## 2. What Exists (Verified & Reusable)

### 2.1 Frontend (`src/`)
- **Shell & Design System:**
  - `src/styles/tokens.css`, `src/styles/components.css`, `src/components/ui.tsx` (`PageHeader`, `Breadcrumbs`, `Badge`, `IdChip`, `RelativeTime`, `TableSkeleton`, `EmptyState`, `ErrorState`, `Pagination`, `ConfirmDialog`).
  - `src/components/AppShell.tsx`: Dark navy sidebar (`Operations`: Command center, Plants, Assets, Rules, Activity log; `Library & admin`: Asset types, Team & plan), top bar with breadcrumb, Quick find search popover, and account menu.
- **Auth & Routing (`src/App.tsx`, `src/auth/AuthContext.tsx`):**
  - `/login` (`LoginPage.tsx`), `/signup` (`SignupPage.tsx`), `/change-password` (`ChangePasswordPage.tsx`), `/pending` (`PendingWorkspacePage.tsx` placeholder for `approver` and `technician`).
  - Admin routes protected by `RequireAdmin`:
    - `/` (`HomePage.tsx`): 2-pane Command Center with plant/tier pill filters, readiness summary strip, missing-worker/approver warnings, fleet table with 3-tier rule counts, sticky 3D twin with part chips and rule highlight tints, plant/machine doc modals, collapsible bottom panel for all 3 rule tiers + recent activity logs.
    - `/plants` (`PlantsPage.tsx`), `/plants/:id` (`PlantDetailPage.tsx`): Plant CRUD, deactivate/reactivate, plant documents, machines list, 3-tier rules summary.
    - `/asset-types` (`AssetTypesPage.tsx`), `/asset-types/new` (`CreateAssetTypeWizard.tsx`), `/asset-types/:id` (`AssetTypeDetailPage.tsx`): 3D preview, part label renaming, part/whole-machine document upload, editable metric catalog.
    - `/assets` (`AssetsPage.tsx`), `/assets/new` (`CreateAssetWizard.tsx`), `/assets/:id` (`AssetDetailPage.tsx`): Search/filters, tag uniqueness check, 3-step creation wizard, Overview (3D + Parts panel), Rules tab, Documents tab (machine + plant + asset-type inherited), Details tab.
    - `/rules` (`RulesPage.tsx`), `/rules/new`, `/rules/:id/edit` (`RuleBuilderPage.tsx`): Multi-condition (`all`/`any`) rule builder with metric range validation, duration, 3 response tiers (`emergency`, `workorder`, `inspection`), live plain-English sentence preview, enable switch, duplicate, undoable delete.
    - `/activity` (`ActivityLogPage.tsx`): Filterable paginated audit log.
    - `/plan-and-users` (`PlanAndUsersPage.tsx`): User invite with temporary password, role/status management, organization plan quota meters and plan switching.
- **3D Engine (`src/components/MachineViewer.tsx`, `src/models/`):**
  - `MachineViewer.tsx`: React Three Fiber `<Canvas>`, WebGL detection fallback, studio lighting, `CameraRig`, `<ContactShadows>`, `<OrbitControls>`, explode slider (`0–100%`), Reset view button, selection chip, tier highlight material mapping (`selected`, `hover`, `emergency`, `workorder`, `inspection`).
  - `MachineAssembly.tsx`: Procedural `fanel_mikser` assembly with 6 named groups (`tubularFrame`, `hopperAndTray`, `leftPumpUnit`, `rightPumpUnit`, `sanitaryPiping`, `controlSwitchBox`).
  - `StepMachineAssembly.tsx`: Loads `.glb` models via `useGLTF`, extracts mesh groups by `sub.id`, interpolates explode offsets.
  - `src/models/machines.ts` & `src/models/materials.ts`: Camera presets, explode offsets, PBR materials, highlight emissive tones.

### 2.2 Backend (`backend/app/`)
- **Core:** `main.py` (FastAPI app, CORS, lifespan DB init/seed), `config.py`, `database.py`, `errors.py`, `security.py` (bcrypt, HS256 JWT in `httpOnly` cookie, login rate limiting, `get_current_user`, `require_admin`), `audit.py`, `quotas.py`, `seed.py` (seeds plans, default org, Main plant, 3 asset types + parts + metrics), `manifests_loader.py`.
- **Database Schema (`backend/app/models.py`, Alembic `0001_initial`, `0002_plant_asset_documents`):**
  - `plans`, `organizations`, `users`, `plants`, `asset_types`, `type_parts`, `type_metrics`, `documents`, `assets`, `rules`, `rule_conditions`, `audit_log`.
- **API Endpoints (`/api/v1/...`):**
  - `auth.py`: `GET /auth/signup-status`, `POST /auth/signup`, `POST /auth/login`, `POST /auth/logout`, `POST /auth/change-password`, `GET /auth/me`.
  - `users.py`: `GET /users`, `POST /users`, `PATCH /users/{user_id}`, `POST /users/{user_id}/reset-password`, `POST /users/{user_id}/deactivate`, `POST /users/{user_id}/reactivate`.
  - `plans.py`: `GET /plans`, `POST /plans`, `PATCH /plans/{plan_id}`, `GET /organization`, `POST /organization/plan`.
  - `plants.py`: `GET /plants`, `POST /plants`, `GET /plants/{plant_id}`, `PATCH /plants/{plant_id}`, `POST /plants/{plant_id}/deactivate`, `POST /plants/{plant_id}/reactivate`.
  - `asset_types.py`: `GET /asset-models`, `GET /asset-types`, `POST /asset-types`, `GET /asset-types/{type_id}`, `PATCH /asset-types/{type_id}`, `POST /asset-types/{type_id}/deactivate`, `POST /asset-types/{type_id}/reactivate`, `PATCH /asset-types/{type_id}/parts/{part_id}`, `GET /asset-types/{type_id}/metrics`, `PUT /asset-types/{type_id}/metrics`.
  - `documents.py`: `GET/POST /asset-types/{type_id}/documents`, `GET/POST /plants/{plant_id}/documents`, `GET/POST /assets/{asset_id}/documents`, `GET /documents/{doc_id}/download`, `DELETE /documents/{doc_id}`.
  - `assets.py`: `GET /assets/check-tag`, `GET /assets`, `POST /assets`, `GET /assets/{asset_id}`, `PATCH /assets/{asset_id}`, `POST /assets/{asset_id}/deactivate`, `POST /assets/{asset_id}/reactivate`.
  - `rules.py`: `GET /rules`, `POST /rules`, `GET /rules/{rule_id}`, `PUT /rules/{rule_id}`, `PATCH /rules/{rule_id}/enabled`, `POST /rules/{rule_id}/duplicate`, `DELETE /rules/{rule_id}`.
  - `dashboard.py`: `GET /dashboard`, `GET /audit-log`, `GET /command-center`.
- **Tests (`backend/tests/`):** `conftest.py`, `test_auth.py`, `test_assets_and_rules.py`, `test_roles_and_quotas.py`.

### 2.3 3D Assets & Manifests
- `references/CHLF(T)12-20.STEP`, `references/NIS(F)50-32-160_0.55.STEP`, `references/fanel_mikser_*.png`, `references/large*.png`.
- `scripts/convert-steps.mjs`: Converts the two `.STEP` files into `public/models/chlf-t-12-20.glb` and `public/models/nis-f-50-32-160.glb`.
- Manifests in `backend/app/manifests/` and `src/models/manifests/`: `fanel_mikser.manifest.json`, `chlf_12_20.manifest.json`, `nis_50_32_160.manifest.json`.

---

## 3. Defects & Mismatches Found in Existing Code

1. **CHLF(T)12-20 3D Parts vs GLB Mesh Nodes:**
   - Inspected `public/models/chlf-t-12-20.glb`: contains **4 mesh nodes** (`mountingBase__brushedStainless`, `pumpCasing__polishedStainless`, `pumpCasing__chromeAccent`, `electricMotor__shroudStainless`) under 3 parent groups (`mountingBase`, `pumpCasing`, `electricMotor`).
   - In `scripts/convert-steps.mjs`, STEP indices `[1, 2, 3]` (plugs/fittings) and `[4]` (casing) are both placed in group `pumpCasing`, while `StepMachineAssembly.tsx` renders `<mesh>` elements without `name` attributes and extracts by parent group name from `src/models/machines.ts` rather than `type_parts` / GLB mesh nodes.
   - `type_parts` in DB lacks `explode_vector` (`[x,y,z]`) — explode offsets are currently hardcoded in `src/models/machines.ts` and `src/models/dimensions.ts`.
   - Fix needed: Ensure every mesh node in the GLB / procedural assembly maps 1:1 to a part ID (`type_part`), reconcile `CHLF(T)12-20` parts (either 4 parts matching the 4 bodies/meshes or merging `pumpCasing` meshes cleanly so selectable mesh nodes equal `type_parts` records), and set `name` on rendered `<mesh>`/`<group>` nodes consistently.
2. **Duplicate Route Definition in `backend/app/routers/plants.py`:**
   - `GET /plants/{plant_id}` (`get_plant`) is defined 4 times (lines 115, 200, 265, 330). Needs deduplication.
3. **Missing `NIS(F)50-32-160 (0.55)` Asset Instance:**
   - The `AssetType` is seeded in `seed.py`, but no `Asset` instance is seeded for it (nor are demo assets/rules seeded out of the box if DB starts empty).
4. **Auth & Plant Scoping:**
   - Only `require_admin` exists in `security.py`; every business endpoint currently rejects `approver` and `technician` with `403`.
   - `users` table lacks `plant_id` for plant-level RBAC scoping, and there is no JWT refresh token flow or dev demo user switcher.

---

## 4. What Is Missing vs. Master Prompt

| Area | Missing Components / Features |
|---|---|
| **Schema & Migrations** | `users.plant_id`; `asset_types.source_type`, `model_url`, `manifest_json`; `type_parts.explode_vector`; `assets.telemetry_stream_id`; `documents.status`, `revision`, `approval_status`, `provenance`; `audit_log.plant_id`, `details_json`; new tables: `doc_chunks` (768-dim vector + tsvector), `telemetry_streams`, `telemetry_points`, `alerts`, `work_orders`. |
| **Admin Additions (Phase B)** | `AssetTypeDetailPage` explode vector editing; `DocumentSection` ingestion status chips & `.txt`/`.md` support; Admin AI Provider config status panel (read-only/non-secret); Live Fault Mode emissive pulse in `MachineViewer`; demo `NIS(F)50-32-160` asset + demo rules; React Hook Form + Zod alignment where needed. |
| **Telemetry & Escalation (Phase C)** | CSV/JSON telemetry replay worker; rule evaluation engine (duration windows, hysteresis/cooldown, de-duplication); 3-tier escalation (`emergency` 4h SLA WO, `workorder` 24h pending WO + auto-approval, `inspection` alert with manual Raise WO); APScheduler idempotent jobs; Fault Injector & Fast-Forward control bar; WebSocket/SSE live alerts & telemetry. |
| **Approver Workspace (Phase D)** | `/approver` UI & endpoints: Tier 2 pending queue with live 24h countdown, Recharts breach chart, AI breakdown summary, Approve/Dismiss; QA sign-off queue with repair photos/notes, AI SOP compliance summary, Approve/Close or On Hold (reason required); read-only history & 3D twin. |
| **Technician Workspace (Phase D)** | `/technician` UI & endpoints: default SLA-sorted work order queue + Tier 3 inspection alerts with one-click Raise WO; 3D repair workspace (auto-explode & highlight faulty part, part telemetry/history/manuals); All History & Assets/Workings views; photo evidence upload + repair notes. |
| **AI & RAG Layer (Phase E)** | `.env.example` AI/Ollama variables; `LLMProvider` + LiteLLM failover router (Gemini → Groq → Cerebras → OpenRouter → Ollama + deterministic mock fallback) with cooldowns, vision-only filtering, and routing badge; local Ollama `nomic-embed-text` (768-dim) embeddings; PyMuPDF4LLM PDF/TXT/MD structure-aware ingestion via `BackgroundTasks`; hybrid pgvector + `tsvector` RRF search (with NumPy cosine fallback); click-a-part RAG drawer; role-scoped chatbots with strict chunk citations & abstention; vision evidence check; auto-embedding closed work orders. |
| **Hardening & Tooling (Phase F)** | Vitest unit tests, Playwright happy-path E2E test, golden-question RAG evaluation script, updated local setup `README.md` (PostgreSQL + pgvector + Ollama), `synthetic`-labeled seed dataset, `docs/DECISIONS.md`. |

---

## 5. Reuse Plan

- **Keep & Extend Frontend:** Retain `tokens.css`, `components.css`, `ui.tsx`, `AppShell.tsx` (extend navigation by role), `HomePage.tsx`, `PlantsPage.tsx`, `PlantDetailPage.tsx`, `AssetTypesPage.tsx`, `AssetTypeDetailPage.tsx`, `CreateAssetTypeWizard.tsx`, `AssetsPage.tsx`, `CreateAssetWizard.tsx`, `AssetDetailPage.tsx`, `RulesPage.tsx`, `RuleBuilderPage.tsx`, `ActivityLogPage.tsx`, `PlanAndUsersPage.tsx`, `DocumentSection.tsx`, `MachineViewer.tsx`, `MachineAssembly.tsx`, `StepMachineAssembly.tsx`.
- **Keep & Extend Backend:** Retain FastAPI `/api/v1` router structure, `errors.py` `ApiException` envelope, `audit.py`, `quotas.py`, `security.py` (add `require_roles` + plant scoping + refresh tokens), `rules.py` sentence builder and validation, `documents.py` upload/download/quota checks, `manifests_loader.py`, and `seed.py`.
