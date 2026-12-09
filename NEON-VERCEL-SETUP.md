# Office Inventory Management — Neon and Vercel setup

## 1. Extract and configure
- Extract this ZIP into a NEW folder. Keep the previous project and database backup.
- Open the `office-inventory-source` folder (the one containing `package.json`) in VS Code.
- In Neon, reset the password that was previously shared. In Connect, select production / neondb and turn pooling ON. Copy the new connection string.
- In `.env`, replace the complete DATABASE_URL value with the new Neon URL. Leave COOKIE_SECURE=false for local HTTP. Restore your own LLM_API_KEY and LLM_MODEL privately if using FacilityAI.
- Do not copy credentials to frontend code, commit .env, or paste them into chat.
- Your old local database stays intact. Using Neon in both VS Code and Vercel means both operate on the SAME live data. Use a separate Neon branch or local database for testing changes.

## 2. Install, verify and run locally (PowerShell)
Use Node.js 22.12+ or Node.js 24, with npm.
```
npm ci
npm run test:config
npm run db:check
npm run build
```
The database check is read-only: it verifies connectivity, expected tables and selected record counts. Compare with the old database. Do NOT run seed scripts, create a manager or apply migrations again just because you restored the database. Existing manager credentials should work if the restore included all records and the schema matches the app.

Terminal 1: `npm run api`

Terminal 2: `npm run dev`

Open http://localhost:3001/api/v1/health (expect {"status":"ok"}), then http://localhost:3000. If the health endpoint fails, check the new password, Neon endpoint and database name. Do not expose secrets in error screenshots.

## 3. Set up Vercel
- Vercel dashboard > existing project > Settings. Root directory must be the repository root (not apps/web). Framework Vite; build command npm run build; output directory dist. These are also defined in vercel.json.
- Settings > Environment Variables: DATABASE_URL = your new pooled Neon connection string; COOKIE_SECURE = true. Add LLM_API_KEY, LLM_MODEL and LLM_BASE_URL only if needed. Choose Production; use a separate Preview database if you need safe testing.
- This archive does not include your old .vercel project link. In the project root run:
```
npx vercel login
npx vercel link
npx vercel deploy --prod
```
Select your existing Vercel account/project when linking. Do not use another account or create a second project by accident. Local .env is intentionally excluded from deployment; configure Vercel variables in its dashboard.
- Open https://office-inventory-management-one.vercel.app/api/v1/health. A 200 with status ok confirms the API reached PostgreSQL. A 404 indicates a route/deployment problem; a 500 indicates runtime or database error (see Vercel runtime logs). Then test login, inventory and 3D view.

## 4. Changes in this ZIP
- Central pg pool config for Neon TLS verification, channel binding and connection limits, also used by migration and manual database scripts.
- Added read-only db:check and configuration tests.
- Existing Express API is exposed through api/index.ts with Vercel rewrites. Local Vite proxy remains unchanged. Local runner retained; workflow test now starts it.
- Vite serves static assets; serverless Express only handles API requests. No changes to React UI, 3D models, schema, SQL migrations or office allocation logic.
- Dependencies (node_modules), build output (dist), Git history, old Vercel link, environment credentials and local backup folders excluded. The original seed scripts are retained for local use but excluded from CLI deployment because they contain workplace names. Keep the source private and ensure you have permission to publish company models/data.
- No database writes or migration were performed in preparing this ZIP. Full live deployment/login and cloud database connectivity must be verified by you.

## Validation performed
All five deployment configuration unit tests passed. Type checking passed using the available TypeScript 5.8.3 compiler against the supplied dependency types. The uploaded dependency binaries were Windows-specific, so the full build using the pinned TypeScript 7/Vite 8 toolchain and the live Neon/Vercel deployment were not executed. Run npm ci and npm run build on your own system.
