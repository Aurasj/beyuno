# Phase 2.2 — Versioned eligibility and shadow snapshots

Local implementation, 2026-10-12. **No publication permission is produced.** No
assignments, chats, Connections, published-match ledger, Second Chance, scheduled
worker, alerts or Cloud integration are implemented. The solver and 128-user guard
are unchanged. Existing participation and safety restrictions remain unchanged.

## Migration and baseline

`supabase/migrations/20261012210000_matching_eligibility_snapshots.sql` is additive.
It follows the five existing migrations through `20261012200000`. It adds five
private tables, two nullable round metadata columns, private history/snapshot
functions, two own-consent RPCs and capture/admission triggers. It replaces only
the existing `private.matching_write_gate()` body to require READ COMMITTED;
existing signup, Auth hook, onboarding, preferences and participation RPC bodies
are preserved. Existing statement gate triggers remain installed.

The migration acquires the same exclusive advisory transaction gate `(2101,1)`
used by Phase 2.1. It captures one baseline version for each existing auth identity
without changing source data. The history epoch is set after all baseline captures;
only cutoffs strictly later than this epoch can be reconstructed. Baselines prove
current values at activation, never values on previous dates. New identities get
heads/history from signup's source triggers in the same transaction. Intermediate
signup versions are private and all roll back if signup fails.

The local target was verified as `supabase_db_dating-app`, exposed PostgreSQL port
54322. DDL and migration-ledger entry were applied in one transaction after
rollback rehearsals with the Phase 2.1, 2.1.1 and new snapshot SQL tests. No reset,
db push, Cloud access, environment change, deployment or account recreation.

## Private table inventory

| Table / additions | Fields, keys and indexes | Lifecycle and access |
| --- | --- | --- |
| `matching_history_epoch` | Singleton boolean PK; finite `enabled_at` | Owner-maintained activation boundary; no client/worker table grants. No configurable production test clock. |
| `matching_input_heads` | `user_id` PK/Auth FK CASCADE; `first_admitted_at`, positive latest `version` | Transactional integrity projection, not historical source of truth. Snapshot validates it against the complete version chain and current source facts. |
| `matching_input_versions` | Composite PK `(user_id,version)`; finite `admitted_at`; private JSON `facts`; index `(user_id,admitted_at DESC,version DESC)` | Append-only source evidence, guarded against UPDATE/DELETE. Auth FK CASCADE. JSON is constructed from a fixed server allowlist; not caller-supplied. |
| `matching_round_consents` | PK `(round_id,user_id,revision)`; timestamp, explicit approval/revocation, optional min/max ages, intent flexibility; reverse user/round/revision index | Append-only consent event history. Round FK RESTRICT; Auth FK CASCADE. No implicit renewal. Browser sees only own latest state through RPC. |
| `matching_round_participants` | PK `(round_id,user_id)`; generation, cutoff input version FK, consent revision, age/category/preferences/blocks, cutoff eligibility/reason, withdrawal timestamp/reason, nullable fairness inputs, integrity and pending outcome markers; user/round index | Frozen inputs; only first withdrawal can update a row. Round FK RESTRICT; Auth FK CASCADE. Composite version FK is deferred for coordinated Auth cascade. No actual assignment FK. |
| Existing `matching_rounds` additions | Nullable `shadow_snapshot_at`, nonnegative `shadow_participant_count`; uses existing generation, digest, cutoff, stale timestamp and counts | Explicit `phase-2.2-shadow` policy. Only `scheduled` and `snapshot_ready` accepted. Other lifecycle states cannot enter/reenter shadow preparation. |

History contains birthday only in private `facts`, plus gender, a boolean profile
completion predicate, permanent categorical preferences, participation/revision/
effective date/disclosure/second-chance state, safety presence/restriction/revision,
Auth confirmation/anonymous/deletion/ban facts and bidirectional blocked UUIDs.
It contains no name, city, bio, email, password, token, legal document content or
free-text gender description. The boolean completion predicate records whether
the required name/city fields exist, never their contents.

The participant projection contains derived integer age at the local round date,
not birthday or identity content. It is not a browser read model. No privileged
export endpoint is supplied to the frontend, and no new Realtime publication or
public view is created. Workers are not yet integrated; an eventual export must
provide complete pagination/count/digest checks and only the necessary projection.

## Admission, transaction visibility and lock order

All covered writers use **gate → source rows → version/head and affected snapshot
rows**, holding the exclusive transaction gate to commit/rollback. Existing RPCs
already acquire it before their row locks. New BEFORE STATEMENT triggers cover
Auth INSERT/UPDATE/DELETE, profile INSERT/DELETE (UPDATE already covered), preference
DELETE (INSERT/UPDATE already covered), participation, safety, blocks and consent
INSERT. Row capture occurs only after that gate. Direct frontend profile/preference
writes keep their existing API and grants; no frontend migration is necessary.

Inspection corrected an earlier foundation-document warning: the actual
`finish_onboarding()` performs an UPDATE, not a prior SELECT FOR UPDATE, so the
existing statement gate runs before its source row mutation. Trusted provisioning
already takes the gate before locking Auth. No existing RPC is moved to a broken
write path. An operator must not lock a source row manually and then call these
paths: arbitrary out-of-contract SQL or future services that prelock rows require
their own lock-order review. Auth integration and future erasure/publication code
must preserve this order; tests do not prove all future external lock behavior.

READ COMMITTED is enforced for source writes, consent and snapshot preparation.
A transaction that waits at the gate must read committed changes after acquiring
it; an older REPEATABLE READ snapshot is not accepted. Production admission time
comes from `private.matching_history_now()` = `clock_timestamp()`, never browser
parameters, JWT metadata or a configurable GUC. Versions are monotonic per user;
a backward clock relative to the latest version aborts the write.

The cutoff rule uses **admission time**, not transaction start or commit time:
versions strictly before 19:55 qualify. At 19:55:00 a change is outside that round.
A writer admitted before cutoff may commit afterward; a snapshot waits at the
same gate and sees that committed version. If the writer rolls back, both source
and version disappear. Later edits within a transaction get their own admission
times, so crossing the boundary is deterministic. Multiple versions with equal
timestamps are ordered by version. The gate is coarse, and long transactions can
delay signup/profile work; keep transactions short and use bounded operational
timeouts/retries. This is not a scalable publication coordinator.

Changes to matching source facts append versions. Name, bio and ordinary city
edits compare equal and create neither a version nor withdrawal. Gender, birthday,
completion, preferences, participation, disclosure/second-chance state, safety,
Auth eligibility and block changes are versioned. Blocks capture both affected
identities; inactive tombstones remain Phase 2.1's source. First enrollment and
Resume still use the unchanged server-side cutoff RPCs.

## Consent contract

`public.set_matching_round_consent(p_date date, p_expected_revision bigint,
p_approved boolean, p_min_age integer, p_max_age integer,
p_intent_flexibility boolean)` verifies the real authenticated account and takes
the gate. There is no owner or timestamp parameter. Approval can target only
`matching_next_round(server_now)`, must occur strictly before that round's cutoff,
and requires permanent preferences. The canonical scheduled round is created
idempotently as shadow-only metadata if necessary.

Min/max are either both absent or both present; bounds must be 18–120 and encompass
the permanent range, with no hidden clamping. The future UI can translate ±2/±5
shortcuts into explicit bounds; out-of-bounds expansion must be corrected/approved
by the user, not silently clamped. Null ages mean no age override; the separate
explicit intent flag means flexibility for this round only. Opposite long-term/
casual intentions still need **both** participants' consent in the unchanged engine.

`p_approved=false` records withdrawal with null ages and false intent flexibility.
Withdrawal can target an existing unpublished supported round after cutoff and
immediately marks any existing participant withdrawn. A delayed snapshot observes
that later revocation too. Approval after cutoff cannot rewrite the old round;
it must target the next eligible date. Updating permanent preferences can make a
previously approved range no longer encompassing; the snapshot records
`consent_stale` exclusion rather than inventing a broader override.

`public.get_matching_round_consent(p_date date)` returns only the caller's latest
revision and options; missing means revision 0/unapproved. Mutations use optimistic
revision checks (`40001` on conflict). A response-loss retry with the old revision
must read this state before a new action; it does not silently create another
consent revision. There is no general consent-idempotency dispatcher in this phase.

## Shadow preparation and invalidation

Trusted backend/owner entry: `private.matching_prepare_shadow(date,bigint)`.
Service role receives EXECUTE on this function, not table SELECT/UPDATE. It checks
the backend guard, isolation level, gate, canonical date, requested generation and
round lifecycle. Preparation is only between cutoff and 22:00 inclusive, after
the known baseline epoch. It rejects earlier/future/stale/unsupported cutoffs.

Before insertion it checks every tracked Auth identity has a head, complete
contiguous version chain, matching first-admission marker and latest facts equal
to current authoritative sources. Missing/corrupt history is an error; no eligible
subset or current-preference fallback is substituted. For each identity that
existed in captured history before cutoff, it chooses the last strict-pre-cutoff
version, computes age, applies explicit participation/effective-date, Auth, safety,
profile and preference prerequisites, and freezes applicable round consent.

Available block lists are frozen bidirectionally for graph exclusion. Blocks are
pair exclusions, not proof a user has no other candidate. Changes after cutoff
withdraw the affected participants conservatively. Real Connection, previous-pair
and active-temporary-overlap sources do **not exist**; shadow eligibility does not
claim those checks have passed. They remain mandatory before any real matching.

For delayed preparation, a newer input version or post-cutoff consent withdrawal
marks the frozen candidate withdrawn rather than admitting new preferences or a
late Resume. For prepared rows, source capture or consent withdrawal applies the
same monotonic veto immediately. Retrying cannot clear a veto. Frozen fields are
guarded against update; no baseline/profile data is overwritten. Changes do not
modify rows of a published round; real final publication-time revalidation is
unimplemented and must not infer authority from a shadow snapshot.

Preparation creates all rows and the round's count/digest/marker in one transaction.
Failure rolls back the entire attempt. Same generation within the supported window
returns the stored manifest after integrity checks; mismatched/obsolete generation
or incomplete rows fail. This phase deliberately does not recycle a prepared round
into a new generation; a future coordinator must implement that transition safely.

The SHA-256 digest identifies the original materialization, including initial
withdrawal status. Later vetoes do not rewrite its frozen inputs or original
digest/counts: consumers must read live withdrawal state and eventually revalidate
all mandatory rules. Return values explicitly say `shadow_only=true` and
`fairness_ready=false`. No solve/publish transition or production export exists.
The >128 surviving-candidate guard fails the whole snapshot without truncation.
128 is an existing hard safety bound, not verified production capacity. The existing
engine independently rejects oversized synthetic pools before solving.

## Fairness: implemented contracts versus deferred authority

Participant `waiting_days` and `recent_assignments` are **NULL**, constrained to
remain so, with `fairness_integrity='publication_ledger_unavailable'` and
`outcome='pending'`. A snapshot cannot increment/reset waiting or be finalized as
a productive round. No zero fallback is used. The future lifecycle migration must
replace these guards only alongside verified publication/outcome authority.

`scripts/matching-fairness-projection.mjs` is a pure **synthetic-only** reference
contract. It requires an explicit known baseline waiting value, an explicit complete
list of pre-baseline publication dates (including an explicitly verified empty
list), complete finalized calendar-round history and release markers for delivered assignments. It rejects
gaps, duplicates, unfinalized proposals and unconfirmed publication. In fixtures:

- Successful eligible-unmatched outcomes increment waiting, including no candidates.
- Confirmed delivered assignments reset waiting.
- Pause, non-enrollment, ineligibility, D5 withdrawal, overlap, failure/cancellation
  freeze it; a retry is pure recomputation, not another increment.
- Assignment counts use originating dates in `[D-7,D)`, even for late delivery/DST.
- Two eligible unmatched rounds since the last delivery suggest flexibility;
  skipped days do not create waiting credit.

The synthetic `verifiedComplete` flag and release strings are fixture assertions,
not security credentials or real publication proof. No runtime/API trusts them.
The future DB adapter must prove baseline and ledger completeness, finalized
per-user outcomes, unique deliveries and confirmed release, with reconciliation
before later-round consumption. This phase stores no fake published assignments
and cannot produce trustworthy operational fairness values for existing users.

Synthetic compatibility fixtures reuse `buildCompatibilityGraph` unchanged for
reciprocal gender (including undisclosed categories), inclusive age, bilateral
intent consent, temporary age ranges, blocks, Connections/pair-history exclusions,
no-candidate cases and projected waiting/recent inputs. Connection/history/overlap
validation remains synthetic only until authoritative lifecycle tables exist.
No lexicographic objective or Blossom implementation changed.

## Authorization and data lifecycle

| Surface | anon | authenticated | service_role | owner |
| --- | --- | --- | --- | --- |
| Five new private base tables | None | None | None | Maintenance |
| Own-consent public RPCs | Denied | Verified own identity only | Not granted | Still verify authenticated claims |
| Shadow preparation | Denied | Denied | Guarded EXECUTE | Guarded maintenance |
| Capture, clock, immutable/frozen helpers | Denied | Denied | Denied | Internal/maintenance |

RLS is enabled without broad policies; private schema remains unexposed. All new
SECURITY DEFINER functions have empty search paths, qualified relations and either
verified-account/backend entry checks or ungranted fixed internal/trigger use.
The public RPCs return no peer data, block lists, fairness or candidate diagnostics.
Operational round metadata contains digests/counts only, never raw birthdays,
preferences or identities. Existing owner-only profile/preferences RLS and legal
grants remain intact.

No retention period or new erasure endpoint is invented. User-linked rows honor
existing Auth cascades. Immutable guards allow DELETE only after the parent Auth
row is absent within that cascade. Round FKs restrict deletion while consent or
snapshots exist. Controlled account deletion therefore removes that user's rows
and can invalidate a prior snapshot's expected count; retry fails instead of
claiming it remains complete. Historical block UUIDs in another user's private
facts/projection may still reference that erased account: D10 must explicitly
resolve third-party history redaction/retention and auditing before production.
Do not equate a cascade with a completed legal erasure workflow.

## Verification and known limits

Database tests use isolated UUIDs. `matching-snapshots-db.sql` runs in one rollback
transaction and replaces the private clock definition only within that transaction
for future-dated synthetic users. It never backdates existing users. It covers
history immutability/source rollback, baseline rejection, missing-history failure,
strict cutoff edits and late reconstruction, one-round consent/range/privacy,
live Pause/Block/safety/consent vetoes, snapshot retry/generation/lifecycle checks
and no invented fairness. Existing foundation tests cover winter/summer, both DST
changes, 19:54:59 versus 19:55 and actual Start/Pause/Resume prerequisites.

`matching-admission-races.test.mjs` uses independent PostgreSQL connections. A direct
authenticated profile UPDATE holds the gate without explicitly requesting it;
concurrent profile/preference/Pause/Block/safety/snapshot contenders time out at
the gate, not in a deadlock. Subsequent simultaneous writes succeed after release.
Its two random accounts are committed only to make them visible to independent
sessions and removed by exact generated UUID in `finally`; all contested mutations
roll back. A killed test process may require reviewed cleanup of those exact test
UUIDs; never delete accounts by a broad email/domain query.

Cutoff equality is simulated deterministically in the single-transaction tests;
real-session races validate gate ordering, not a wall-clock overnight/DST load
rehearsal. Duplicate snapshot calls are tested sequentially under the same gate;
the independent-session snapshot contender separately verifies gate blocking.
This is not proof of the deferred multiworker publisher or external Auth prelocks.

Verification: full suite with local DB flags enabled **213 passed, 0 failed,
0 skipped**, including existing matching-engine tests. TypeScript and production
build passed; lint passed with the pre-existing unused `privateClient` warning in
`tests/rpc-security-test.mjs:43`. Vite reported its existing 591.16 kB JS chunk warning
and plugin-timing information. `git diff --check` passed with Git's Windows line-
ending notice. `src/matching/` has no diff.

Before/after sorted full-row fingerprints match: **6 auth users, 6 profiles,
2 preference rows, 2 legal documents, 6 legal acceptances, 1 safety row and
0 participation rows**. Existing signup, hook, onboarding, participation mutation
and safety-initialization function definitions/grants match. Exactly six baseline
heads and six version-1 rows remain; **zero rounds, snapshots or consents** remain
after tests. The clock function is restored to `clock_timestamp()`.

Issues caught before completion: the new SQL snapshot function initially had a
PL/pgSQL alias/variable ambiguity (fixed before migration application); activation
was moved after all baseline rows; and synthetic fairness now explicitly requires
pre-baseline publication evidence rather than mistaking an unknown earlier window
for zero assignments. No existing solver or product fairness policy was changed.

## Remaining release blockers

- Authoritative publication/outcome ledger and fairness reconciliation.
- Connection/pair history and active temporary-overlap checks.
- Final graph revalidation, whole-round generation replacement and release proof.
- Worker export/runtime limits, verified capacity envelope and monitoring delivery.
- D10 retention/erasure, future privileged SQL/Auth lock-order integration review.
- Frontend controls and explicit clearance of any still-missing legacy safety rows.

No Phase 2.3 work is authorized by this implementation.

## One manual acceptance test

In **local Studio** (`http://127.0.0.1:54323`), open SQL Editor as postgres and run
the entire contents of `tests/matching-snapshots-db.sql`, including BEGIN and final
ROLLBACK. This is one reversible cutoff-reconstruction acceptance scenario: it
creates isolated users, approves pre-cutoff flexibility, edits preferences exactly
at 19:55, prepares at simulated 20:03, and asserts old inputs are frozen while the
edited user is withdrawn and the bio/city-only user remains eligible. It then checks
consent and safety vetoes. Expect no SQL errors. All fixtures, the simulated clock,
rounds and snapshots roll back. If execution stops on error, run `ROLLBACK;` in that
session; report the assertion rather than disabling protections. This does not
change any existing account or operate a real daily round.

## Implementation update — 2026-10-13, Phase 2.4.2

Future participant INSERTs now use `provisional-target-v1` eligibility semantics
and record `prior_temporary_expires_at`. A prior interval expiring by target 20:00
may be provisionally eligible; an interval expiring at 20:03 excludes the person
for that round even if preparation slips to 20:04. Historical immutable flags are
not rewritten. The authoritative snapshot still reconstructs gated admissions
strictly before 19:55. Private daytime projections and fenced cutoff adoption are
documented in [matching-shadow-precomputation.md](matching-shadow-precomputation.md).
They do not complete production fairness, release or automatic finalization.
