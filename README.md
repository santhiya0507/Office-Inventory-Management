# Smart Office Inventory Management System

**A full-stack facility management platform with interactive 3D office visualization.**

Manage office equipment, consumable inventory, employee allocations, purchasing, maintenance and operational reports from a single Facility Manager workspace. The application combines traditional inventory management with a digital representation of the physical office, reconstructed from workspace video references.

![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white) ![Node.js](https://img.shields.io/badge/Node.js-339933?logo=node.js&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white) ![Three.js](https://img.shields.io/badge/Three.js-222222?logo=three.js&logoColor=white)

## Overview

Conventional spreadsheet-based inventory tracking makes it difficult to maintain accurate stock balances, identify assigned equipment, monitor purchasing and track maintenance. This project brings those workflows together in a centralized web application backed by PostgreSQL.

The key differentiator is an interactive 3D office model that provides spatial context for the equipment being managed. The office includes eight workstation benches with 64 seating positions, monitors, keyboards, lockers, windows and other architectural details.

## Features

| Module | Functionality |
| --- | --- |
| Authentication | Facility Manager sign-in, session management, profile and sign-out |
| Dashboard | Inventory metrics, available and assigned assets, stock alerts and maintenance overview |
| Inventory catalog | Categories, SKUs, stock balances, reorder levels and unit costs |
| Asset management | Individually tagged equipment, serial numbers, condition, location and warranty tracking |
| Employee management | Employee records and equipment allocation history |
| Allocations | Assign and return equipment; prevent duplicate open allocations |
| Workstation association | Matching numbered chair, laptop and locker tags support linked allocation and return workflows |
| Stock movements | Record incoming and outgoing stock and maintain a transaction ledger |
| Suppliers | Supplier records and purchasing history |
| Purchasing | Purchase orders, partial and full receipts, and invoice records |
| Maintenance | Schedule service, track completion and record maintenance costs |
| Reports | Inventory valuation, stock and purchasing summaries, and inventory CSV export |
| Notifications | Low-stock, warranty, maintenance and overdue-allocation alerts |
| Activity log | Record operational changes for traceability |
| 3D workspace | Rotate and zoom the office, inspect mapped equipment and visualize occupied workstations |
| FacilityAI | Conversational stock and alert lookups; optional language-model integration with confirmation-based action drafts |

### 3D office visualization

- Video-reference-based office reconstruction using a GLB model.
- Eight shared workstation benches, each with four chairs on either side.
- Monitors, keyboards, mice and personal lockers represented in the model.
- Camera orbit, zoom and interactive equipment inspection.
- Workstation mapping connects numbered asset tags to physical coordinates.
- Seated employee avatars and assignment tooltips are driven by available allocation records. Only mapped, correctly associated assets can display their individual assignee; untracked accessories do not have independent allocations.
- An accessible equipment-list view provides an alternative to WebGL.

The 3D geometry is separate from the inventory records: PostgreSQL stores business data, while the GLB stores the visual office environment. The office model represents an estimated layout, not a surveyed architectural plan or real-time occupancy sensor system.

## Technology stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Tailwind CSS, Vite |
| Backend | Node.js, Express.js |
| API | REST, JSON, Fetch API |
| Database | PostgreSQL |
| ORM and migrations | Drizzle ORM, Drizzle Kit, node-postgres (`pg`) |
| 3D visualization | Three.js, React Three Fiber, React Three Drei, GLTFLoader |
| Authentication and validation | Argon2, server-side cookie sessions, CSRF protection, Zod |
| Testing | Node.js test runner, Playwright (optional browser checks) |
| Local infrastructure | Docker Compose or an existing PostgreSQL installation |

## System architecture

```mermaid
flowchart TD
    U[Facility Manager] --> F[React and TypeScript frontend]
    F -->|HTTP requests| A[Express REST API]
    A --> V[Authentication and validation]
    V --> O[Queries and business operations]
    O --> D[Drizzle ORM]
    D --> P[(PostgreSQL)]
    P --> D
    D --> O
    O -->|JSON responses| F
    F --> S[React Three Fiber and Three.js]
    G[GLB office model] --> S
    W[Workstation coordinates and asset tags] --> S
    S --> H[3D office and equipment tooltips]
```

In development, Vite serves the web application on port **3000** and proxies `/api` requests to Express on port **3001**. The frontend never connects directly to PostgreSQL.

### Example: asset allocation workflow

1. A signed-in Facility Manager selects an employee and an available asset.
2. The React frontend sends the allocation request to the API with a CSRF token.
3. Express validates the request and runs the allocation operation through Drizzle.
4. PostgreSQL stores the allocation and enforces the one-open-allocation-per-asset constraint. Matching workstation equipment can be allocated by the linked-asset business rules.
5. The API returns a response and the frontend refreshes its records.
6. When the zone and asset mapping match, the 3D scene uses the returned data to show the occupied workstation and assigned employee information.

## Getting started

### Prerequisites

- Node.js 22.21 or newer, with npm (Node.js 24 is suitable).
- PostgreSQL, either installed locally or run through Docker Compose.
- A modern browser with WebGL support for the 3D workspace.
- Optional: pgAdmin 4 for inspecting and backing up PostgreSQL records.

### 1. Install dependencies

Open a terminal in the repository root:

```bash
npm ci
```

Create a local `.env` from the example file. Do not overwrite an existing configured `.env`.

**Windows PowerShell:**

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

**macOS / Linux:**

```bash
test -f .env || cp .env.example .env
```

### 2. Configure PostgreSQL

Choose one of the following options.

**Option A — existing PostgreSQL server:** Create a dedicated database (for example, `office_inventory_management`) if one does not already exist. Set the connection string in `.env` to your own server, database, username and password.

```dotenv
DATABASE_URL=postgresql://YOUR_USER:YOUR_PASSWORD@127.0.0.1:5432/office_inventory_management
PORT=3001
COOKIE_SECURE=false
```

The example placeholders must be replaced. Percent-encode special characters in database credentials. Use the TLS configuration required by your database provider.

**Option B — Docker Compose:** Set `DATABASE_URL=postgresql://office:local-development-password@127.0.0.1:5432/office` in your local `.env` and run:

```bash
docker compose up -d
```

The provided Compose configuration starts PostgreSQL 17 with a local development database. Do not start it on port 5432 if another PostgreSQL service already occupies that port.

For a NEW empty database only, apply the checked-in database migrations. If you already restored or configured your working Neon database, skip this command and use `npm run db:check` instead:

```bash
npm run db:migrate
```

Do not manually recreate tables in pgAdmin. For an existing working database, back it up before running any schema migration and use the schema version that matches the application.

### 3. Create the first Facility Manager

Skip this step if your database already contains an authorized manager account. The provisioning script requires a unique email and a password of at least 12 characters.

**Windows PowerShell:**

```powershell
$credential = Get-Credential -Message "Enter the manager email and password"
$env:MANAGER_EMAIL = $credential.UserName
$env:MANAGER_NAME = Read-Host "Manager display name"
$env:MANAGER_PASSWORD = $credential.GetNetworkCredential().Password
try { npm run manager:create } finally {
    Remove-Item Env:MANAGER_PASSWORD -ErrorAction SilentlyContinue
    Remove-Variable credential -ErrorAction SilentlyContinue
}
```

**macOS / Linux (Bash):**

```bash
read -rp 'Manager email: ' MANAGER_EMAIL
read -rp 'Manager name: ' MANAGER_NAME
read -rsp 'Password (12 characters minimum): ' MANAGER_PASSWORD
printf '\n'
MANAGER_EMAIL="$MANAGER_EMAIL" MANAGER_NAME="$MANAGER_NAME" MANAGER_PASSWORD="$MANAGER_PASSWORD" npm run manager:create
unset MANAGER_PASSWORD
```

### 4. Start the application

For a single local port, run `npm run serve` after configuring `.env`. This builds the frontend and starts Express, which serves both the frontend and API at http://localhost:3001. Keep `COOKIE_SECURE=false` for local HTTP. Stop any older server using port 3001 first.

For development with hot reload, use two separate terminals in the repository root.

**Terminal 1 — Backend**

```bash
npm run api
```

**Terminal 2 — Frontend**

```bash
npm run dev
```

Open **http://localhost:3000** and sign in with the authorized Facility Manager account.

The backend health endpoint is available at `http://localhost:3001/api/v1/health`. A successful request returns `{"status":"ok"}` after checking the database connection.

### 5. Add demonstration data

A fresh database does not contain operational records. Use the application to create categories, catalog items, employees, office zones and suppliers. Enter opening consumable balances through **Stock movements → Adjust stock**, so the stock ledger remains consistent.

For demonstrations, use fictional records in a development database. Local seed scripts, if present, must match the installed database schema. Run their preview mode first and apply changes only after reviewing the results. Existing data is not included in a Git clone.

## Database design

```mermaid
erDiagram
    CATEGORIES ||--o{ INVENTORY_ITEMS : categorizes
    INVENTORY_ITEMS ||--o{ ASSETS : defines
    OFFICE_ZONES o|--o{ ASSETS : locates
    EMPLOYEES ||--o{ ASSET_ALLOCATIONS : receives
    ASSETS ||--o{ ASSET_ALLOCATIONS : tracks
    FACILITY_MANAGERS ||--o{ ASSET_ALLOCATIONS : authorizes
    INVENTORY_ITEMS ||--o{ STOCK_MOVEMENTS : records
    SUPPLIERS ||--o{ PURCHASE_ORDERS : supplies
    PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_ITEMS : contains
    INVENTORY_ITEMS ||--o{ PURCHASE_ORDER_ITEMS : references
    PURCHASE_ORDERS ||--o{ PURCHASE_INVOICES : bills
    ASSETS ||--o{ MAINTENANCE_RECORDS : requires
    FACILITY_MANAGERS ||--o{ SESSIONS : authenticates
```

The diagram shows the main business relationships, not every table or field. Additional tables support notifications, activity history and AI action drafts. See `src/db/schema.ts` for the authoritative schema and constraints.

Asset tags and catalog SKUs are human-readable business identifiers. The uploaded baseline uses UUID primary keys. An optional readable-primary-ID migration has been prepared separately; it is not required to run this project. Apply that migration only together with its matching source and database migrations, after a backup and successful preview. Authentication IDs remain separate from business identifiers.

## Repository structure

```text
.
├── index.html                 # Frontend entry point
├── public/models/             # Original GLB models
├── src/
│   ├── client/                # React frontend
│   │   ├── main.tsx
│   │   ├── api.ts
│   │   ├── records.tsx
│   │   ├── facility-assistant.tsx
│   │   ├── scene.tsx
│   │   ├── workstations.ts
│   │   ├── styles.css
│   │   └── components/ui/
│   ├── server/                # Express backend
│   │   ├── server.ts
│   │   ├── local.ts
│   │   ├── operations.ts
│   │   ├── queries.ts
│   │   ├── assistant.ts
│   │   ├── conversation.ts
│   │   ├── notify.ts
│   │   └── provision.ts
│   └── db/                    # PostgreSQL and Drizzle
│       ├── schema.ts
│       ├── client.ts
│       ├── connection.mjs
│       ├── check.ts
│       ├── migrate.ts
│       └── migrations/
├── api/index.ts                # Vercel serverless entry
├── tests/
├── .env.example
├── compose.yaml
├── drizzle.config.ts
├── vite.config.ts
├── vercel.json
├── package.json
├── package-lock.json
└── README.md
```

### 3D model files

The equipped office is loaded from `public/models/office-equipped.glb`. Keep that filename exact. `monitor.glb` is used for an individual equipment preview. Changes to workstation geometry must stay consistent with `workstations.ts`.

## REST API examples

All routes below are relative to `/api/v1`. Protected routes require a valid session; state-changing protected requests also require a CSRF token.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/health` | Verify database connectivity |
| POST | `/auth/login` | Sign in |
| GET | `/auth/me` | Retrieve current session |
| POST | `/auth/logout` | Sign out |
| GET | `/summary` | Retrieve dashboard metrics |
| GET | `/inventory` | Search and filter inventory |
| GET | `/scene/assets?zoneId=...` | Retrieve assets for the 3D scene |
| GET | `/alerts` | Retrieve alert information |
| GET | `/purchases/:id` | Retrieve purchase details |
| POST | `/commands/:action` | Execute a validated business operation |
| POST | `/assistant` | Ask FacilityAI |
| POST | `/assistant/drafts/:id/confirm` | Confirm a proposed action |

The server source defines the complete endpoint list. Optional updates may introduce additional scene endpoints.

## FacilityAI configuration

Built-in stock, report and alert queries can use the application's database directly. To enable broader language interpretation, configure an OpenAI-compatible provider that supports Chat Completions and function calling:

```dotenv
LLM_API_KEY=YOUR_PRIVATE_API_KEY
LLM_MODEL=YOUR_MODEL_NAME
LLM_BASE_URL=https://api.openai.com/v1
```

Restart the API after changing these values. The provider is optional. The application validates tool arguments, limits supported operations and requires explicit manager confirmation before saving a proposed action. Review your provider's data-handling policy before using real office records. Never commit API keys.

## Development commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite |
| `npm run api` | Start Express |
| `npm run check` | TypeScript check |
| `npm run build` | Type-check and build production frontend |
| `npm run db:generate` | Generate migrations for intentional schema changes |
| `npm run db:migrate` | Apply checked-in migrations |
| `npm run manager:create` | Provision a manager |
| `npm run notify` | Generate eligible notifications |
| `npm test` | Run workflow tests against a configured test database |
| `npm start` | Run the API and serve the production build |
| `npm run serve` | Build and serve frontend and backend on one local port |

Review generated migrations before applying them. Run the notification worker periodically (for example, hourly) against the application database if recurring alerts are needed.

## Testing and demonstration

Run the TypeScript check and production build:

```bash
npm run check
npm run build
```

To run integration tests, create a separate disposable PostgreSQL test database and set `TEST_DATABASE_URL` to that database before running `npm test`. Never point test commands at a production or valuable demonstration database. Optional browser checks require `npx playwright install chromium` and `TEST_BROWSER=1` (or a configured `CHROMIUM_PATH`).

Suggested project demonstration:

1. Sign in and review the dashboard metrics.
2. Register a catalog item and adjust its stock; show the matching stock movement.
3. Register an asset, assign it to an employee and inspect the allocation history.
4. Create a supplier and purchase order; receive part of the order and inspect the stock balance.
5. Schedule a maintenance record and review the reports and alerts.
6. Rotate and zoom the 3D workspace, and inspect equipment whose database assignments are correctly mapped to the selected office zone.
7. Open PostgreSQL in pgAdmin to verify that the records are persisted.
8. Demonstrate FacilityAI using stock or alert queries.

## Neon and Vercel deployment

See [NEON-VERCEL-SETUP.md](NEON-VERCEL-SETUP.md) for the cloud deployment workflow. Use `npm run db:check` to verify the restored database without modifying it. Do not run seed or migration scripts against an already restored database without reviewing its schema and data.

## Production and security notes

For Vercel, import the repository root, use Vite, `npm ci`, `npm run build`, and `dist`. Configure `DATABASE_URL`, `COOKIE_SECURE=true`, and optional LLM variables in Vercel. See [Neon and Vercel setup](NEON-VERCEL-SETUP.md). For a self-hosted server, build the frontend with `npm run build` and run `npm start` with `NODE_ENV=production`, an HTTPS reverse proxy, and appropriate database and server binding configuration. Use a dedicated migration account via `MIGRATION_DATABASE_URL` where appropriate. Configure backups and log retention. Review access controls and deployment requirements before exposing the application publicly.

Do not commit `.env`, API keys, database passwords, database dumps, private employee details, local backup directories, `node_modules` or generated `dist` files. Commit the sanitized `.env.example`, package lockfile, source files and migrations instead. Obtain permission before publishing workplace models, videos, screenshots or other company materials. The repository should contain only data and assets approved for sharing.

## Project status and future improvements

The project includes the inventory workflows and a navigable 3D workspace. Reliable per-asset hover and occupancy display depends on correct asset tags, zone assignments and API data. Live allocation-to-3D behavior should be verified after any local update. Optional improvements include refined seating order and avatar preferences, QR-based asset tracking, expanded equipment mapping and inventory forecasting.

---

**Project objective:** Bring inventory tracking, operational workflows and spatial office visualization into a single facility management platform.
