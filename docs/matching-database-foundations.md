# Phase 2.1 — Local matching database foundations

Implemented and verified locally on 2026-10-12. This is a foundation, not a live
matching service. No existing account is enrolled or given safety clearance.
No rounds, jobs, matches, conversations, snapshots or history are generated.

> **Phase 2.2 update:** [Versioned eligibility and shadow snapshots](matching-eligibility-snapshots.md)
> now documents immutable input history, baseline-only reconstruction, own round
> consent and privileged shadow preparation. The original phase reports below are
> historical. No real publication or operational fairness ledger is implemented.

## Phase 2.1.1 — Atomic safety provisioning (2026-10-12)

**Current behavior:** new registrations receive authoritative unrestricted safety
state atomically. Missing state still fails closed. Legacy account clearance is
not inferred and no existing account was backfilled. The original Phase 2.1
verification below remains historical evidence; this section records the update.

Added and applied locally `20261012200000_matching_safety_provisioning.sql`, in
one transaction with its migration-ledger entry. No previous migration is edited.
The existing `private.handle_new_user()`, Auth hook, Start/Resume implementation,
table constraints, RLS and existing grants are unchanged.

### New registration path

New owner-owned function `private.matching_initialize_new_user()` is called only
by `on_auth_user_created_matching_safety`, an AFTER INSERT trigger on `auth.users`.
It validates its trigger context and uses `NEW.id`, explicit NULL suspension and
deletion timestamps, `safety_excluded=false`, and initial revision **1**. No
metadata field influences clearance, revision or identity. The table's defensive
default remains `safety_excluded=true`; the trusted path explicitly supplies false.
It uses `ON CONFLICT (user_id) DO NOTHING`, preserving any existing record exactly.

This separate trigger avoids replacing or duplicating secure signup's profile and
legal-acceptance implementation. Its name places it after `on_auth_user_created`;
transactional rollback does not depend on ordering. Both execute as part of the
same auth INSERT: invalid signup or failure to provision safety aborts all account,
profile, legal-acceptance and safety writes. There is no eventual-consistency gap,
retry worker, frontend repair hook or automatic repair on login/profile edit.

The new function uses SECURITY DEFINER with empty search_path, schema-qualified
relations and no dynamic SQL. PUBLIC, anon, authenticated, service_role and
supabase_auth_admin have no direct EXECUTE grant. PostgreSQL invokes the installed
trigger during Auth's INSERT; callers receive no general safety-management power.
Existing Auth grants and hooks remain intact.

Initialization is the approved baseline for **newly created** accounts, not an age
verification substitute or moderation exemption. Email confirmation, nonanonymous
available Auth identity, adult completed profile, valid preferences and explicit
Start remain required. No participation row is created, no match is assigned,
second chances stay separate, and the 19:55 Bucharest cutoff is unchanged.

### Legacy reconciliation: explicit clearance required

The five pre-existing local development accounts all had missing safety rows.
There is no recorded owner-approved list or moderation evidence authorizing initial
clearance for those identities. **Backfill is therefore stopped pending owner
approval of specific local test accounts.** Being adult, confirmed, onboarded or
having preferences is not itself an administrative clearance decision. No UUIDs
are automatically selected by the migration.

New private helper `private.matching_provision_approved_account(p_user uuid)` is
the controlled reconciliation primitive. Execution is granted only to service_role
(and its database owner); it checks the existing trusted backend guard, acquires
the matching transaction gate and locks/checks the Auth identity. Missing/deleted,
anonymous or currently Auth-banned identities are rejected. The caller must
independently review and explicitly approve the particular account; passing its
UUID is that trusted decision, not a browser assertion. The helper does not decide
who is safe and is not an HTTP endpoint in the exposed public schema.

For an approved local development UUID, a trusted operator can transactionally call
`private.matching_provision_approved_account(uuid)` and review before commit. It
returns true only when it inserts the absent baseline row, otherwise false. It
never updates an existing row, revision or timestamp, including suspended,
deletion-pending or safety-excluded rows. Repeated calls are idempotent. Once an
explicit list is approved, invoke once per UUID; never replace that list with a
blanket `SELECT` over all missing accounts. No such persistent call was made here.
The older `matching_set_account_state` remains the separately authorized moderation
setter; reconciliation deliberately does not use its overwrite behavior.

### Tests, preservation and limits

`tests/matching-safety-db.sql` and its opt-in Node runner use random transaction-
scoped fixtures. Coverage includes server-defined initialization despite misleading
metadata; original profile/legal creation; no enrollment; onboarding/preferences
prerequisites; authenticated Start/Pause/Resume without admin provisioning;
missing-state denial; all three restrictions blocking both Start and Resume;
direct insert/update/delete and helper denial; unchanged restrictions under repeat
provisioning; approved missing-fixture reconciliation; invalid adult/terms/version
signup rollback; and injected provisioning failure rolling back the entire signup.
The forced failure trigger exists only inside the test transaction and rolls back.
The Phase 2.1 fixture now removes only its own two newly created safety rows to
preserve its original missing-state tests. No existing account is used as a fixture.

Verification: **205 tests passed, 0 failed, 0 skipped**, with both local DB test
flags enabled. `npx tsc -b`, lint and production build passed. Lint retains the
existing unused `privateClient` warning in `tests/rpc-security-test.mjs:43`; Vite
retains its 591.16 kB JS chunk warning. `git diff --check` passed. No solver changes.
Counts and sorted full-row fingerprints match the immediately pre-migration
baseline: 5 users, 5 profiles, 1 preferences row, 2 legal documents, 5 acceptances,
0 safety rows and 0 participation rows. Receipts, blocks and rounds remain empty;
the injected test trigger is absent. Existing signup hook, user-creation,
onboarding and matching-mutation function definitions/grants are unchanged.
No raw user rows or credentials were printed.

New users no longer need admin intervention to acquire their initial row. Existing
missing accounts still require the explicit clearance decision above. Start UI is
still deferred. Accidental privileged row deletion still fails closed and needs
reviewed recovery; metadata edits cannot restore it or clear restrictions. Trigger
failure will prevent signup, so future operations must monitor Auth errors without
logging private metadata. Direct trusted SQL/disabled triggers remain privileged
operations, never a supported browser workaround. This phase adds no moderation
dashboard or clearance audit store; operators must record future approval decisions
through an authorized administrative process. Release, snapshots, capacity and
retention work remain deferred. No Phase 2.2 work is included.

## Scope and deployment evidence

Added `supabase/migrations/20261012180000_matching_foundations.sql`. Applied its
DDL and migration-ledger entry in one PostgreSQL transaction to Docker container
`supabase_db_dating-app`, the local PostgreSQL 17 instance exposed on port 55322.
The three previous ledger versions were checked first:
`20261008182248`, `20261008202715`, `20261011160000`.
Both migration-only and migration-plus-tests rollback rehearsals passed before
the final apply. No reset, Cloud access, db push, environment changes or deployment.

The existing public profile columns, gender values (including
`prefer_not_to_say`), preference constraints, legal tables, Auth hook, AuthProvider,
onboarding and local-only signup remain authoritative. No frontend change or
dependency was needed. The existing private schema is absent from the configured
Data API exposed schemas (`public`, `graphql_public`). Its existing authenticated
USAGE grant is preserved because onboarding already depends on it.

## Exact table inventory

All seven tables are in `private`, have RLS enabled, no client policies, and no
direct grants to PUBLIC, anon, authenticated or service_role. The owner retains
maintenance access. UUIDs reference the existing `auth.users(id)` identity.

| Table | Key, important fields and invariants | Indexes and lifecycle |
| --- | --- | --- |
| `matching_participation` | PK `user_id`; disabled default; nullable `eligible_from_round_date`, `first_started_at`; separate default-ON `allow_second_chances`; disclosure version; nonnegative revision; creation/update timestamps. Enabled requires start/date/disclosure. | Partial enabled `(eligible_from_round_date,user_id)` index. Missing row means disabled. Auth user deletion cascades only this operational setting. No automatic enrollment/backfill. |
| `matching_account_state` | PK `user_id`; `suspended_at`, `deleting_at`, `safety_excluded` default true; positive revision; update timestamp. | Partial restricted-account index. Missing row denies Start/Resume. Explicit privileged initialization required; auth deletion cascades. |
| `user_blocks` | Composite PK `(blocker_id,blocked_id)`; both auth FKs; no self-pair; `active`, positive revision and timestamps. | Reverse `(blocked_id,blocker_id)` index; unblock leaves inactive tombstone. Either auth deletion cascades the directed setting. No incoming-block lookup API. |
| `matching_rounds` | UUID PK; unique finite local `round_date`; generated cutoff/planned/stale instants; state; positive input generation; bounded technical version labels; SHA-256-format digests; validation enum; nonnegative eligible/edge/pair counts, pairs at most half eligible; publication/completion timestamps with order checks. | `(state,planned_publish_at)` due index. No account FK or per-person snapshot. Empty until a later phase explicitly creates rounds. |
| `matching_operations` | UUID PK; round FK RESTRICT; unique `(round_id,stage,generation)`; positive generation, nonnegative fence/attempts; paired lease owner/deadline; leased state requires positive fence/attempts; retry/heartbeat fields and bounded failure category. | `(state,next_retry_at)` index; unique `(id,round_id)` for event FK. No runner; lease acquisition, monotonic fencing and generation comparison are **not implemented**. |
| `matching_events` | UUID PK; round FK RESTRICT; optional operation with composite `(operation_id,round_id)` FK RESTRICT; bounded stage/state/failure/validation codes, timestamp, aggregate counts, duration. | `(round_id,occurred_at)` index. No free-form text, JSON payload, user IDs, pairs, votes or content. Solver/policy version available through round join. Append RPC only; no browser reads. |
| `operation_receipts` | Composite PK `(actor_id,operation_name,idempotency_key)`; auth FK CASCADE; canonical request SHA-256; allowlisted own-status JSON outcome; timestamp. | PK serves retry lookup. Only six self-service operations supported; no worker receipt scope yet. Not client-readable/writable. |

FK choices avoid retaining operational user identifiers after an already
authorized physical auth deletion; they do not authorize or implement account
erasure. Safety restriction is immediate and independent of physical deletion.
No message/moderation evidence tables exist in this phase. Aggregate round,
operation and event deletion is restricted to prevent accidental loss of linked
diagnostics. There is no retention duration, automatic purge, or deletion API.
D10 requires future approved retention and erasure workflows, including treatment
of block tombstones/receipts and any required evidence preservation before deletion.

## Public RPC contract

Every call requires a verified, confirmed non-anonymous authenticated account,
not deleted or currently banned in Auth. Actor identity comes from `auth.uid()`;
there is no caller-supplied owner. Supabase verifies the JWT before setting claims.
Direct SQL sessions capable of setting role/claims are trusted backend access,
not an authorization capability given to browsers.

| RPC | Inputs and behavior |
| --- | --- |
| `get_matching_participation()` | Own status only: enabled, earliest round date, second-chance flag/disclosure, revision, required disclosure version and notice. `matching_execution_available=false` explicitly reports the unfinished backend. Missing row: disabled, second chances ON, revision zero. |
| `start_matching(expected_revision bigint, request_id uuid, disclosure_version text)` | Exact `second-chances-v1` disclosure required; authoritative adult completed profile, existing constrained preferences and explicit unrestricted safety row required. Starts at the server-derived earliest round date. |
| `pause_matching(expected_revision bigint, request_id uuid)` | Disables own eligibility and advances revision even if already disabled, fencing older in-flight Start requests. Preserves preferences and settings. |
| `resume_matching(expected_revision bigint, request_id uuid)` | Requires a previous explicit Start, rechecks all Start eligibility, applies current cutoff. No match generation. |
| `set_matching_second_chances(allowed boolean, expected_revision bigint, request_id uuid, disclosure_version text)` | Requires disclosure; records independent choice without enrollment. Actual rematches remain deferred. |
| `block_matching_user(target_user_id uuid, expected_revision bigint, request_id uuid)` | Creates/reactivates own directed block against an existing nondeleted account; rejects self/unknown target. Does not return target profile data. |
| `unblock_matching_user(target_user_id uuid, expected_revision bigint, request_id uuid)` | Deactivates only caller's directed block; no-op when absent. |
| `get_matching_blocks()` | Only caller's active blocked target UUIDs; no incoming blocks or profile joins. |

Mutation RPCs return the same five-field own-status object stored in receipts.
Read second-chance state through `get_matching_participation`; there is no second
auth or preferences store. Disclosure is server-defined, versioned and returned
to callers; the future Start UI must actually display it before acknowledgement.
Passing the version records acknowledgement, not proof a person read the text.

Known UUID block validation distinguishes nonexistent accounts; this is not a
directory/search API. Restrict future target discovery to authorized contexts and
add request-rate/abuse controls before public launch. No new profile access exists.

## State, serialization and retries

Missing/disabled -> explicit Start -> enabled -> Pause -> disabled -> Resume ->
enabled. Start while enabled is a validated no-op. A repeated Pause with a new
request ID advances revision; replaying the same ID never writes twice. A safety
restriction also disables participation; clearing it does not resume automatically.

All self-service mutations and privileged safety changes take transaction advisory
lock `(2101,1)`, then lock own participation/safety rows as needed. This deliberately
coarse, short foundation gate serializes operations across users. It is not a
publication coordinator and no solver may run while holding it. Existing profile
UPDATE and preferences INSERT/UPDATE acquire the gate in BEFORE STATEMENT triggers;
AFTER ROW triggers increment an existing participation revision for actual
compatibility changes. They never create a participation row.

Profile compatibility fields: `birth_date`, `gender`, `onboarding_completed_at`.
Preferences: `preferred_genders`, `min_age`, `max_age`, `relationship_intention`.
Name, city, bio and gender free text do not change compatibility. Effective date
advances to at least the next eligible round when a compatibility edit occurs at
or after cutoff. These are invalidation markers only: reconstructing exact cutoff
snapshots and withdrawing calculated assignments is Phase 2.2 work. Blocks advance
the blocker's participation revision and the target's existing safety revision;
they never create safety clearance. Future snapshots must check both revisions
and live bidirectional blocks. Safety and block writes use the same gate.

Caller sends the revision it observed. Under the lock, a mismatch fails with
`40001`; client reloads and asks for a fresh user decision rather than silently
replaying stale intent against a new revision. For two requests using the same
revision, the first state-changing operation wins; the second cannot overwrite it.
Pause of an already disabled account also fences pending Start. Server clock is
read after serialization, so waiting across 19:55 cannot gain the earlier round.

Receipts scope keys by verified actor AND action. SHA-256 covers action, expected
revision, disclosure, value and target in a deterministic JSON array. Receipt and
mutation commit atomically. Exact retry returns the original outcome even after a
later Pause; it does not replay the write. Same scoped key with different content
fails `22023`. Reload current status after a retry because its receipt is historical.
A crash/rollback persists neither state nor receipt. No dispatcher or retention
window is invented. `42501` is a safe identity/safety/privilege failure; `22023` is
invalid input or unmet prerequisites. Never expose raw database diagnostics in UI.

The foundation gate is intentionally conservative and can increase contention in
existing profile/preferences writes. Phase 2.2 inspection corrected the earlier
prelock warning: `finish_onboarding()` performs an UPDATE with no prior row lock,
so its statement gate runs first. Future multirow workers must audit lock order,
handle `40P01` retries and establish bounded timeouts. Current deterministic stale-
revision tests exercise both serialized outcomes; they are not a load/concurrency
benchmark or proof of the deferred publisher's lock protocol.

## Time semantics

`private.matching_round_times(date)` computes 19:55, 20:00 and 22:00 using
`Europe/Bucharest`; `private.matching_next_round(timestamptz)` uses the local date
and adds one day at **19:55:00 or later**. Only privileged code can call helpers
with simulated times. Browser mutation RPCs accept neither time nor eligibility
date. `timestamptz` stores instants; local date identifies the round. Display
timezone does not alter those instants.

Generated round timestamps use the same conversions. Publication timestamps must
be between planned time and stale time inclusive: exactly 22:00 is the final
permitted instant, later is rejected. This is only a constraint, not a scheduler.
Timezone rules use PostgreSQL's IANA data; future tzdata changes require review of
already generated future rows. Winter, summer and both 2026 DST transitions are
tested. No UTC+2/UTC+3 offset is hardcoded.

Approved future duration is exactly 24 elapsed hours from actual publication,
including DST and late rounds. No duration timer or release confirmation exists.

## Authorization matrix and trusted boundary

| Surface | anon | authenticated | service_role | database owner |
| --- | --- | --- | --- | --- |
| Seven private base tables | None | None | None (BYPASSRLS does not supply missing grants) | Maintenance |
| Eight public RPCs | Denied | Own identity only | Not granted | Maintenance; user RPC still verifies authenticated claims |
| `private.matching_change` | Denied | Internal entry needed by invoker wrappers; independently verifies actor and action | Not granted | Maintenance |
| `private.matching_set_account_state(uuid,bigint,timestamptz,timestamptz,boolean)` | Denied | Denied | Narrow privileged call, revision checked | Local maintenance |
| `private.matching_append_event(uuid,uuid,text,text,bigint,text)` | Denied | Denied | Bounded event writer | Local maintenance |
| Other new helpers | Denied | Denied | Denied | Internal/maintenance |

SECURITY DEFINER entry points use empty search paths and schema-qualified private,
public and auth relations. Internal status/identity helpers are not independently
granted; trigger functions operate only on fixed trigger rows. Privileged entry
points verify effective role `service_role` (or unassumed local postgres session),
not a caller-provided JSON role. No arbitrary SQL execution RPC, view, Realtime
publication or schema-exposure change is added. Fixed catalog-driven DDL loops
only revoke grants/enable RLS during migration. New events accept bounded codes
and aggregate values, never arbitrary content. Browser callers cannot write
safety, eligibility timestamps, outcome records or other people's settings.

The safety setter is private: no HTTP browser endpoint. Phase 2.1.1 initializes
new accounts atomically; legacy missing rows require explicit trusted clearance.
Never ship service credentials to a browser to work around this. Full account
suspension across the existing app remains future moderation
work; the new restriction controls matching participation only.

## Verification and preservation

`tests/matching-foundations-db.sql` creates three random synthetic accounts in one
transaction, uses existing signup/profile/legal triggers, switches client roles,
asserts failure SQLSTATEs, and rolls back everything. It tests defaults, explicit
Start, missing/incomplete/underage/unconfirmed/restricted eligibility, Pause,
Resume, no-op Pause fencing, second-chance separation, retries/conflicting keys,
blocks/ownership, direct access denial, peer profile/preferences privacy, source
revisions, DST/cutoff equality, round/operation constraints, event sanitization,
and existing signup hook/onboarding behavior. Hook execution grants are checked;
the hook's behavior is exercised as owner because local postgres cannot SET ROLE
to `supabase_auth_admin`. No hook grant is changed to make tests pass.

The Node runner is opt-in with `RUN_LOCAL_MATCHING_DB_TESTS=1`, like the existing
preferences DB test. It targets the fixed local Docker container, not env/Cloud.
Run with Docker available:

```powershell
$env:RUN_LOCAL_MATCHING_DB_TESTS='1'
$env:RUN_LOCAL_PREFERENCES_DB_TESTS='1'
node --test --test-concurrency=1 tests/*.test.mjs
```

Full suite with both DB groups enabled: **204 passed, 0 failed, 0 skipped**.
Existing synthetic matching demo, scenario and scalable runners exit successfully;
the solver and 128-user guard are unchanged. This does not verify production
capacity. `npx tsc -b` and `npm run build` pass. `npm run lint` exits successfully
with the existing unused `privateClient` warning in `tests/rpc-security-test.mjs:43`.
Vite reports the existing 591.16 kB JS chunk above its 500 kB warning threshold,
plus plugin-timing information. No new lint error or build failure. `git diff
--check` passes (Git emits its Windows LF/CRLF normalization notice).

Before/after sorted full-row aggregate fingerprints match for all five protected
sets: auth users **5**, profiles **5**, dating preferences **1**, legal documents
**2**, legal acceptances **5**. These checks output counts/hashes, not user records.
Full function-definition fingerprints and grants match for `handle_new_user`,
`check_signup_age`, `finish_onboarding`, `complete_onboarding`,
`validate_profile_update`, `touch_dating_preferences`. All seven new tables contain
**zero rows** after integration tests; no fixtures, safety grants or enrollment remain.

Confirmed issue caught before apply: a no-op Pause initially failed to advance
revision, allowing an older Start to remain valid. Fixed and regression-tested.
No confirmed pre-existing application bug was changed.

## Deferred dependencies and next-phase prerequisites

Start UI and administrative UX are deferred. No one can start through the existing
UI; Phase 2.1.1 removes the provisioning blocker for new accounts. Missing legacy
state still safely rejects Start. Approve legacy clearance and render the
disclosure before enabling that UX.

Phase 2.2 needs versioned cutoff inputs/history, authoritative snapshot eligibility,
live safety invalidation consumption, temporary consent and approved fairness
persistence. Current revision/date markers do not reconstruct past data. Later
workers need transactional lifecycle transitions, lease/fence claims, bounded
retries and the technically approved release coordinator; schema fields alone do
not provide whole-round atomic publication or reject stale worker results.

D10 exact retention/erasure, D2 release-confirmation proof, verified beta capacity,
email provider and remaining reveal-content/abuse details remain unresolved.
Cloud schema/legal hook reconciliation and production legal readiness require a
separate approval. This task stops at local Phase 2.1.

## One manual acceptance test: new signup through authenticated activation

Register a new disposable account through the existing **local** signup page,
confirm its email in local Mailpit, complete onboarding and save Dating Preferences.
This intentionally creates a new development account; only the participation
exercise below rolls back. Do not call either privileged safety helper. The test
must succeed because signup already provisioned its safety row.

Open **local** Studio at `http://127.0.0.1:55323`, copy that account's UUID from
Authentication → Users, and use SQL Editor as postgres. Replace the single UUID
placeholder below and run the entire script including ROLLBACK. Identity claims
simulate the database context of a verified JWT; SET LOCAL ROLE ensures lifecycle
calls exercise authenticated permissions rather than administrator privileges.

```sql
begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub','YOUR_TEST_USER_UUID','role','authenticated')::text,true);
select set_config('request.jwt.claim.sub',current_setting('request.jwt.claims')::jsonb->>'sub',true);
select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;
select current_user, auth.uid();
select public.get_matching_participation();
select public.start_matching((public.get_matching_participation()->>'revision')::bigint,
  gen_random_uuid(),'second-chances-v1');
select public.pause_matching((public.get_matching_participation()->>'revision')::bigint,
  gen_random_uuid());
select public.resume_matching((public.get_matching_participation()->>'revision')::bigint,
  gen_random_uuid());
rollback;
```

Expect initial enabled false/revision 0, then enabled **true → false → true** and
revisions **1 → 2 → 3**. Eligibility is today before 19:55 Bucharest or tomorrow
at/after 19:55. No match is created. Rollback removes the participation changes and
receipts, preserving the new signup's safety/profile/legal records. If an error
stops execution before the rollback, run
`rollback;` in that session before continuing; investigate prerequisites rather
than weakening safety checks.
