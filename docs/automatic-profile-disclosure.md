# Phase 3.1.3A — Automatic profile disclosure backend

Historical Phase A report. Phases C/D now add Level 1 interests and informed self-enrollment; see [Interests and informed disclosure](interests-and-disclosure-onboarding.md). The original migration and evidence below remain historical, not current deployment instructions.

Implemented locally, backend only. Real-user matching/publication remains disabled. No existing account is enrolled. This version supersedes the old disclosure-disabled placeholder, but leaves Phase 3.1.1 message progress and the Phase 3.1.2 UI unchanged. No frontend disclosure or photo consent was added.

## Files and local migration

- `supabase/migrations/20261015020000_conversation_profile_disclosure.sql`: private enrollment prerequisite, fixture-only provisioning/cleanup, own revocation and replacement disclosure RPC.
- `scripts/profile-disclosure-migration.mjs`: exact local rehearsal/application with protected-data, historical migration, unrelated-function and profile privacy comparisons. Rehearsal rolled back; application advanced the local ledger from 26 to 27 entries. The original volume remains `supabase_db_dating-app` at `/var/lib/postgresql/data`, PostgreSQL 17.11, Docker context `desktop-linux`.
- `scripts/profile-disclosure-fixtures.mjs`: private test helpers, explicit projection assertions and deliberately fake profile values.
- `scripts/profile-disclosure-acceptance.mjs`: bounded owner-invoked real local GoTrue/PostgREST acceptance, with no identity, credential, target or clock arguments.
- `tests/profile-disclosure.test.mjs`, `tests/profile-disclosure-db.test.mjs`: command, projection, SQL authorization, actual authenticated HTTP and lifecycle tests.
- `scripts/matching-worker-fixtures.mjs`: remove only proven fixture enrollment before removing its provenance registry, in the existing single cleanup transaction.
- `scripts/chat-local-fixture.mjs`: recognize only the specifically named 27th migration, retaining exact loopback API and local Docker checks.
- `scripts/reveal-progress-acceptance.mjs`, `tests/reveal-progress-db.test.mjs`: the existing unenrolled progress fixtures now expect disclosure denial, while progress assertions remain intact.

Historical migration files and their ledger entries were not rewritten. The migration creates an empty table; there is no backfill, signup trigger change, Terms inference, account update or matching enrollment. Aggregate preservation files use the existing ignored `docs/matching-*-baseline.json` / `*-preservation.json` patterns. The private backup was not accessed.

## Exact disclosure contract

Authenticated RPC: `public.get_conversation_disclosure(p_conversation uuid)`.

Successful JSON contains only `authorized`, `policy_version`, `unlocked_level`, `disclosure_enabled`, `fields`, and `photo_access`. Policy is `automatic-profile-disclosure-v1`. `photo_access` is always false. The caller cannot supply a level, peer ID or field list. Only the **other** canonical member's current profile is projected.

| Level | Existing message requirement | Allowed `fields` keys |
| --- | --- | --- |
| 0 | Below first milestone | None |
| 1 | 5 total, at least 2 each | None: interests/hobbies do not exist in the schema |
| 2 | 10 total, at least 4 each | `first_name`, computed integer `age` |
| 3 | 15 total, at least 6 each | Previous keys plus `bio` |
| 4 | 20 total, at least 8 each | Same as Level 3; photos still inaccessible |

Null/blank names or bios and absent dates/profile rows yield omitted keys, not invented values. Age uses the authoritative conversation admission instant's Europe/Bucharest date and the existing birth date; no birth date is returned. An invalid under-adult age is omitted. The server reads only first name, birth date for calculation, and bio when eligible. It never serializes a profile row or automatically includes future columns. No gender, city, location column, email, identifier, legal record, matching fact, vote or photograph is included.

Level 4's eligibility is conveyed by the existing authoritative level. It does not create photo permission, requests, consents, URLs or Storage access. No interests/hobbies schema or data was invented, and no additional Level 3 fields were designated.

## Enrollment and future participation

`private.profile_disclosure_enrollments` has:

- `user_id` primary key referencing Auth with RESTRICT deletion.
- A constrained version, server-generated `accepted_at`, nullable server-generated `revoked_at` and revision.
- A required `fixture_round` foreign key with RESTRICT deletion and an index for exact cleanup.
- Enabled RLS, no browser/service-role/worker table privileges or policies, and no Realtime publication.

**Both participants must have active, matching-version enrollment for the exact fixture scope**, including at Level 0. Missing, one-sided or revoked enrollment returns neutral SQLSTATE 42501, `Relationship unavailable.` No peer enrollment details are returned. The progress RPC remains available to otherwise authorized members without enrollment and still returns anonymous counts only.

The only provisioning helper is private and owner-only: `private.profile_disclosure_enroll_fixture(round,user)`. It requires the existing strict publication provenance, registration after the fixture boundary, the exact new synthetic scope, and membership in that scope. It cannot enroll any of the six legacy developer accounts. This is explicitly **test enrollment**, not real-user consent evidence. Repeated provisioning does nothing to existing records and cannot clear revocation.

There is deliberately no ordinary-user or production enrollment endpoint. A future reviewed backend/onboarding integration must support affirmative enrollment after presenting the versioned automatic-disclosure notice, a preview of eligible profile information, milestones, opt-out implications, and independent future photo consent. The fixture-only foreign-key contract must be evolved explicitly before real enrollment. Existing Terms acceptance, Auth metadata, profile completion and Start Matching do not establish this approval. Legal basis, notice wording and compliance review remain future work; this phase makes no GDPR compliance claim.

`public.revoke_profile_disclosure_enrollment()` authenticates the caller, takes no user parameter and idempotently revokes only their own record. Revision moves from 1 to 2 on first revocation; repeated calls do not change it. Revocation blocks subsequent disclosure in both directions, including in a Connection. There is no reenrollment shortcut. Restrictions do not prevent a caller from opting out. It does not delete messages, close a relationship or erase information already delivered to a device or remembered by a person.

Pause remains the existing future-matching action and does not revoke disclosure in an already authorized conversation. This distinction must be explained in future UI. Future production eligibility must enforce appropriate enrollment before participation; this phase does not change matching admission or silently enroll existing participants.

## Authorization and serialization

The RPC verifies identity, takes the existing READ COMMITTED global transaction gate `(2101,1)`, and calls `private.messaging_authorize` before accessing enrollment or profiles. That preserves membership, release, exact new-synthetic provenance, Block, safety and active relationship checks. It uses `get_conversation_reveal_progress` unchanged; 9+1 remains Level 0.

Enrollment, profile edits, messages, Block/safety and lifecycle changes all use the same gate. Profile updates already have the existing statement-level gate; this migration adds none to profiles. Enrollment's new statement gate runs before tuple locks. The RPC checks `messaging_admission_time` again **after** progress and profile reads, so a request that reaches the deadline before its final admission check is denied. It does not use browser time or a user-selected milestone.

Permanent mutual Keep preserves the same conversation and progress. End Connection, Block, safety restrictions and expired/closed temporary relationships deny disclosure; Unblock does not resurrect them. Existing fixed daily expiration policy is unchanged.

SECURITY DEFINER functions have empty fixed search paths and schema-qualified statements. Default EXECUTE is explicitly revoked from PUBLIC, anon, authenticated, service_role and matching_shadow_worker; only the two narrow public member functions grant authenticated EXECUTE. Private enrollment management additionally verifies the trusted session/role and provenance. Direct access to another user's profile remains blocked by the unchanged owner-only profile RLS.

Authorization protects future API responses. It cannot recall data already delivered. Bio and first name are user-authored text: the column allowlist does **not** semantically redact contact information a person voluntarily types into those approved fields. Future notice/profile-preview and abuse controls must address this; this implementation does not claim to filter arbitrary personal information embedded in free text. No forbidden structured profile column is disclosed.

## Verification and limitations

Final selected inventory: **113 tests passed, 0 failed, 0 skipped/deferred, 0 cancelled**, including Node test parent entries. Repeated attempts are not double-counted:

- 23 new disclosure database/integration entries: every level, unequal contributions, null/blank/missing profile values, current edits, exact payload allowlist, own/peer direction, missing/one-sided/revoked enrollment, replay protection, RLS/negative roles, legacy provisioning rejection, Block/Unblock, all three safety restrictions, expiry, mutual Keep/End, real GoTrue JWT/PostgREST calls and exact cleanup.
- 21 existing progress database/integration entries: unchanged thresholds, message nonce behavior, authorization/lifecycle, a genuine independent-session send/read serialization test, and now successful actual authenticated local HTTP integration.
- 69 command/projection, messaging, chat controller/rendering and progress UI regression entries.

The first database attempt reported 43 entries: 41 passed and 2 failed (one missing-profile subtest plus its parent). The synthetic deletion changed versioned eligibility facts using real time earlier than the fixture's future admission clock; the existing monotonic-clock safeguard correctly rejected it. The test now uses the established private fixture clock wrapper and rolls back the deletion. The final disclosure rerun passed 23/23; the progress suite had already passed 21/21. No production safeguard or migration was changed to accommodate this test.

TypeScript and production build passed. Lint passed with the existing unused `privateClient` warning in `tests/rpc-security-test.mjs`. Vite retains the existing >500 kB main-chunk warning (613.57 kB, gzip 177.14 kB), plus a plugin timing notice. No frontend source, dependencies, environment, Docker configuration or ports changed in this phase. The full historical database suite and browser acceptance were not rerun or counted.

Full protected Auth/profile/preference/legal/safety/participation/history fingerprints matched before/after migration and synthetic tests. All six accounts remain; new enrollment rows, messages, matches, fixture scopes and fixture accounts are gone. All 26 historical migration ledger entries, their source checksums, unrelated functions and profile privacy policies/grants matched the pre-migration baseline. Production publication remains disabled. No backup, Cloud, reset, deployment, commit or push was performed.

Cleanup proves registered scope before deleting enrollment and uses the existing exact-scope fixture transaction. RESTRICT foreign keys deliberately do not invent production retention/erasure cascades. A future production erasure policy and enrollment retention need explicit review. Abrupt process/power/database loss can interrupt JavaScript's `finally`; any surviving scope needs trusted existing exact-scope recovery, never a reset or broad cleanup. Do not kill the process during cleanup.

## One owner manual acceptance

From PowerShell in the repository root, run exactly:

```powershell
node .\scripts\profile-disclosure-acceptance.mjs --local-synthetic-disclosure acceptance
```

This was **not executed as the owner acceptance command**. It creates only new registered synthetic accounts, authenticates both normally, verifies missing enrollment denial, enrolls those fixtures only, walks Levels 0–4, checks exact peer field keys, verifies photos remain hidden, revokes enrollment and verifies both directions deny. It signs out and removes exact-scope records in `finally`, verifies protected hashes, and prints only sanitized level/field-count and pass/cleanup booleans. Expected final result includes `manual_disclosure_passed: true`, `synthetic_cleanup: true`, and `protected_accounts_unchanged: true`. No manual browser session or protected account selection is required.

Stop at Phase 3.1.3A. Disclosure UI, real enrollment, interests/hobbies schema, photo storage/consent and production publication remain deferred.
