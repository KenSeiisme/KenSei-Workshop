# Studio authorization defaults correction — 2026-12-02

The administrator selector previously mapped a pending account to `active`, so saving a new account without changing the selector could grant access. The corrected selector starts new, pending and unknown accounts at `revoked`, while preserving existing active/suspended/revoked selections. Granting access requires explicitly selecting Authorized and confirming Save authorization.

The follow-up migration sets the accounts table default and unregistered-user admin-list fallback to `revoked`. It does not modify any existing account, activation, audit entry or signing key. Legacy pending accounts remain unlicensed. Only administrators may activate an account; pairing and Google sign-in do not grant a lease.

Regression coverage: existing-account migration preservation, new-account listing/sign-in/pairing without a token, explicit administrator approval/revocation, seat limits, proof verification and RLS; English/Traditional Chinese selector defaults, cancelled grants, untouched saves and existing authorized accounts. Production checks compare account fingerprints and privilege/default metadata; no real user is used for destructive tests. This server/website fix does not require a new desktop installer or invalidate already-issued offline licenses.
