# Separate platform deployment

One repository currently builds two deployments. This is route/API separation in the same Next.js application, not separate compiled applications or completed tenant-data isolation.

| Setting | Existing business project | Platform project |
| --- | --- | --- |
| APP_SURFACE | business (default if absent) | platform |
| BUSINESS_DEFAULT_SLUG | `ahaa` on the dedicated Ahaa deployment, after branding and workspace mode are ready | absent |
| PLATFORM_CONSOLE_ENABLED | false / absent | true |
| PLATFORM_BUSINESS_REGISTRATION_ENABLED | false / absent | false until the onboarding package is installed |
| PLATFORM_OWNER_INVITATIONS_ENABLED | absent | false until installed |
| PLATFORM_OWNER_ASSIGNMENT_ENABLED | absent | false until installed |
| PLATFORM_BUSINESS_ACTIVATION_ENABLED | absent | false until installed |
| PLATFORM_BUSINESS_LIFECYCLE_ENABLED | absent | false until the lifecycle migration is installed |
| BUSINESS_DEFAULT_HOSTS | comma-separated hostnames that get the default business (`www.aahastore.com,aahastore.com`); other addresses, such as the shared Hubwise address, never open Ahaa, and Ahaa's pages there forward to the first listed host. Unset = every host | absent |
| OPERATIONS_APP_ORIGIN | optional Operations HTTPS origin; HTTP loopback allowed in development | absent |
| BUSINESS_APP_ORIGIN | absent | the business app origin invitees use (https; http://localhost only outside production) |
| BUSINESS_OWNER_ACCEPTANCE_ENABLED | false until installed (needs workspace mode and the server-only Supabase secret key) | absent |
| NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED | per environment | false |
| Database | Existing environment-specific connection | Staging only (see below) |

Planned (user decision, November 20, 2026): keep this staging console for testing and add a second platform project for production, connected to the production database (pool model: Ahaa and new businesses share it, separated by `business_id`). It is not created yet. Invitation links must point at a business app origin that serves `/accept-invite` with `BUSINESS_OWNER_ACCEPTANCE_ENABLED=true` against the same database.

Platform project: `operations-platform-admin`, importing the `staging` branch. Its default Vercel domain is used initially. Its Vercel Production environment is the stable deployment of this test platform project; it still connects to the staging database, not Ahaa production.

Only staging public Supabase URL/publishable key are needed for this read-only dashboard. No service-role key, production database credentials or Azure key are copied. AI scanning remains disabled. Existing no-index headers and metadata apply.

The platform root redirects to `/superadmin`; sign-in is `/hubwise`, with `/hubwise/forgot-password` and `/hubwise/set-password` (older `/login`, `/login?next=/superadmin`, `/forgot-password` and `/set-password` links move there). A signed-in business user on `/hubwise` stays on it; only platform administrators move on to `/superadmin`. `/hubwise` is reserved as a business address and is not found on the business app. Business pages, workspace selection and business APIs return 404 on the platform deployment. When `OPERATIONS_APP_ORIGIN` is configured, GET and HEAD requests to the business surface's exact `/superadmin` path redirect to that Operations origin without forwarding query parameters. Other platform pages, the platform login destination and platform APIs return 404 on the business surface. Selected cookies and incoming headers cannot choose the deployment surface.

Platform page and API handlers additionally verify the logged-in identity and explicit platform permission. Registration is separately disabled in both the UI and API until its database migration is rehearsed and installed. No platform permission implies customer membership.

Business lifecycle actions require `202611220005_platform_business_lifecycle.sql` after onboarding and branding. Apply it only in environments approved for lifecycle changes. Installation immediately grants the role-checked RPCs to signed-in platform administrators. `PLATFORM_BUSINESS_LIFECYCLE_ENABLED=true` enables the console controls and server routes separately. Superadmins can delete an empty setup before inviting or assigning an admin. They can suspend and restore access for an isolated business while preserving its records. The seeded Ahaa business is protected from both actions.

Local verification: 26 focused tests, TypeScript, scoped lint, module boundaries and the platform-mode production build passed. No SaaS database migrations are applied by the Vercel build. Do not enable operational workspace mode until its paired database release and cross-business acceptance are complete.

## Hosted checkpoint — November 2, 2026

The separate project is live at https://operations-platform-admin.vercel.app. Vercel deployment `EK2ncCT5Y7Y47mtJEaUkw9kuyejJ` reported Ready for commit `f141be3`, with `staging` saved as this project's release branch. The existing Ahaa project's production branch/settings were not changed.

Verified a real staging platform-admin sign-in through the hosted login to the dashboard displaying the Ahaa registry entry. Unauthenticated platform API access returns 401. Business dashboard, user-creation API and receipt API return 404 on the platform host. The business staging host rejects the platform page, login destination and API with 404. Both sites retain no-index headers. Ahaa production login returns 200, its platform page returns 404, and read-only database checks confirm operational isolation remains unapplied in staging and production has no SaaS foundation tables.

Business registration and AI scanning remain disabled. This release exposes the starting dashboard only; owner onboarding, activation and complete operational tenant isolation are still pending.
