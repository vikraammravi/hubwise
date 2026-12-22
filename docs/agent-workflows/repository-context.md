# Aaha repository context for delivery agents

Read this at the start of Aaha feature and bug work. Resolve paths from the repository root. Run `node scripts/index-agent-context.mjs` for a current, credential-free file index, then search the relevant paths with `rg`. The index identifies files; it does not analyze behavior, prove authorization or describe deployments. Read the implementations and callers before editing.

## Module ownership

- `src/app`: thin role pages and HTTP routes. Business API routes delegate to guarded `src/server/business/<feature>/endpoints.ts` modules.
- `src/features/{catalog,catering,locations,inventory,orders,billing,users,dashboard,vendor-documents,workspaces,platform}`: domain rules, data contracts, screens and feature components. Discover actual directories through the index.
- `src/components/ui`: shadcn primitives; `src/components/shared`: reusable product components. Admin/branch/employee components own role shells.
- `src/server/business/{users,billing,vendor-documents}`: customer server operations. `src/server/platform`: platform operations. `src/server/infrastructure`: external providers. Keep these dependency directions as enforced by `scripts/check-module-boundaries.mjs`.
- `src/lib`: shared session/authentication, Supabase clients/types, dates, currency, pagination and navigation guards. Browser modules must not import privileged database clients.
- Supabase functions and triggers implement atomic ordering, fulfillment, stock, pickup and billing workflows. Do not replace a transaction with independent browser writes.
- Tests live beside their implementations; shared data/mocks live in `tests/mocks`. jsdom component tests cannot establish responsive layout or live database isolation.

Read `docs/module-structure.md`, `docs/backend-separation.md` and `tests/README.md` for affected work. Read the relevant guide under `node_modules/next/dist/docs/` before writing Next.js code, as required by `AGENTS.md`.

## Business invariants to verify when affected

- Admin, branch manager and branch employee have distinct permissions. Employees manage their branch inventory and catering; ordering and branch invoices require manager permissions.
- Central stock is deducted when an order becomes Ready. Completed pickup and deviations use existing atomic fulfillment/approval rules; increased and reduced pickup need approval.
- Branch inventory uses whole units. Used = Opening + Received - Wasted - Closing. Wasted and Closing are editable; Used is derived. Confirm current received-stock implementation before changing pickup/inventory integration.
- Individual invoices support review/editing; combining eligibility requires completed, settled, unbilled orders. Published combined-invoice amounts are snapshots. Do not silently rewrite previously published financial data.
- Catalog history uses archival/soft deletion where prior records reference an item; category/unit archival and duplicate-name behavior must retain references.
- Vendor files are private. User roles, business/branch scope, original-file signing, duplicate restoration and scan reservation must be checked in server/database paths. Existing scan ceilings are 10/user/day, 100/business/month by default and 1,000/environment/month, not an Azure billing guarantee. Do not run paid scans as ordinary tests.
- Reuse existing shadcn dialogs/buttons, blur overlays, consistent actions, unsaved-edit guards and date/tax formatting. Test mobile/tablet cards and desktop tables where affected. Branch mobile/tablet navigation differs from admin.

## Release checkpoint: November 4, 2026

This is a historical checkpoint, not evidence of the current hosted state. Verify it before external changes.

- Business production: `https://www.aahastore.com`; Supabase project `znfedioxsrvvjtfnpszw`.
- Business staging: `https://staging.aahastore.com`; separate Supabase project `rvldwakcwxbnqyuttzkn`.
- Platform dashboard: `https://operations-platform-admin.vercel.app/superadmin`, backed by staging. `APP_SURFACE` separates business/platform routes in deployments of one app; these are not independent compiled microfrontends.
- Both `main` and `staging` received `e9bafb8`. Those latest changes were assertions/docs, not installation of business isolation. A prior deployment of `33a835d` was verified Ready; recheck later deployment status rather than assuming success from Git.
- Staging has the four business/membership/platform foundation tables. Production lacks that SaaS foundation. Operational isolation and workspace membership SQL in `supabase/planned` remain uninstalled. Registration and owner setup are disabled. Activation and full onboarding are incomplete.
- Rollback SQL rehearsals passed, but real two-business HTTP/file/browser acceptance and the coordinated staging cutover remain unfinished. Never equate a rollback rehearsal with an installed migration.
- The isolation draft revokes legacy receipt RPCs; the deployed workspace-disabled app calls those RPCs. Database changes and the workspace-enabled app require a coordinated release. Switching only one side breaks vendor invoices or fails closed.
- Private backups cover public schema/application data and some files. Local recovery checks used placeholder Auth objects and disabled constraints; a full managed Supabase recovery has not been proven. Never claim an Auth-password/storage recovery test from those artifacts.

For SaaS work, read `docs/tenant-isolation-design.md`, `docs/business-isolation-progress.md`, `docs/workspace-membership-progress.md` and `docs/platform-console-progress.md`. Build on the modular monolith; add abstractions for demonstrated reuse. Do not introduce a new service or framework for an ordinary feature.

## Verification and release evidence

Staging platform onboarding, November 20, 2026 (branch `codex/platform-onboarding`): `202611200002_platform_onboarding.sql` and `202611200003_platform_onboarding_resolve_guard.sql` are installed on staging only, after a staging schema backup and rollback-only rehearsals of both migrations with the four `supabase/tests/platform_*` onboarding tests (re-run afterwards against the installed state). Production has neither. Hosted flags remain off; the platform Vercel project was not changed. Six catalog option column grants missing on staging were restored to match production (`supabase/operations/restore_staging_catalog_option_grants.sql`). Incident during rehearsal: a malformed generated rehearsal file (truncated function plus a lost `\set ON_ERROR_STOP`) let a top-level `end;` commit; the read-only audit afterwards found no leaked data, and the only persisted change was the empty `claimed_at` column that `202611200003` adds (it now uses `add column if not exists`). Always pass `--set=ON_ERROR_STOP=1` on the psql command line. This entry supersedes the older statement in the November 4 checkpoint that registration and owner setup are not installed. Platform access on staging now belongs only to a dedicated placeholder identity, `superadmin@platform.example.invalid` (active profile, no business membership; login saved in the ignored `.local-backups/environment-separation/staging-superadmin-login.txt`). `admin@aahatrulysouth.com` keeps its Aaha CENTRAL_ADMIN membership but its platform grant is `is_active=false`, so the hosted staging console needs the new identity. Replace the placeholder email before any production platform grant. The superadmin console has its own placeholder brand (`src/features/platform/brand.ts`) and a `platform-surface` theme applied only when `APP_SURFACE=platform`.

Staging order-status guard, November 20, 2026: `202611200001_order_status_transitions.sql` was installed manually in staging only (no migration-history table exists there). It adds the `orders_guard_status_transition` trigger, which restricts client status writes to Submitted→Preparing→Ready and Submitted/Preparing→Cancelled; completion stays with the security-definer pickup functions. Before installing, a staging public-schema backup was taken and a rollback-only rehearsal passed the new `order_status_transitions.sql` with `pickup_date`, `combined_invoice_controls`, `checked_invoice_preview` and `operations_refactor`. Afterwards the installed trigger was verified with rollback-only tests. Several SQL tests use `current_date` and fail in the evening (Toronto time) unless the session runs `set local timezone = 'America/Toronto'`. `submitted_branch_order.sql` and `ready_stock.sql` have outdated fixtures (no business on locations; direct client completion) and fail with or without this migration. No app deployment was needed for the guard. Production, same date: after a `production-db-task.mjs backup` (public schema/data; no Auth/Storage/roles) and a rollback-only production rehearsal, the migration was applied to production and the installed trigger was verified with the rollback-only guard test. Commit `41a301c` was pushed to `staging` and `main`; a new production build went live and anonymous checks passed (login 200, no-index, admin redirect to login, `/superadmin` and platform API 404, anonymous branch-user API 403). No signed-in staging or production UI check was done.

Production operations update, November 12, 2026: commit `7dd9773` was promoted from staging to `main` and Vercel production deployment `6veo8NhSRLkL7jhYeV6zVuBRundy` became Ready on `www.aahastore.com`. Production public schema/data was backed up (Auth, Storage and database roles excluded). The exact migrations were rehearsed in a rollback transaction, then `202611050001`–`0004` and `0006` were installed before app deployment; `0005` was applied afterward to block direct legacy pickup calls while preserving the dated wrapper. Read-only database checks verified the new functions and privileges. Post-release checks passed for the public login, no-index, tenant ownership, anonymous denial, private receipt bucket and platform route isolation. A signed-in production UI or live order-to-invoice mutation was not tested in this release. Old open tabs must refresh. The earlier unchecked invoice-combination RPC remains available for compatibility. Recheck hosted state before future changes.

Staging operations update, November 12, 2026: the `staging` branch received the pickup-date, branch usage history, combined-invoice and catering changes. Staging database has migrations `202611050001`–`202611050006`, with the checked invoice-preview RPC installed before the app and the legacy pickup RPC revoked after deployment. A staging public-schema/data backup was saved; it does not include Auth or Storage. Rollback database tests passed, as did 382 Vitest tests, 37 Node tests, lint, module boundaries, and the webpack production build. Read-only staging checks verified a branch login, workspace, catering filters and inventory history, plus admin receipt API and individual invoice PDF. This is not a full live order-to-invoice mutation test. The older unchecked invoice-combination RPC remains available to older clients for compatibility. At that staging checkpoint production had not yet been promoted; see the production operations update above. Recheck hosted state before future changes.

Production promotion checkpoint: production now also has the reviewed foundation/isolation/membership package and effective workspace mode. Its rollback rehearsal and commit passed; `main` was promoted to `d839a7e` and Vercel production deployment `3mQeWRVMcTvmMjwpbisktXTTA9d8` is Ready. Existing role/branch membership and authenticated DB-role access checks passed. The user signed in as admin; production dashboard/stock/orders/invoice lists loaded and invoice PDF download succeeded. Production endpoint selection, no-index, private bucket, anonymous denial and `/superadmin` rejection passed. No production platform grants or onboarding were enabled. The platform Vercel dashboard remains staging-backed. Do not replay foundation/isolation migrations or run pre-isolation assertions. Real multi-business mutation acceptance was done in staging; production received read-only/smoke checks, not a full order-to-invoice mutation test. See the newer production section in `docs/business-isolation-progress.md` for evidence and backup limitations.

Earlier staging cutover checkpoint: `d839a7e` and the isolation/membership package were installed in staging. Workspace-enabled deployment `CebTfC1BHEvfdqrLrpxDW39FPsGq` is Ready. Live two-business acceptance passed 17 scenario groups covering actual PDF/private-file access, roles, foreign IDs and revoked access. Setup exercised Ready deduction, pickup completion, combining and sending; generated rows/files/memberships were cleaned up, and Aaha role/platform-directory checks passed afterward. Independent review accepted these tested staging boundaries. Browser layout/chooser UX was not re-reviewed. The later production checkpoint above supersedes the former staging-only status. Keep onboarding disabled; do not run foundation-only assertions or replay installed migrations.

Use focused tests first; run boundaries, TypeScript, lint, wider regression and a build as justified by the change. Current commands: `npm run test:unit`, `npx vitest run <paths>`, `npm run test:boundaries`, `npx tsc --noEmit`, `npm run lint`, `npm run build`. If the local runner stalls, diagnose worker/process permissions; single-worker Vitest outside a restricted execution environment previously worked. `npx next build --webpack` previously passed when Turbopack failed; disclose the exact builder and network/font limitations. Do not label an interrupted run passed.

Git pushes, Vercel builds, environment variables and database migrations are separate release events. Record each explicitly. Skills do not authorize new emails, paid provider calls, permission grants, destructive resets or production mutations beyond the user's actual request. Keep credentials, `.env*`, private backups and unrelated report files out of commits.

## AI scanner: December 4, 2026

Azure Document Intelligence is removed; receipts are read by LlamaIndex Extract (`src/server/infrastructure/llama-extract.ts`, cost-effective tier, at most 2 pages / 16 credits a scan). Server env: `LLAMA_CLOUD_API_KEY`, `AI_SCANNING_ENABLED=true`; `AZURE_*` are no longer read. The superadmin Usage view shows the LlamaIndex credit balance. See docs/purchase-receipts.md. Email (password resets, invoices to branch managers) goes through Hubwise's own email module with Resend (`src/server/infrastructure/email/`). Server env for both Vercel projects: `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM`, and optionally `EMAIL_DAILY_CAP` (default 80), `EMAIL_PASSWORD_DAILY_CAP` (default a quarter of it), `EMAIL_PASSWORD_BUSINESS_DAILY_CAP` (default 10) and `HASH_SECRET` (key for stored address hashes; defaults to the Supabase secret key). Without them, resets fall back to Supabase's email and invoices are shown in the app only. See docs/password-reset-design.md.

## Hosted scanner checkpoint: November 5, 2026 (Azure, historical)

Hosted AI scanning is now enabled in Production and only the staging Preview branch after approved Azure network change to All networks (key authentication/server-only key retained, resource Free F0). Staging9rchm2BiW7zZkTkuRfJwfW2GbjvY and production2ddBTgBAMgSRTAgFTcQSuWBCwvRJ Ready at9ec7f48. Synthetic hosted scans passed extraction/review/save in both; staging additionally verified reopen, private PDF bytes and duplicate usage preservation. Both fixtures archived with counters/originals retained. Live read-only quota checks enforce10/user/day +100/environment/month; stage3→4/prod0→1 attempts. Production original redirect worked but browser download timed out, so do not claim its bytes verified. No scanner source changes or migrations. See docs/purchase-receipts.md; older hosted-AI-disabled checkpoints are historical.

## Deployment topology — November 20, 2026

The superadmin/operations console deploys only from the `platform` branch (Vercel project `operations-platform-admin`; staging Supabase at the time, production Supabase since late November 2026); Aaha deploys from `main` (production) and the ahaa-central project skips `platform` builds. `staging.aahastore.com` was removed from Vercel (DNS record at the registrar still to delete). Commit `2049952` is live on the operations console; `main`/`staging` remain at `41a301c`. See `docs/environments.md`. Older references to a hosted `staging.aahastore.com` are historical.

## Product naming — November 23, 2026

The product is **Hubwise**, a hub-and-branch operations SaaS (not restaurant-only). Aaha (Aaha Truly South) is its first client, not the product. Platform identity lives in `src/features/platform/brand.ts` (`PLATFORM_NAME`); the package is `hubwise`; the business app's default page title is Hubwise. Aaha keeps its own logo and warm palette through its branding settings, and `src/components/shared/Logo.tsx` remains Aaha's logo. The GitHub repository is being renamed from `ahaa-central` to `hubwise` (GitHub redirects the old URL; Vercel projects follow the rename). The planned business-app Vercel project for all clients is `hubwise`, alongside `operations-platform-admin`; the existing `ahaa-central` Vercel project keeps serving www.aahastore.com until Aaha moves to the shared deployment.

## Combining vendor invoices — December 21, 2026

- Vendor Invoices has From and To invoice dates beside its other filters. While the list is searched, completed invoices can be ticked (across pages) and previewed as one: items added together, one total. It only reads; nothing is saved. No migration.
- `useReceiptSelection` ties a selection to its filters, so invoices out of sight are never counted. Select All uses `GET /api/receipts/matching`, which needs a search and returns every match or an error, never a partial list.
- `combine.ts`: amounts in different currencies are never added, and a missing amount makes that sum N/A. Search matches any spacing, because stored names may hold a line break.

## Date boxes — December 21, 2026

- Every date is chosen with `DatePicker` (one date) or `DateRangeFilter` (From/To), both built on `DateBox` in `src/components/shared/DatePicker.tsx`. Dates read "Nov 1, 2026" everywhere. Do not use `type="date"`: it follows each browser's language.
- An empty filter reads "Any date"; an empty form date reads "Choose a date". Tests pick dates with `tests/mocks/calendar.ts`.

## Aaha's name and id — December 20, 2026

The first business was stored as "Ahaa" with the id `ahaa`; it is now "Aaha" with the id `aaha`, matching its address /aaha. Until the compatibility period ends, both spellings work:
- `canonicalBusinessSlug` / `businessSlugSpellings` (`src/features/workspaces/business-address.ts`) turn the old id into the new one wherever the database returns it; /ahaa links redirect to /aaha; both spellings stay reserved.
- The selection cookie is `aaha_business` and the API header `x-aaha-expected-business-id`; the old names `ahaa_business` and `x-ahaa-expected-business-id` are still read, and the cookie is written under both names so tabs opened before the release keep working. Drop the old names in a later release.
- Database: `202612200001_aaha_name_and_role.sql` (name, role `ahaa_operations` renamed to `aaha_operations`, sign-in lookup accepts both ids) and `202612200002_aaha_id.sql` (id to `aaha`; only Aaha's own record may move between the two spellings).
- Release order: part 1, then the `main` and `platform` deployments, then part 2 (a day or more later). To roll back after part 2, first `update public.businesses set slug='ahaa' where slug='aaha'`, then the app.
- SQL tests and isolation scripts find Aaha with `slug in ('aaha','ahaa')`. `BUSINESS_DEFAULT_SLUG` may be either spelling.
- History is unchanged: applied migrations, the platform audit log, the Supabase project name "Ahaa-Staging" and the former Vercel project name "ahaa-central".

## Branch catalog — December 14, 2026

- `202612140001_branch_hidden_items.sql` (installed on staging and production; released at `d69d064`) stores the items a branch turned off. No row means on, so new items are on.
- Place Order has Order and My Catalog tabs for branch managers. It is only a display choice: the kitchen cannot see it, and stock, inventory counts, the kitchen catalog and placed orders ignore it. Editing a Submitted order still shows that order's items.
- `useBranchItems` belongs to the page, not the tab. If the list cannot load, every item is shown, so ordering never depends on it.
- On phones the branch name is under the Home greeting (`BranchDashboardScreen`), not in the header.

## Order reviews, catering payments and member emails — December 13, 2026

`202612130001_order_review_and_payments.sql`, `202612130002_admin_delete_order.sql` and `202612130003_lighter_order_admin.sql` are installed on staging and, since 2026-12-13, on production (backup, rolled-back rehearsal, one transaction). `main` and `platform` were then released at `df3b753`.

- Orders above central stock are accepted with `stock_review_status='PENDING'`, shown as "Above stock". Since `202612130003_lighter_order_admin.sql` this is only a label: the order can go straight to Ready, which deducts stock and stops at zero, and Preparing is optional. The kitchen can still reduce quantities with `review_order_stock`, which raises central stock only from the number the admin was shown, or reject the order by cancelling. `review_pickup` accepts extras above recorded stock and stops at zero.
- Branches delete orders only through `request_order_delete` (Submitted at once; Preparing/Ready after `review_order_delete`, which returns deducted stock). Completed or invoiced orders cannot be deleted. `order_deletions` keeps the record.
- Admins delete the same orders directly with `delete_order_as_admin` (`202612130002_admin_delete_order.sql`). Only a Ready order returns stock; an open branch request, pickup review or return must be settled first.
- `supabase/tests/pickup_date.sql`, `combined_invoice_controls.sql` and `checked_invoice_preview.sql` have no transaction of their own: run directly, they save test data. Always wrap them in `begin; … rollback;`.
- Catering events cannot become Completed with a balance. Past unpaid Confirmed events read "Payment due"; events completed with a balance before this rule stay Completed and editable.
- `set_business_user_email` (service role only) changes the sign-in email of the acting admin or a branch user. Invoice PDFs group lines by the items' current catalog category.
