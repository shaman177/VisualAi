# PlantGuard CMMS — Admin Console (Phase 1)

Admin console for an industrial maintenance (CMMS) platform featuring interactive 3D machine models (`Fanel Mikser`, `CHLF(T)12-20`, `NIS(F)50-32-160 (0.55)`), team & subscription plan quotas, plants, asset types with parts and documents, physical assets, and a plain-English maintenance rule builder.

## Stack

- **Frontend:** React 18, Vite, TypeScript (strict), React Router, TanStack Query, React Hook Form + Zod, Radix UI, Lucide icons, Sonner, `@react-three/fiber` + `@react-three/drei`.
- **Backend:** FastAPI, SQLAlchemy 2, Alembic, PostgreSQL (and local SQLite fallback for non-Docker development), Pydantic v2, bcrypt, JWT (`httpOnly` `SameSite=Lax` cookie), pytest.

## How to Run

### Option A: Docker Compose (PostgreSQL + API) + Vite dev server

1. Copy `.env.example` to `.env` if you want to customize secrets or `ALLOW_PUBLIC_SIGNUP`.
2. Start PostgreSQL and the FastAPI backend (runs `alembic upgrade head` and `python -m app.seed` automatically):
   ```bash
   docker compose up db api
   ```
3. In another terminal, install frontend packages and start Vite:
   ```bash
   npm install
   npm run dev
   ```
4. Open `http://localhost:5173`.

### Option B: Local Python + Node (without Docker)

1. Backend (from `backend/`):
   ```bash
   python -m venv .venv
   # Activate venv, then:
   pip install -r requirements.txt
   alembic upgrade head
   python -m app.seed
   uvicorn app.main:app --reload --port 8000
   ```
   By default without `DATABASE_URL` set, the backend uses `sqlite:///./cmms_dev.db` and stores uploaded documents in `backend/storage` (inside Docker, `/storage` volume).
2. Frontend (from repo root):
   ```bash
   npm install
   npm run dev
   ```

## Seed Command

The seed script is idempotent and seeds the three plans (`Starter`, `Professional`, `Enterprise`), the default organization on `Starter`, `Main plant`, and the three built-in asset types with parts and realistic metric catalogs (leaving `users` empty so first-run `/signup` creates the admin account):

```bash
cd backend
python -m app.seed
```

## Verification Commands

```bash
# Frontend
npm run typecheck
npm run lint
npm run build

# Backend tests
cd backend
pytest -v
```

## How to Add a New 3D Model

1. Place your `.glb` file in `public/models/<model-file>.glb` with named Three.js groups for each selectable part (`component_id`).
2. Register the model entry in `src/models/machines.ts` (`MachineId`, `MACHINES`, `MACHINE_LIST`), listing each `subAssemblies` item with its exact group `id`, human `label`, and `explodeOffset`.
3. Create matching manifest files in both `src/models/manifests/<model_key>.manifest.json` and `backend/app/manifests/<model_key>.manifest.json` using the exact same `component_id` group names and default metrics.
4. Run `python -m app.seed` so the new asset type and parts are seeded idempotently.

## Page Map

| Route | Purpose |
| --- | --- |
| `/login` | Sign in with email and password |
| `/signup` | First-run admin creation (closed after first user unless `ALLOW_PUBLIC_SIGNUP=true`) |
| `/change-password` | Forced password update for temporary passwords |
| `/pending` | Placeholder workspace for `approver` and `technician` roles |
| `/` | Command center: 2-pane plant/machine workspace, 3D part inspector, 3-tier rules & logs |
| `/plan-and-users` | Team & plan: users management (add, edit, reset password, deactivate) and plan usage/limits |
| `/plants` | Plant locations list, add/edit dialog, deactivate/reactivate |
| `/plants/:id` | Plant detail: machines in the plant, plant-level documents, 3-tier rule counts |
| `/asset-types` | Asset types list |
| `/asset-types/new` | 3-step wizard to create an asset type from a 3D model |
| `/asset-types/:id` | 3D viewer + parts tree, part/machine documents (up to 25 MB), metric catalog, assets |
| `/assets` | Assets list with plant, type, and status filters |
| `/assets/new` | 3-step wizard to create an asset (with inline Add plant) |
| `/assets/:id` | 3D overview with part-bound rules & docs, rules tab, inherited docs, details |
| `/rules` | Rules list with filters, response badges, enable switch, duplicate, undoable delete |
| `/rules/new`, `/rules/:id/edit` | 4-section rule builder with live plain-English sentence preview |
| `/activity` | Filterable audit log (25 entries per page) |
