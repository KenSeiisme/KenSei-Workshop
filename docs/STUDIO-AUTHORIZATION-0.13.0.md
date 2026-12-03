# KenSei Studio authorization 0.13.0

New accounts remain revoked until an administrator explicitly grants access. Submitting an application never grants a license. The existing 48-hour lease, two-installation default and two self-service transfers per rolling 30 days are unchanged.

## Operations

- User page: `/projects/kensei-studio/account/` (also `/zh-hant/...`). Submit an optional note of up to 500 characters, update/cancel one pending application, view decisions and the latest ten requests, and rename owned computers. An App-supplied current-device hint only highlights an already-owned device; it never selects an identity for authorization.
- Administrator page: `/projects/kensei-studio/admin/`. Applications open first, FIFO, 25 per page with search/status filters. Approve with a seat limit or reject with a reply after confirmation. Decisions require the displayed request version. A concurrent edit/review returns conflict and must be refreshed. Manual access grants also resolve pending applications.
- Account, pairing and authorization state are verified server-side. Neither browser flags nor user-controlled metadata establish administrator access. No email service was added; decisions and replies appear on the website and in the App.

## Backend deployment

Migration `20261203031601_studio_access_requests_and_license_summary.sql` was applied on 2026-12-03. It adds private request storage, versioned review transactions and optional desktop summary metadata. It preserves existing accounts/grants and retains the old RPC behavior in a private, non-service-executable helper for 0.12 clients. The public service-only RPC dispatches both versions. Request tables have RLS and no browser grants/policies. Do not expose the private helper or grant ordinary users table writes.

`studio-license` Edge Function version 2 is active. Platform JWT checking remains disabled because the function independently validates Google-backed browser identities and installation challenge proofs. Signing material stays in Vault; clients contain only the public verification key. Never copy private keys, authentication state or service-role credentials into this repository or desktop package.

Pre/post migration account fingerprints and count (four accounts) matched. The account default remained revoked, request RLS was enabled, authenticated RPC execution remained denied, and the legacy helper was not executable by the service role. No real account was granted or revoked by deployment.

## Verification

- `node tests/database/studio-authorization.mjs`: 30 isolated checks passed, including request lifecycle, ownership, stale/concurrent reviews, two-seat races, summaries, rename, pagination and private permissions.
- `node tests/database/studio-license.mjs`: 33 existing licensing checks passed against all three migrations; existing active/legacy-pending data was preserved.
- `node tests/browser/studio-authorization.cjs`: English/Traditional Chinese application → edit → cancel → resubmit → reject → resubmit → approve, safe text, rename and mobile layout passed with isolated mock identity.
- `node tests/browser/studio-license.cjs`: localized pairing confirmation, account/admin details and desktop/mobile layout passed.
- `node tests/browser/studio-license-defaults.cjs`: revoked defaults and explicit grants passed in both languages.
- Google identity tests and the desktop installer upgrade are separate acceptance gates. Mock identities and PGlite do not prove live Google sign-in. The designated ordinary QA account is kept out of source. Do not perform destructive tests on unrelated users.

Supabase issue checks completed for security, performance and health. The new private-table “RLS with no policy” informational finding is intentional; its absence of browser policy denies access. Newly added indexes are initially unused. Existing unrelated platform findings were preserved, not silently changed. See [RLS linter guidance](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy).

The App installer/update-feed release follows its separate controlled release process after live acceptance. Website source deployment does not itself publish a desktop installer.

## Review request contract fix — 2026-12-03

The first website implementation sent `approve` / `reject` while the production Edge validator and SQL RPC accept `approved` / `rejected`. Both review buttons therefore returned HTTP 400 `invalid_request`. This was a website request-value mismatch; account switching was not the cause, and existing pending requests remain intact.

Both buttons and their confirmation branch now use the existing backend contract. The previous browser mock also used the incorrect verbs, allowing its isolated UI checks to pass. It now rejects unsupported decisions. A new `tests/browser/studio-authorization-integration.cjs` forwards browser requests through the production Edge handler and all three real SQL migrations in isolated PGlite, mocking only Google identity. It reproduced the old failure (`reject` → 400) before the fix and then passed both languages for rejection, explicit approval, stale-review conflict, preserved revoked status until approval, and issuance of a signed 48-hour lease.

Run the registered regression group with `node scripts/test.mjs studio-authorization`. Every integration run writes a new `_qa/studio-approval-integration-<timestamp>` directory. No schema, access checks, quotas, account grants, application versions or desktop binaries are changed by this website fix. After deployment, reload the administrator page before retrying the existing application.
