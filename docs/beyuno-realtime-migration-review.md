# Realtime migration 54: local installation review

**Current recommendation: NO-GO for installation pending the corrected
disposable SQL rerun.** The owner subsequently reported a successful
`REALTIME54_READONLY_VERIFIED` inspection: ledger 53, Realtime 2.143.4,
existing data not modified. That report was not independently repeated here.
No Docker, live SQL, Auth or Storage calls were made during this preparation
or the snapshot correction below. No migration was installed.

## Disposable snapshot failure correction

The owner-reported run stopped at `realtime54-upgrade-and-preservation`,
`P54_OP_BEFORE_SNAPSHOT`, SQLSTATE `42702`; cleanup was `verified_removed`.
The shared `pg_temp.p54_snapshot()` helper declared a PL/pgSQL record named `t`
and reused `t` as the `pg_trigger` row alias in `to_jsonb(t)`. That is an ambiguous
PL/pgSQL variable/SQL row reference. The failing statement was the first
`CREATE TEMP TABLE p54_before ... AS SELECT pg_temp.p54_snapshot()`; the ambiguous
expression is in its `existing_triggers` catalog aggregate. The candidate
migration itself had not been reached.

The trigger aggregate now uses `pg_catalog.pg_trigger AS trigger_row`, with
`to_jsonb(trigger_row)`, `trigger_row.oid` and `trigger_row.tgname`. The dynamic
row-hash SQL retains its independent alias: PL/pgSQL variable substitution does
not occur inside an EXECUTE command string. No conflict-resolution setting was
changed. See [PostgreSQL 17 variable substitution](https://www.postgresql.org/docs/17/plpgsql-implementation.html#PLPGSQL-VAR-SUBST).

Catalog snapshot errors now retain their original SQLSTATE and use the fixed
`P54_SNAPSHOT_CATALOG_FAILED` diagnostic. The disposable error parser retains the
last reviewed upgrade operation/test step, recognizes this marker for non-P0001
errors, and suppresses raw messages, context and unreviewed operation names.
Fingerprint coverage, ordering, exclusions, privileges, transaction boundaries
and cleanup are unchanged. Migration 54 and its `4a3de5c0...` hash are unchanged.

Files changed by this correction only:

- `scripts/chat-realtime/upgrade.mjs`
- `scripts/validate-privacy-disposable.mjs`
- `tests/chat-realtime-upgrade.test.mjs`
- `docs/beyuno-realtime-migration-review.md`

Focused offline verification: **80 tests passed, zero failures/skips** across
`tests/chat-realtime-upgrade.test.mjs`, `tests/privacy-disposable.test.mjs` and
`tests/disclosure-upgrade.test.mjs`. Syntax, lint and diff checks passed; lint
retains the pre-existing unused `privateClient` warning. These tests check the
alias regression, diagnostics/sanitization and existing safety contracts; they
are not SQL execution evidence.

All five P54 categories below were **not reached** in the reported failed run.
No disposable rerun or cleanup was executed from this sandbox: the prior owner
restriction against attempting Docker access here remains in effect, and local
PostgreSQL executables are unavailable. Run the existing owner-terminal command
below once; installation remains blocked until all five categories and verified
cleanup are reported. Preserve the previous run record; no cleanup/retry of that
old run is needed or performed by this correction.

## Candidate correction

The supplied candidate SHA-256 was
`39c4732c70ac92523262b1346845f00890b4d2ac41dc33293ec91ea01545b8e2`.
Source inspection identified a real compatibility defect: Realtime v2.143.4's
native join authorization inserts temporary message probes without `private`;
the table default is `false`. Requiring `private=true` in SELECT policies denied
legitimate private subscriptions. Both the newer `realtime.authorize` path and
the transaction-based fallback use those probes.

The correction removes that field predicate from the two authenticated SELECT
policies. It retains exact topic/JWT account/session equality, current eligibility,
Broadcast-only access, restrictive fences and browser write/Presence rejection.
Private routing is enforced independently: every server send uses `true`, every
Beyuno subscription uses `private:true`, and native public/private topics have
separate routing. Enabling public channels globally does not deliver these private
hints to public names. This migration does not change tenant configuration or
claim that arbitrary public channels elsewhere are disabled.

**New candidate, requiring review:**
`4a3de5c08dfe0ddcb5ff7130d7f7ba0b0609965518a24d1ab2b9f80063eaa3ce`

Path: `supabase/pending-migrations/20261022030000_chat_realtime_notifications.sql`.
The explicit Dev Mode ledger pin now uses this hash; it rejects the old candidate.
Migrations 1–51, legal seed and original configuration were byte-verified against
their baseline pins. Migration 52 retains
`0f649c0411dbffe457b973e7c3dfa2d1172e8588fe924b3402b89eae4bb81c56`;
migration 53 retains
`3b1c79d2d780affe911e3d901b56ee282323e4508c264bd30a520e58cc13c31c`.

Pinned primary sources reviewed:

- [Native tenant schema, authorization probes and send implementation](https://github.com/supabase/realtime/blob/v2.143.4/priv/repo/tenant_db_dump_17.sql)
- [Native authorization paths](https://github.com/supabase/realtime/blob/v2.143.4/lib/realtime/tenants/authorization.ex)
- [Private channel join and routing](https://github.com/supabase/realtime/blob/v2.143.4/lib/realtime_web/channels/realtime_channel.ex)
- [Tenant migration loading](https://github.com/supabase/realtime/blob/v2.143.4/lib/realtime/tenants/migrations.ex)

## Security findings

- `private.messages` remains RPC-only. No table privileges, historical message
  changes, matching publication, Auth/Storage policies or lifecycle changes.
- Only the receive predicate gains authenticated EXECUTE. Five helpers are
  postgres-owned SECURITY DEFINER, empty `search_path`, qualified references;
  all other browser/service execution is revoked and checked.
- Subscription admission checks verified JWT user/session selectors against the
  active Auth session, recipient membership, account availability, pair safety,
  current lifecycle time, temporary expiry/Connection state, and release provenance.
- Dispatch repeats eligibility per recipient/session under the existing lifecycle
  advisory gate. It does not rely on cached join policies. Block, closure, suspension,
  queued deletion and expiry suppress new hints; session deletion/expiry excludes
  that session. Unknown provenance/errors suppress hints.
- Restrictive SELECT/INSERT/UPDATE/DELETE fences apply even if another permissive
  policy exists. Presence probes are not readable and browser writes are denied
  inside the private chat namespace. No helper admits or activates a round during RLS.
- Application payload is `{}` and event is `changed`. Native `realtime.send` adds
  a random transport `id`; no message/sender/count/photo/disclosure data is sent.
- Hints are inserted in the message transaction and disappear on rollback. Native
  send can warn and omit a hint; the authorized 30-second idle reconciliation is
  therefore essential. There is no delivery guarantee for Broadcast alone.
- Existing cached subscription policies are not immediate socket eviction.
  Already-admitted/in-flight empty hints can arrive after revocation; fresh RPC
  authorization remains decisive. Native Auth updates do not all acquire Beyuno's
  gate, so session eligibility is an admission-time check, not a lock on GoTrue.
  Cross-process timing/WebSocket behavior still needs manual verification.

## Owner-executed disposable verification (not executed here)

From the normal `developer` terminal with existing Docker access:

```sh
cd /home/developer/Projects/beyuno
node scripts/validate-privacy-disposable.mjs --run --realtime54
```

This extends the existing validator; no Supabase CLI startup/reset, live project
inspection or live connection occurs. It creates nonce-owned `beyuno-p52-...`
DB/Auth/Storage/Realtime-artifact containers and one internal bridge. No published
ports, named volumes or bind mounts. PostgreSQL data is tmpfs. Only cached pinned
images are used; missing images stop the run without pulling.

The extra Realtime container is a read-only artifact reader, **not a running
Realtime WebSocket server**. It extracts the image's built-in PostgreSQL 17 tenant
dump. The dump must match the reviewed upstream v2.143.4 SHA-256:
`f98beb234131e3295d2d7651607db5b79a754b7c745b1a853ba0e1b76f757c47`.
A different artifact stops for review, never substitutes hand-written native
functions. Native schema/partition bootstrap uses `supabase_admin` only after
fresh disposable cluster identity checks. Migration installation/tests use the
normal `postgres` role. No extra grants are given to make policy DDL pass.

The validator reconstructs all original migrations, performs the existing eight
P52 and four P53 checks, installs the exact corrected 54 through its real installer
SQL builder, and creates an independent disposable cohort. Existing solver and
registered synthetic publication establish its conversation; no fabricated match
or solver result. Tests use native `realtime.authorize` and `realtime.send`.

Expected new categories:

- `P54_PASS_NATIVE_JOIN_AND_RESTRICTIVE_POLICIES`
- `P54_PASS_RPC_ONLY_AND_EMPTY_PRIVATE_DISPATCH`
- `P54_PASS_REVOCATION_AND_SESSION_ISOLATION`
- `P54_PASS_TRANSACTION_ROLLBACK`
- `P54_PASS_CONNECTION_AND_END`

Require final `status: disposable_sql_passed`, all five categories, corrected
candidate hash, `liveProject: not_accessed`, **and** `cleanup: verified_removed`.
Native catalog mismatches, policy DDL permissions, grants, assertions, timeouts or
unconfirmed cleanup mean STOP. Cleanup checks nonce, container/image/network IDs
and labels before removing only this run's resources. Private `/tmp/.../run.json`
evidence survives. Old P52/P53 cleanup records remain readable.

The P53 result parser now includes digits in category identifiers, so it reports
all four existing assertions (including V1/V2) rather than omitting two labels.
Their SQL tests and migration files were not changed.

This validates native database authorization and transactional storage, not
WebSocket delivery, replica lag, tenant routing, actual GoTrue JWT minting, or
simultaneous cross-process revocation. No new acceptance framework or service.

## Live read-only preflight (separate owner execution)

Only after reviewing the corrected hash and disposable result:

```sh
cd /home/developer/Projects/beyuno
node scripts/chat-realtime/install.mjs --inspect-read-only
```

This reuses `inspectFresh`, daemon/storage provenance, project resources, historical
clean-smoke/startup receipts and existing operation/recovery interlocks. It adds
fixed Realtime metadata inspection and one bounded READ ONLY transaction. No
Realtime authorization probes are called: those insert temporary rows and are
reserved for the disposable tests.

Requires exact 53 ledger including pinned 52/53 source statements, PostgreSQL 17,
normal postgres session, native Realtime v2.143.4 image/reference and database
connection configuration, native send/authorize body identities, tenant migration
head `20261009120000`, native RLS/grants, one active `realtime-dev` tenant, today's
native partition, unchanged production/beta seals, no partial 54 helpers/policies
and no outstanding installer session. Unknown configuration remains rejected.
Only sanitized status/version/hash/ledger information is printed; no container
environments, tenant secrets, row contents or SQL errors leave the process.

Expected `REALTIME54_READONLY_VERIFIED`, ledger 53, realtime `2.143.4`.
If an assertion fails, preserve the result and investigate; do not adjust policy,
receipts, tenant settings or native function pins to force a pass. Runtime
requirements have not been observed on the existing instance by this task.

## Future installation (NOT authorized or executed by this preparation)

After both gates pass, stop manual app/Dev Mode activity voluntarily and obtain
separate owner approval for this exact new hash. Do not stop/restart containers.

```sh
cd /home/developer/Projects/beyuno
node scripts/chat-realtime/install.mjs --install
node scripts/chat-realtime/install.mjs --verify-read-only
```

The installer rechecks runtime identity before SQL, takes the shared advisory gate,
requires exact 53 and absent 54 objects, installs and records original source in
one SERIALIZABLE transaction, and verifies exact 54 ledger/function bodies,
ownership/ACL/search paths, six policy expressions/roles and two trigger bindings.
It compares server-side fingerprints of all existing Auth/Storage/application
rows, existing routine/policy/trigger definitions, table security and publications
before commit. Fingerprints/rows are not printed. This proves no changes by the
installation transaction; it does not assert that other clients never commit.
No broad table write grants, role escalation or SHARE locks are added. Dev Mode
already accepts only exact 51/52/53/54 states and preserves scenario identities.

Success requires zero exit/no signal **and** the exact final commit marker;
then `REALTIME54_INSTALLED` and the separate read-only verification. No automatic
retry, reverse DDL, reset, receipt rewriting or cleanup is provided.

On timeout/disconnection/missing acknowledgment, installation is **unconfirmed**,
even if the Docker client exited. Preserve terminal evidence; stop mutations and
obtain read-only reconciliation. `--verify-read-only` can prove exact committed
54; `--inspect-read-only` can prove exact pre-install 53 with no 54 helpers/policies
and no surviving installer session. Either failure/unknown state requires review;
do not rerun installation solely because it returned nonzero. Session visibility
or identity uncertainty must not be treated as rollback proof.

Existing reviewed-code acceptance approvals can be invalidated by these source
changes; none were refreshed. These explicit migration commands use current
runtime receipts, not `run:auth` acceptance capabilities. Do not re-enroll unrelated
Auth/browser suites for this installation or claim old digests approve new code.

## Offline results and changed files

Executed offline: 227 focused chat/security/schema/disposable/upgrade tests passed,
plus 24 Dev Mode fake tests; zero failures/skips. TypeScript/Vite build passed.
Lint passed with the pre-existing `privateClient` unused-variable warning;
Vite retained its existing large-chunk advisory. Syntax and diff checks passed.
These are not PostgreSQL or WebSocket execution results.

Changed by this preparation:

- `supabase/pending-migrations/20261022030000_chat_realtime_notifications.sql`
- `scripts/linux-dev/schema.mjs`
- `scripts/validate-privacy-disposable.mjs`
- `scripts/chat-realtime/upgrade.mjs` (new)
- `scripts/chat-realtime/install.mjs` (new)
- `scripts/chat-realtime/runtime.mjs` (new)
- `scripts/chat-realtime/disposable.mjs` (new)
- `scripts/chat-realtime/disposable.sql` (new)
- `tests/chat-realtime-upgrade.test.mjs` (new)
- `tests/chat-realtime.test.mjs`
- `tests/privacy-disposable.test.mjs`
- `docs/beyuno-realtime-migration-review.md` (new)
- `docs/chat-ui-foundations.md`

All other uncommitted work is preserved. No private evidence, approval or runtime
record was rewritten. No production matching/publication setting was changed.

## Firefox after separately approved installation

1. Use two existing independently authenticated Firefox profiles with an already
   authorized conversation. Open that same conversation in both.
2. Send each way without Refresh/focus switching; confirm one ordered copy, then
   reload and load older history to verify persistence/pagination.
3. Briefly disconnect one browser, send from the other, then restore networking;
   verify catch-up once. Test a hidden tab/foreground return and a second tab.
4. To simulate a lost hint without disconnecting, suppress incoming Broadcast in
   browser debugging only; the next successful authorized sync should retrieve
   persisted messages after about 30 idle visible/online seconds. Network failures
   back off 30/60/120 seconds; browser throttling/latency can add delay.
5. Logout/login/session changes must clear prior state and replace the topic.
   Test Block/End only with separate authorization for those real state changes;
   a revoked page must stop showing content on the next authorized denial and
   receive no subsequently admitted hints. No unauthorized conversation should
   yield messages. Do not create a new match or mutate the clock for this check.

No gesture, timestamp, typing, read-receipt or design changes are included.
