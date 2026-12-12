# Environment setup

Two Vercel projects build this repository, kept separate by branch (updated December 4, 2026). Both hosted projects use the production database; local development and previews use staging:

| Project | Deployment | Branch | Supabase | Domain |
| --- | --- | --- | --- | --- |
| hubwise (business app, formerly ahaa-central) | Production | main | znfedioxsrvvjtfnpszw | https://www.aahastore.com |
| hubwise (business app) | Preview | feature branches (never `platform`) | rvldwakcwxbnqyuttzkn | Vercel preview URLs only |
| operations-platform-admin (superadmin / operations) | Production | platform | znfedioxsrvvjtfnpszw | https://operations-platform-admin.vercel.app |

- `staging.aahastore.com` was removed from the ahaa-central project on November 20, 2026 (user decision). Its DNS record still exists at the registrar (nameservers `*.dns-parking.com`) and now resolves to a Vercel 404; delete it there. The `staging` branch was deleted the same day (it matched `main`); the staging Supabase project remains for previews, the operations console and local development. See `docs/release-process.md` (added via `chore/release-automation`).
- ahaa-central's Ignored Build Step is a custom command that skips only the `platform` branch: `if [ "$VERCEL_GIT_COMMIT_REF" = "platform" ]; then exit 0; else exit 1; fi`. Superadmin code ships only through `platform`.
- Without a hosted Ahaa staging site, check Ahaa changes locally against the staging database (or a Vercel preview URL) before promoting `main`.

The three Supabase settings are scoped independently to Production and Preview. Rebuild main with Production settings; do not directly promote a preview build because public variables are embedded at build time. Local development uses staging settings. Private credentials remain in ignored local files.

Staging contains verified copies of all 16 business tables and one private receipt file. Five matching accounts use separate passwords. Production hashes and sessions were not copied. All 16 tables have RLS and user triggers are enabled. Private snapshots, credentials and verification reports remain outside Git.

Preview branch tracking is enabled; Production tracks main. Verify changes in staging before a reviewed main release. Branch protections and automatic database migration deployment are not configured. Test versioned migrations in staging, then apply the reviewed migration to production before dependent code. Never copy staging data back over production.

The schema baseline was applied and tested. Migration-history reconciliation remains pending. Production DNS, auth redirects and both deployments are configured. Hosted AI scanning uses LlamaIndex Extract and is on in hubwise Production (`AI_SCANNING_ENABLED=true`, `LLAMA_CLOUD_API_KEY`); the console holds only `LLAMA_CLOUD_API_KEY`, to show the credit balance. Azure is no longer used. See docs/purchase-receipts.md. Email (password resets, invoices to branch managers) goes through Hubwise's own email module with Resend (`src/server/infrastructure/email/`). Server env for both Vercel projects: `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM`, and optionally `EMAIL_DAILY_CAP` (default 80), `EMAIL_PASSWORD_DAILY_CAP` (default a quarter of it), `EMAIL_PASSWORD_BUSINESS_DAILY_CAP` (default 10) and `HASH_SECRET` (key for stored address hashes; defaults to the Supabase secret key). Without them, resets fall back to Supabase's email and invoices are shown in the app only. See docs/password-reset-design.md.
