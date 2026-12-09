# PlantGuard CMMS — 3D Digital Twin & Hybrid AI Maintenance Platform

PlantGuard CMMS combines interactive **3D digital twins** (`Fanel Mikser`, `CHLF(T)12-20`, `NIS(F)50-32-160 (0.55)`), simulated IoT telemetry with a **3-tier escalation workflow** (`EMERGENCY_4H`, `WARNING_24H_AUTO`, `INSPECTION_ALERT`), **three plant-scoped workspaces** (`Admin`, `Approver`, `Technician`), and a **multi-provider AI & 4-scope Hybrid RAG copilot**.

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind-compatible tokens, Radix UI, Lucide icons, React Three Fiber + Three.js (`mesh` names match `component_id`), TanStack Query, Recharts, React Hook Form + Zod, Sonner, Vitest, Playwright.
- **Backend:** Python 3.12+ / 3.14, FastAPI, Pydantic v2, SQLAlchemy 2, Alembic, **PostgreSQL 17** (native, no Docker; optional `pgvector` with automatic `JSON` + NumPy cosine + PostgreSQL `tsvector` GIN full-text RRF fallback) and SQLite fallback for isolated tests, APScheduler, WebSockets, PyMuPDF4LLM, LiteLLM.
- **AI & RAG:** Centralized `backend/app/ai_models.json` router (`Gemini -> Groq -> Cerebras -> OpenRouter -> Local Ollama -> Deterministic Mock`) with rate-limit cooldown failover, vision-only routing for repair photo checks, and Ollama `nomic-embed-text` (768-dim) + deterministic hash fallback.

---

## Run from Scratch (Windows PowerShell)

### 1. Install PostgreSQL 17 (Native) & Create Database
Install PostgreSQL 17 using `winget` (or the EnterpriseDB Windows installer):
```powershell
winget install -e --id PostgreSQL.PostgreSQL.17 --accept-source-agreements --accept-package-agreements
```
Create the `plantguard` database in psql (default user `postgres`, port `5432`):
```powershell
psql -U postgres -c "CREATE DATABASE plantguard;"
```
> **Note on `pgvector`:** Visual C++ Build Tools / `pgvector` compilation is **not required**. When the `vector` extension is absent on PostgreSQL 17, PlantGuard runs in `postgres_numpy` mode: 768-dim embeddings are stored with `embedding_model`/`embedding_dim` metadata and searched via NumPy cosine similarity alongside PostgreSQL native `tsvector` + GIN full-text search and Reciprocal Rank Fusion (RRF).

### 2. Optional: Local Ollama Setup (Offline Zero-Quota AI)
If you want local neural chat & embeddings (machine baseline: 16 GB RAM / 4 GB GPU):
```powershell
winget install -e --id Ollama.Ollama
ollama pull qwen2.5:7b      # or ollama pull qwen2.5:3b for lower VRAM usage
ollama pull nomic-embed-text
```
If Ollama is not running or a model is not pulled, PlantGuard logs a warning at startup and falls back automatically to configured cloud keys or the deterministic `mock` provider without crashing.

### 3. Configure Backend Environment
Copy `.env.example` to `backend\.env` and set your PostgreSQL connection string and optional API keys:
```powershell
Copy-Item .env.example backend\.env
```
Edit `backend\.env` so `DATABASE_URL` points to PostgreSQL 17:
```env
DATABASE_URL=postgresql+psycopg://postgres:<YOUR_PASSWORD>@localhost:5432/plantguard
```
*(Optional cloud keys `GEMINI_API_KEY`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `OPENROUTER_API_KEY`, `XAI_API_KEY`, `MISTRAL_API_KEY` stay strictly in `backend\.env` and are never exposed to the browser.)*

### 4. Backend Setup, Migrate, Seed & Run
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\alembic.exe upgrade head
.\.venv\Scripts\python.exe -m app.seed --demo
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

### 5. Frontend Setup & Run
Open a second PowerShell terminal at the repository root:
```powershell
npm install
npm run dev
```
Open **http://localhost:5173** in your browser.

---

## Seeded Demo Accounts (`--demo`)

| Role | Email | Password | Plant Scope |
|---|---|---|---|
| **Admin** | `admin@plantguard.io` | `Admin123!` | Organization-wide |
| **Approver** | `approver@plantguard.io` | `Approver123!` | Main plant |
| **Technician** | `tech@plantguard.io` | `Tech123!` | Main plant |

*(Seed also creates `Main plant`, `Plant B — Bottling`, 3 machines `MACHINE2034`, `PUMP-1`, `NIS-01`, 3-tier threshold rules, and 4 synthetic technical SOPs/manuals across Plant, Asset-type, Sub-component, and Machine-instance scopes.)*

---

## Verification & Evaluation Commands

```powershell
# Backend lint
cd backend; .venv\Scripts\ruff.exe check app tests

# Backend tests on SQLite (offline fallback)
cd backend; .venv\Scripts\pytest.exe -v

# Backend tests on real PostgreSQL 17 (creates/resets plantguard_test DB)
cd backend; $env:TEST_USE_POSTGRES="1"; .venv\Scripts\pytest.exe -v

# Golden-question RAG evaluation (against PostgreSQL)
cd backend; .venv\Scripts\python.exe scripts\eval_rag.py

# Frontend static checks, unit tests, and production build
npm run typecheck
npm run lint
npm test
npm run build

# End-to-end Playwright test (requires backend on :8000 and frontend on :5173)
npx playwright test
```

---

## Page Map

| Route | Role | Purpose |
|---|---|---|
| `/login`, `/signup`, `/change-password` | Public/Auth | Email/password login, first-run Admin signup, temporary password update |
| `/` | Admin | Command Center: 2-pane plant/machine workspace, 3D Config/Live Fault twin, Simulation Bar, collapsible rules/logs |
| `/plants`, `/plants/:id` | Admin | Plant management & plant-scoped document uploads |
| `/asset-types`, `/asset-types/new`, `/asset-types/:id` | Admin | Asset type catalog, part display names, X/Y/Z `explode_vector` editor, metric limits, type/part docs |
| `/assets`, `/assets/new`, `/assets/:id` | Admin | Asset inventory, 3-step creation wizard, 3D inspector, Fault Injector, rules, 4-scope docs, AI Copilot drawer |
| `/rules`, `/rules/new`, `/rules/:id/edit` | Admin | Global multi-condition rule builder with live plain-English preview |
| `/activity`, `/plan-and-users` | Admin | Audit log, user role & plant-scope management, Admin-only AI Provider readiness tab |
| `/approver` | Approver | Tier 2 Pending Approvals (live 24h auto-approve countdown, Recharts breach trend, Approve/Dismiss) + QA Sign-Off Queue (photos, notes, AI compliance check, Approve & Close or On Hold) |
| `/approver/history`, `/approver/assets`, `/approver/assets/:id` | Approver | Plant work-order history and read-only 3D machine twins |
| `/technician` | Technician | SLA-sorted Work Order Queue (4h Emergencies first), Tier 3 Inspection Alerts with one-click Raise Work Order, auto-exploding 3D Repair Workspace, Start Repair, photo evidence QA upload, scoped AI Copilot |
| `/technician/history`, `/technician/assets`, `/technician/assets/:id` | Technician | Plant history and Assets & Their Workings (3D twin, live telemetry charts, Simulation Bar, inherited manuals) |
