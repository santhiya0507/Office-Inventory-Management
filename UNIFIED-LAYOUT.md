# Unified project layout

This archive was prepared from the uploaded `Office-Inventory-Management-main.zip`. All frontend, backend and database source is organized under one `src/` folder. Root `api/index.ts` is retained because Vercel discovers the serverless entry there. The original UI, frontend logic, workstation mapping, GLB models and SQL migrations are byte-for-byte unchanged. Backend imports, script paths, tests, Vite and TypeScript configuration, and documentation were updated. Dependencies and lockfile are unchanged.

## Run on one local port (Windows PowerShell)

1. Open the extracted project folder containing `package.json` in VS Code.
2. Copy your existing private working `.env` from the old project into the new folder, or create one from `.env.example`. Do not commit it. Use your current Neon connection, `COOKIE_SECURE=false` and `PORT=3001` for local HTTP. Keep optional LLM settings if you use FacilityAI.
3. Stop previous local servers. Run `npm ci`, `npm run test:config`, `npm run db:check`, then `npm run serve`.
4. Open http://localhost:3001. Express serves the built frontend and `/api/v1` on the same port. For development hot reload, the existing `npm run api` and `npm run dev` commands still work in separate terminals.

## Deploy to Vercel

Replace the old source layout in your GitHub repository with this layout (remove old `apps/` and `packages/` directories from the tracked project; retain your private local `.env`). Commit and push. Import the repository root in Vercel, using Vite, `npm ci`, `npm run build` and output `dist`. Set `DATABASE_URL` to your existing Neon connection, `COOKIE_SECURE=true`, and optionally your working `LLM_API_KEY`, `LLM_MODEL` and `LLM_BASE_URL`. Do not set the local PORT on Vercel. Do not use `npm run serve` as a Vercel build command. The root `vercel.json` routes API requests to the serverless entry. Use a private repository and ensure company permission before publishing.

Do not rerun migrations, seed scripts or employee allocation scripts merely because the project has moved. No database writes occurred while creating this ZIP.

## Validation

- All five deployment configuration tests passed.
- Relative source imports resolve; JavaScript utility scripts pass syntax checks; dependency declarations match the original package lock.
- Original frontend source files, models and SQL migrations were checked byte-for-byte.
- Attempted type check with available TypeScript 5.8.3 and dependency files from a previous Windows upload: both the original and unified project reported 150 TypeScript diagnostics. This environment does not match the pinned compiler/dependency runtime, and the full production build has not been verified. Run `npm ci` with Node.js 24 and `npm run build` in your target environment before deploying. Live Vercel and Neon tests were not performed.
- No `.env`, database credentials, dependencies, backups or generated build output are packaged. All original manual utility scripts remain for local use; do not run them unless intentionally making the corresponding database changes.
