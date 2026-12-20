# Hubwise email: self-service password reset and invoice emails (December 4, 2026)

Status: built on codex/platform-onboarding (not yet released). Migration `202612040001_email_and_password_reset`
is applied on staging only. Replaces Supabase's own reset emails (`resetPasswordForEmail`), which only reach
the Supabase team and send about 2 emails an hour.

## Goals

- Anyone (business staff of every role, and superadmins) resets their own password. No admin step.
- No lock-in: Hubwise owns the reset links, the emails, the templates, the limits and the history. The email
  service is a swappable part. Supabase is used for one step only — saving the new password — so leaving
  Supabase later changes one function.
- Free to run: Resend's free plan (3,000 emails a month, 100 a day) is far above expected volume.
- Same addresses as today: `/<business>/forgot-password`, `/<business>/set-password`, `/hubwise/forgot-password`,
  `/hubwise/set-password`, each in its own branding.

## Flow

```
/aaha/forgot-password          POST /api/password-reset            Email (Resend)
 enter email  ───────────────▶  rate-limit, find active account  ──▶  "Reset your Aaha password"
 "If an account exists,         create one-time link (hash stored)     button → /aaha/set-password#token=…
  we've sent a link"            send email, log result
                                                                      │
/aaha/set-password#token=…     POST /api/password-reset/complete   ◀──┘
 page removes token from        check hash, unused, not expired,
 address bar; new password      same business; save password;
 ×2                             mark used; end other sessions;
                                send "password changed" notice
 ──▶ /aaha?reset=1 (sign in)
```

The console is identical at `/hubwise/...`; only platform administrators get a link there.

## Rules

| Rule | Value |
|---|---|
| Link lifetime | 60 minutes, single use; a new request replaces older unused links |
| Token | 32 random bytes (base64url) in the address fragment `#token=` (never sent to servers, logs or referrers); only its SHA-256 hash is stored — same pattern as owner invitations |
| Response | Always "If an account exists, we've sent a link" — never reveals whether an email is registered; same response time either way |
| Who gets a link on `/<business>/…` | An active account with an active membership in that business |
| Who gets a link on `/hubwise/…` | An active platform administrator |
| Limits | 3 requests per email per hour, 10 per IP address per hour, platform cap of 80 emails a day (under Resend's 100) |
| Password | 12–128 characters (existing `validateNewPassword`) |
| After reset | All sessions of that account are signed out; a "your password was changed" email is sent |

## Parts

### 1. Email module — `src/server/infrastructure/email/`

- `email.ts`: `sendEmail({ to, subject, html, text, fromName, replyTo })` → `{ id } | EmailError`. The only
  function the rest of the app calls.
- `resend.ts`: adapter using Resend's HTTPS API (`POST https://api.resend.com/emails`).
- Choose by env: `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` (e.g. `no-reply@aahastore.com`).
  Adding Brevo, Amazon SES or SMTP later is one new adapter file plus a setting.
- Same safety style as `llama-extract.ts`: fixed host, timeouts, `redirect: "error"`, key never logged or returned.

### 2. Templates — `src/server/notifications/templates/`

- `password-reset` and `password-changed`, as HTML plus plain text.
- Business emails: sender name = business name, logo and accent colour from its branding, reply-to = the
  business contact email already stored for invoices (`invoice_contact.email`). Console emails: Hubwise brand.

### 3. Reset service — `src/server/auth/password-reset.ts`

- `requestReset({ email, scope, origin })` where `scope` is `{ business: slug } | "platform"`.
- `completeReset({ token, password, scope })`.
- Identity adapter `src/server/infrastructure/identity.ts`: `setPassword(userId, password)` and
  `signOutEverywhere(userId)`. Today these call the Supabase admin API; this file is the only place to change
  when moving off Supabase Auth.

### 4. Database (one migration)

- `password_reset_tokens`: `id`, `user_id`, `scope_business_id` (null for platform), `token_hash` (unique),
  `expires_at`, `used_at`, `created_at`, `request_ip_hash`. RLS on, no client access; service-only functions
  `issue_password_reset`, `claim_password_reset` (atomic: unused, unexpired, marks used).
- `email_log`: `id`, `kind` (`password_reset`, `password_changed`), `business_id`, `recipient_hash`, `provider`,
  `provider_id`, `status` (`sent`/`failed`/`skipped_limit`), `error_code`, `created_at`. No links, no content.
- Rate limits read from these two tables (no new service).
- Old tokens and logs are deleted after 30 days.

### 5. Pages and API

- Existing forgot/set-password pages switch from Supabase calls to `POST /api/password-reset` and
  `POST /api/password-reset/complete`. Set-password reads the token from `#token=` and clears it, like the
  invitation page.
- `/auth/confirm` stays for links already sent by Supabase, then can be removed.
- Supabase's own reset emails are no longer used. Nothing else in Supabase changes.

### 6. Superadmin console — "Email" panel (Usage tab)

- Status: provider and sender configured or not (never shows the key).
- Today: emails sent / daily cap, failures in the last 7 days with reason (`limit`, `rejected`, `service`).
- "Send test email" to the signed-in superadmin's address.
- Alert on the overview when email is not configured or failing, like the AI scanning alert.

## Optional phase 2 — recovery codes (no outside service)

- In Profile → "Recovery codes": generate 8 one-time codes, shown once, stored hashed.
- Forgot-password page offers "Use a recovery code": email + code → set new password. Codes left are shown in
  the profile. Helps staff whose email does not work; nothing is sent anywhere.

## What the user sets up

1. Free Resend account; add `aahastore.com`, copy its DNS records (SPF/DKIM) into Hostinger, wait for "Verified".
2. Create an API key (sending only) and add `RESEND_API_KEY`, `EMAIL_PROVIDER=resend`,
   `EMAIL_FROM=no-reply@aahastore.com` to both Vercel projects (hubwise and operations-platform-admin).
3. Later, with an own Hubwise domain: verify it in Resend and change `EMAIL_FROM`.

## Rollout

1. Build and test locally against staging with Resend's test sending.
2. Staging migration after a schema backup and a rolled-back rehearsal; then production the same way.
3. Release code; send a real reset to an address the user chooses, from Aaha and from the console.
4. Watch the console Email panel for a week.

## Invoice emails to branches

- Admins send a combined invoice through `POST /api/invoices/combined/<id>/send`
  (`src/server/business/billing/send-invoice.ts`). It calls `send_weekly_invoice_reporting` with the admin's own
  session, which sends like `send_weekly_invoice` and says, under the same locks, whether this call published the
  version. Only then (so two overlapping sends email once) each active `BRANCH_MANAGER` of the invoice's branch (in that business
  only) gets a separate email with the invoice PDF attached and a link to `/<business>/branch/invoices/weekly/<id>`.
- Sender name, logo and accent are the business's own, and reply-to is its invoice contact email. A business email
  never falls back to Hubwise's reply address; a reply address that fails the address check is left off.
- A failed email never undoes the send. The reply `{ sentAt, emailed, emailIssue }` tells the admin
  "Emailed to N branch managers", or why no email went out (not set up, no manager, today's limit reached,
  partial, failed).
- Re-sending a version that was already sent emails nobody.

## As built

- `src/server/infrastructure/email/` holds `sendEmail` and the Resend adapter.
- `src/server/notifications/deliver.ts` applies the daily cap (`EMAIL_DAILY_CAP`, default 80) and writes `email_log`.
  A share of the day is kept for password emails (`EMAIL_PASSWORD_DAILY_CAP`, default a quarter of the cap):
  they may use at most that much, and other emails can never use it. Each business, and the console, may use at
  most `EMAIL_PASSWORD_BUSINESS_DAILY_CAP` (default 10) of it. `reserve_email` enforces all three atomically.
  Recipients are stored only as a keyed hash (`src/server/infrastructure/keyed-hash.ts`, key `HASH_SECRET`,
  falling back to the Supabase secret key).
- Every reset request counts against its network address (keyed hash of `x-real-ip`) before any lookup, 20 an
  hour (`note_password_reset_request`, table `password_reset_requests`), including requests for unknown emails.
- Completing a reset tries signing out other devices twice; if both fail the page says so
  (`signedOutElsewhere: false`). Only a dead link (`code: "invalid_link"`) makes the page drop the token.
  `templates.ts` holds the branded templates.
- `src/server/auth/password-reset.ts` and `endpoints.ts` serve `POST /api/password-reset` and
  `POST /api/password-reset/complete`. The account lookup and email run after the reply (`after`), so the reply
  and its timing are the same whether or not the account exists.
- Until email is set up, the API answers `{ fallback: true }` and the page uses Supabase's reset email, as before.
- `src/server/infrastructure/identity.ts` is the only Supabase Auth dependency (`setPassword`, `signOutEverywhere`).
- The console Usage tab has an Email panel (status, sent today against the cap, 7-day failures, test email via
  `POST /api/platform/email/test`).
- The console needs `SUPABASE_SECRET_KEY` to complete console resets.
- The migration also reserves the `hubwise` business address in the database.

## Sending domain (console → Email)

- For domains Hubwise owns. A business's own domain is set up by hand for now.
- A platform admin adds the domain; Hubwise registers it with Resend (`resend-domains.ts`) and shows the DNS records to
  copy into the DNS provider (Hostinger for aahastore.com). "Check verification" asks Resend to check now.
- Once Resend says verified, the admin chooses the sender (`no-reply@<domain>`). It is stored in `platform_email_sender`
  (migration `202612040003`) and used by every email on both apps; `EMAIL_FROM` is the fallback.
- Statuses are always read from Resend by the server and saved through `platform_update_email_sender`, which only the
  server can call and which audits domain and sender changes. Emails use the chosen sender only while the stored status
  is `verified` (or `temporary_failure`); a failed domain pauses it and it resumes when verified again.
- Needs a Resend key with full access: `RESEND_ADMIN_API_KEY`, on the console project only.

## Not included

Admin-initiated resets, a per-business on/off switch, SMS, and emailing owner invitations. All fit on the same
email module later.
