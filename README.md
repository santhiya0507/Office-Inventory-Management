# Office Inventory Management

A single-organization Facility Manager workspace for catalog stock, individually tagged equipment, allocations, purchasing, maintenance, and reporting. PostgreSQL starts empty. Create the opening balances through **Stock movements → Adjust stock** so every count has a ledger entry.

## Get started

Install Node.js 22.21 or newer and Docker with Docker Compose. Run these commands from the project root.

```sh
npm ci
cp .env.example .env
docker compose up -d
npm run db:migrate
```

Create the first Facility Manager. Enter a dedicated password at the prompt. The following commands use Bash.

```sh
read -rp 'Manager email: ' MANAGER_EMAIL
read -rp 'Manager name: ' MANAGER_NAME
read -rsp 'Password (12 characters minimum): ' MANAGER_PASSWORD
printf '\n'
MANAGER_EMAIL="$MANAGER_EMAIL" MANAGER_NAME="$MANAGER_NAME" MANAGER_PASSWORD="$MANAGER_PASSWORD" npm run manager:create
unset MANAGER_PASSWORD
```

### Use your own PostgreSQL instance

Set `DATABASE_URL` in `.env` to the connection string from your PostgreSQL server or provider. For example:

```dotenv
DATABASE_URL=postgresql://office_user:YOUR_PASSWORD@db.example.com:5432/office?sslmode=require
```

Use the server’s required TLS settings and percent-encode special characters in the username or password. Keep this value server-side. If you use an existing database, skip the Docker Compose command, then run `npm run db:migrate` and provision a manager in that database. For a local connection, verify the backend with `curl http://localhost:3001/api/v1/health`. It returns `{"status":"ok"}` after a database query succeeds.

Run `npm run api` in one terminal and `npm run dev` in another. Open `http://localhost:3000` and sign in. The development server forwards API requests to port 3001.

For a production build, run `npm run build` and serve `dist` with the Express application using `npm start`. Set `NODE_ENV=production` behind an HTTPS reverse proxy and set the database URL and binding appropriate to the deployment. Set `MIGRATION_DATABASE_URL` for a privileged migration account and `DATABASE_URL` for the runtime account. The provided Compose password is for local development. Run `npm run notify` on a recurring schedule against the same database, for example hourly. Alternatively run `NOTIFY_INTERVAL_MINUTES=15 npm run notify` as a supervised worker. Configure backup, restore, and log retention for your deployment.

## Feature guide and source paths

| Feature | Purpose and verification | Source |
|---|---|---|
| Database | Migrate an empty PostgreSQL database and inspect the tables and relationships. Use `npm run db:generate` after intentional schema changes, then review the generated SQL before applying it. | `packages/db/src/schema.ts`, `packages/db/src/client.ts`, `packages/db/src/migrate.ts`, `packages/db/migrations/`, `drizzle.config.ts`, `compose.yaml` |
| Session and profile | Sign in, change the display name, sign out, and check that a protected API returns HTTP 401 after logout. The setup command is how Facility Manager accounts are provisioned. | `apps/api/src/server.ts`, `apps/api/src/provision.ts`, `apps/web/src/main.tsx` |
| Catalog and equipment | Create a category and inventory item. Register an asset against that item. Add an office zone and assign a unique station from 1 to 6 within that zone to display the asset in the scene. Use **Equipment list** to inspect the same asset without WebGL. | `apps/web/src/records.tsx`, `apps/web/src/scene.tsx`, `apps/web/public/models/monitor.glb`, `apps/api/src/operations.ts`, `apps/api/src/queries.ts` |
| Stock and allocations | Adjust stock with a reason. Confirm the balance and movement agree. Add an employee, assign an active asset, and record its return. The same asset cannot have two open allocations. | `apps/web/src/records.tsx`, `apps/api/src/operations.ts`, `packages/db/src/schema.ts` |
| Suppliers and purchasing | Add a supplier, create a purchase order with one or more lines, receive part of a line, then receive the remainder. Record an invoice and inspect the supplier purchase history. | `apps/web/src/records.tsx`, `apps/api/src/operations.ts`, `apps/api/src/queries.ts`, `apps/api/src/server.ts` |
| Maintenance and reports | Schedule a service and complete it with the final cost. On Reports, select a category and download the resulting inventory CSV. Recorded stock value uses catalog unit cost. Enter catalog costs consistently in your operating currency. Purchase totals are grouped by order currency. | `apps/web/src/main.tsx`, `apps/web/src/records.tsx`, `apps/api/src/queries.ts` |
| FacilityAI | Check the built-in live stock and alert prompts. Configure a provider to enable free-text tool selection and drafts. Review a draft before clicking **Confirm and save**. Test a stock draft by changing the stock before confirming it. The stale draft should be rejected. | `apps/web/src/main.tsx`, `apps/api/src/assistant.ts`, `apps/api/src/server.ts`, `apps/api/src/operations.ts` |
| Notifications and activity | Run `npm run notify` after creating a low-stock item. Check Notifications, mark it as read, and verify that another run on the same day does not duplicate that low-stock alert. Open Activity log to review changes. | `apps/api/src/notify.ts`, `apps/web/src/records.tsx`, `apps/api/src/operations.ts` |
| Frontend shell and design | Open the workspace on desktop and a narrow viewport. Check navigation, form dialogs, readable tables, and the equipment list. | `apps/web/index.html`, `apps/web/src/main.tsx`, `apps/web/src/api.ts`, `apps/web/src/styles.css`, `apps/web/src/components/ui/button.tsx`, `vite.config.ts` |

### FacilityAI provider

FacilityAI can greet users, ask which item to look up, carry a stock lookup into follow-up questions, and check alerts and reports directly from PostgreSQL. The chat retains the active conversation until you start a new one or leave the signed-in session. Supported browsers with a local English voice can read a reply aloud.

Set `LLM_API_KEY`, `LLM_MODEL`, and optionally `LLM_BASE_URL` in `.env`, then restart the API to enable broader language understanding and change drafts. The provider must support the OpenAI-compatible Chat Completions API and function calling. When configured, the API sends the current request and up to six recent user messages to select an allowlisted tool or ask for a missing detail. The server validates the tool arguments and reads records from PostgreSQL. Recognized stock, report, and alert requests still work during provider failures. Saving a draft always requires a signed-in manager to explicitly confirm it.

### Tests

```sh
npm run build
docker compose exec -T db createdb -U office office_test
TEST_DATABASE_URL=postgresql://office:local-development-password@127.0.0.1:5432/office_test npm test
```

To run the Chromium checks as well, install a Playwright browser with `npx playwright install chromium` and add `TEST_BROWSER=1` to the test command. If Chromium is already installed, set `CHROMIUM_PATH` to its executable. The test API listens only on loopback. It uses a disposable PostgreSQL database and a local test double for the LLM tool-call response. Tests leave their uniquely named records in the test database.

The workflow test covers protected routes, login/logout, CSRF, concurrent stock changes, duplicate receipts, scene placement, assignments and returns, invoice persistence, maintenance, audit, notifications, and the AI tool allowlist and confirmation boundary. The browser portion exercises sign-in, the 3D canvas and keyboard-accessible equipment list, catalog creation, CSV download, and mobile navigation.
