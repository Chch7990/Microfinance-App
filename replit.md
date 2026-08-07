# IL Digital Portal

An internal microfinance operations portal for applicant assessment, eligibility workflows, loan-use checks, approvals, reporting, uploads, and user administration.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server
- `pnpm --filter @workspace/il-portal run dev` — run the portal frontend
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/il-portal/src/pages/Login.tsx` — password login and first-login password change
- `artifacts/il-portal/src/pages/Hub.tsx` — authenticated module hub
- `artifacts/il-portal/src/pages/pd/` — pre-disbursement assessment, eligibility, uploads, reports, and approvals
- `artifacts/il-portal/src/pages/luc/` — loan-use check client, visit, approval, and upload flows
- `artifacts/api-server/src/routes/` — authentication, users, PD, LUC, and health endpoints
- `lib/db/src/schema/` — PostgreSQL schema for users, PD, and LUC data
- `artifacts/il-portal/src/index.css` — portal theme and shared visual primitives

## Architecture decisions

- The portal preserves the uploaded reference implementation's routes, visual language, browser session behavior, and API contract.
- Authentication is password-based with separate user and admin roles; first-time users must change the default password.
- Admin sessions are held in memory by the API server, while portal session identity is held in browser session storage.
- PD and LUC workflows store structured form payloads and photos in PostgreSQL-backed JSON fields to match the source app's flexible data model.

## Product

The portal provides a shared entry point for two operational modules: PD for applicant assessment and submission, and LUC for post-disbursement field verification. Administrators can manage users, upload master data, review cases, approve or reject visits, and export reports.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- The fresh database has no account until an administrator creates one; this matches the reference app's account-provisioning model.
- Run `pnpm --filter @workspace/db run push` after schema changes before using database-backed routes.
- The API server workflow owns the database connection and must be restarted after server or schema changes.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
