# Migration 55 — controlled local installation preparation

Candidate: `supabase/pending-migrations/20261022040000_web_push_notifications.sql`

SHA-256: `1e26fe74e6cfb0ad9e05beeb35a03b41ac60100165abfd4fa9749536c177624a`

**GO for the controlled 54 → 55 procedure below, conditional on a successful current read-only preflight and separate owner installation authorization.** No source incompatibility was found. Current live identity/ledger are owner-reported, not independently reverified in this sandbox. Do not install if the preflight differs or fails. Push activation, keys, subscriptions and worker execution are separate operations and are not approved by this procedure.

## Evidence and scope

The owner reports all four P55 disposable SQL categories passed with `cleanup: verified_removed`. This establishes the pinned candidate's compilation and the tested authorization/cooldown/view/revocation/rollback/deletion behavior in the isolated environment. It does not establish current live state, native-device delivery or the execution of the newly prepared installation wrapper. This wrapper adapts the existing reviewed migration-54 entrypoint and serializable preservation approach; its new SQL construction and control flow were tested offline only.

This preparation executed **no Docker, SQL, Auth/Storage/provider request, installation or worker**. It changed no database records, private runtime files, approvals, receipts or policies. Candidate 55 and migrations 1–54 remain unchanged. No application/frontend changes, VAPID secrets, npm dependencies, generic migration system or new approval mechanism were added.

## Guarded contract

Entry point: `scripts/push/install.mjs`. SQL builder: `scripts/push/upgrade.mjs`.

- Requires the existing normal UID-1000 Linux owner terminal in `/home/developer/Projects/beyuno`. Reuses `localInvocation()`, `inspectFresh()`, the installed metadata helper, existing runtime/provenance checks and matching startup/historical-smoke receipts. It does not assume the database is empty or run the historical six-account acceptance harness.
- Uses only the existing controlled local Docker/psql command, fixed project/socket/container/database, and no caller-supplied URL, SQL or identity. It repeats runtime/receipt and pinned Realtime 2.143.4 metadata checks immediately before dispatch. A restarted/replaced or unenrolled runtime is a stop condition; this tool never rewrites receipts to accept it.
- Verifies all original 51 source files and original config/legal seed through the existing source pins. The live ledger must equal those 51 exact version/name identities plus exact single-statement source hashes for 52, 53 and 54. As with the existing ledger contract, historical CLI-split statements for 1–51 are not falsely claimed to be rehashed byte-for-byte in the live ledger.
- Requires the exact 55 source hash and source-pinned 52/54 dependency files. Checks PostgreSQL 17, database/user `postgres`, role `none`, ordinary non-superuser migration owner with required existing privileges, Auth helpers, required columns, the privacy/lifecycle helper bodies and security modes, original export body, installed native Realtime functions/policies/triggers, RPC-only messages, and production/initialization seals. No privilege repair, role escalation, token minting, initialization or lifecycle mutation is performed by preflight.
- Rejects partial installation, unexpected existing push roles/tables/functions/triggers, active installer/worker SQL sessions, ALL TABLES/private-schema publications and published notification tables. Native Realtime tenant/partition checks are the same as migration 54. Missing dependencies fail closed without automatic service changes.
- Install runs one SERIALIZABLE transaction using the existing lifecycle advisory gate. It retains 5-second lock and 30-second statement limits, adds a 60-second transaction timeout, and has a 120-second client timeout. It does not add manual `LOCK TABLE` operations or grant extra Auth/Storage privileges to solve locking problems.
- Within that transaction, it snapshots hashes of **all existing rows** in `auth`, `storage`, `public` and `private`, including accounts, sessions, conversations/messages, photos, moderation/scenario state and deletion ledgers. Hashes and comparisons remain inside PostgreSQL; neither private rows nor their individual hashes leave the server. It also compares existing function metadata/bodies, table ownership/ACL/RLS, policies, constraints, triggers and logical publications.
- The only snapshot exceptions are the seven explicitly new tables, the new functions/triggers and their FK triggers, and the intended export-function body replacement. The export's OID, owner, grants and other metadata remain compared; its new body is separately source-verified. Existing privacy-deletion functions are not replaced. No old account/profile/consent/message/photo rows are backfilled or rewritten by this migration.
- Before commit, verifies new function bodies/types/owners/security modes/search paths/ACLs, table ownership/RLS/private ACLs, cascading FKs, trigger bindings, narrow NOLOGIN worker role/membership, and **disabled, unconfigured, empty delivery state**. Six non-config notification tables must be empty; configuration must contain only the expected singleton with `enabled=false`, `public_key=NULL`, origin `http://localhost:5173`.
- Inserts exactly migration 55 and its original, unwrapped source into the ledger **in the same transaction**, verifies the exact resulting 55-row ledger, then commits. There is no retry, downgrade, reset, broad cleanup or automatic key enrollment.

Preservation is a comparison of the install transaction's consistent snapshot and its own effects. It is not a global freeze or proof that independent clients did nothing concurrently, nor physical-file reinspection. This task makes no Storage/file API calls. Keep ordinary manual testing and Node photo/matching/privacy/push workers quiet during the owner installation window; do not restart Docker containers. If the installer lacks required existing privileges or times out, stop rather than grant broader ones.

### Why installation cannot send external notifications

No push provider is called from SQL. Message/match triggers only attempt server-side intents, and intent creation returns while configuration is disabled. Fresh notification tables contain no subscriptions, public key, preferences, historical backfill or deliverable events; postchecks enforce this before commit. The existing worker also refuses disabled configuration and cannot manufacture a job from empty tables. The installer imports neither the sender nor worker, reads no key file, and never enables delivery. `NOTIFY pgrst` merely reloads API schema; it is not a Web Push send.

## Exact owner-terminal procedure

Use the ordinary `developer` terminal with the already working Docker group access. No `sudo`, socket permission change, `npx`, service restart or override of the target is needed. Docker/Supabase/PG/loader target overrides must be absent under the existing local-invocation contract. Close manual testing tabs and leave background mutation tools stopped during this short window; do not change account data to satisfy a check.

1. **Read-only preflight — safe next command:**

   ```sh
   cd /home/developer/Projects/beyuno
   node scripts/push/install.mjs --inspect-read-only
   ```

   Require exit 0 and `code: PUSH55_READONLY_VERIFIED`, `project: beyuno-linux-fresh`, `ledger: 54`, `realtime: 2.143.4`, exact candidate hash, `runtime_identity: receipt_matched_and_rechecked`, `push: not_installed`, `existingData: not_modified`, `external_notifications: not_dispatched`.

   This command inspects Docker metadata and executes only read-only catalog/seal/empty-state assertions. It calls no push, lifecycle, Auth, deletion, token, Storage or mail API/RPC. Any mismatch, partial state or active installer/worker is **NO-GO**. Preserve the sanitized output and stop.

2. **Only after separate owner GO — install once:**

   ```sh
   node scripts/push/install.mjs --install
   ```

   Require exit 0 and `code: PUSH55_INSTALLED`, `ledger: 55`, `existingData: unchanged_in_install_transaction`, `push: disabled_unconfigured_empty`, `external_notifications: not_dispatched`, and the same project/hash/runtime/version fields. This is the only mutating command in this procedure. Do not chain it automatically after preflight or run it twice.

3. **Read-only post-install verification:**

   ```sh
   node scripts/push/install.mjs --verify-read-only
   ```

   Require exit 0, `code: PUSH55_READONLY_VERIFIED`, `ledger: 55`, `push: disabled_unconfigured_empty`, same identity/hash/version, and `existingData: not_modified`. It checks installed bodies/ACLs/triggers/RLS, seals and empty delivery state without minting tokens, preferences or subscriptions. This is an installation verifier, not a future configured-worker health check; enabling/configuring push later intentionally violates its fresh-install expectations.

The existing Dev Mode ledger contract already recognizes exact 51, 52, 53, 54 and 55 states. No Dev Mode command, fixture creation, scenario cleanup or runtime approval update is needed. Its existing scenario/runtime identities remain unchanged. Historical migration-specific verifiers still require their own exact ledger and are not post-55 health commands.

## Failure, disconnection or unknown completion

Failure emits `PUSH55_NOT_CONFIRMED` with a fixed stage/operation/condition, SQLSTATE where available and dispatch/uncertainty classification. Raw stderr, exceptions, SQL, credentials, links, subscription endpoints and private data are suppressed.

- Failure before SQL dispatch means this invocation made no database changes. Resolve the reported precondition without altering identity/state records merely to make the check pass.
- After install dispatch, **never infer rollback from client exit, SQL error, timeout or missing success marker**. Do not retry the installer, reset, delete tables/roles/ledger rows, clear receipts or launch recovery. A commit acknowledgment can be lost after commit.
- Obtain separately approved read-only reconciliation using the existing prepared entrypoint:

  ```sh
  node scripts/push/install.mjs --reconcile-read-only
  ```

  It rejects an active installer session and unknown/partial states, then verifies either exact 54 with no push objects/original export or exact 55 with fully verified disabled/unconfigured/empty objects. It uses a repeatable-read read-only snapshot, so its marker/ledger agree. If the installer is still active, stop and allow its server-side timeout to resolve before any further owner-approved read-only check; do not cancel sessions automatically.
- Successful reconciliation reports `PUSH55_RECONCILED`, ledger 54 or 55, and `original_install_preservation: not_reestablished_by_reconciliation`. It proves the observed schema/state, **not** an independent replay of the lost transaction's before/after data comparison. Retain that limitation. A 54 result permits considering a new attempt only after a new owner decision; a 55 result forbids reinstallation. Failed reconciliation means preserve evidence and investigate, not cleanup.

## Verification and remaining gates

Offline: **52 tests passed, zero failures/skips**: 11 new migration/CLI tests plus the 27 push and 14 migration-54 regression tests. They cover exact pins/ledgers, transaction ordering, narrow preservation exceptions, dependencies/security assertions, read-only construction, repeated runtime validation, disabled delivery, missing acknowledgment/timeouts, single dispatch/no retry and diagnostic sanitization. Lint passed with only the pre-existing `privateClient` warning. Syntax, whitespace and source-integrity checks passed. These are fakes/source checks, not a live catalog or a native run of this new wrapper.

No frontend changes were made; no browser acceptance, worker delivery or database operation was run here. The owner's four P55 SQL passes apply to the candidate and prior disposable procedure. If an exact rehearsal of the new preservation wrapper is required, review that separately; no additional disposable execution is performed or implied by this preparation.

Files changed for this preparation only:

- `scripts/push/upgrade.mjs` — new fixed SQL builder/read-only checks and preservation comparison.
- `scripts/push/install.mjs` — new entrypoint adapted from migration 54.
- `tests/push-upgrade.test.mjs` — focused offline fakes.
- `docs/beyuno-push-migration-review.md` — this procedure and evidence limitations.
- `docs/beyuno-web-push-pwa.md` — link/current installation-preparation status.

**Next owner action: run only step 1 and review its sanitized output. Migration 55 is not installed by this task.** VAPID provisioning, configuration enablement, worker startup, provider/Android/iPhone delivery, hosted-worker transport and public deployment remain separate gates. Production matching remains sealed.
