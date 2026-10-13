# Phase 2.4.6 — Versioned daily fixed expiration

Implementation record, 2026-10-14. **Local synthetic-only. Production publication
remains disabled.** The filename follows the original task; the owner subsequently
replaced its rolling-expiry/24-hour premise with a daily calendar deadline.

## Approved contract amendment

One global round uses `Europe/Bucharest`: strict source/enrollment cutoff 19:55,
publication target 20:00, latest new publication boundary 22:00. All initial pairs
share one future server-chosen A and one E. For the new policy:

`E = 20:00 Europe/Bucharest on (original local round date + 1 calendar day)`.

A Monday 20:03 activation ends Tuesday 20:00, even if Tuesday is delayed or
cancelled. No next-day delay inherits Monday's delay. Exactly 86400 elapsed seconds
is explicitly no longer required. A delayed normal round gets less than 24 hours;
spring/autumn DST follows local calendar boundaries. Exceptional stalls/outages can
still reduce actual availability, under the existing MVP relaxation. Strict physical
visibility D2 is not asserted. Atomicity, safety, vote privacy and nonoverlap were
not relaxed. No 20:05/20:10 grace window was selected or implemented.

## Migration, immutable evidence and scope

`20261014010000_matching_daily_fixed_expiration.sql` was reviewed, rehearsed in
explicit BEGIN/ROLLBACK, then applied to the verified local Docker/Supabase instance.
The ledger increases from 22 to 23. Previously applied SQL and historical research
are unchanged. Six protected accounts are never published or enrolled.

The bounded schema change adds `matching_rounds.deadline_policy`, default
`elapsed-24h-v1`, and nullable `expiration_local_date` on `daily_matches` and
`synthetic_publications`. PostgreSQL 17.11 supports forward `ALTER COLUMN ... SET
EXPRESSION AS` for their stored generated `expires_at`: NULL date retains the old
UTC A+24h formula; a new fixed-policy row uses local next-day 20:00. The insertion
trigger derives the date from the authoritative round, verifies fresh registered
synthetic membership and activation window, and rejects contradictory input.
Existing immutable guards also protect this new date. Generated deadlines remain
unwritable. No legacy deadline, participant interval, ledger or receipt is UPDATEd.
The baseline has zero match/publication records, so these expression changes cannot
recompute an existing relationship's value in this local database.
Stored-expression changes take DDL locks and can rewrite/reindex existing data.
This local empty-table rehearsal is not approval to apply them to a hosted database
containing historical matches; that requires separate inventory, preservation and
lock/cost rehearsal before any separately approved deployment.

Only explicit new registered fixtures select `daily-fixed-expiration-v2`, strictly
before cutoff. Policy selection becomes immutable after snapshot/input/publication.
Changing a fixed round's date after snapshot/publication is also rejected. The normal
worker continues to have no production release path. The release CHECK remains
`source='synthetic_fixture'`. No new table or client/service/worker grant is added.

Three new private helpers (`round_deadline`, `daily_deadline_insert`,
`round_deadline_policy_guard`) use secure search paths and are revoked from PUBLIC,
anon, authenticated, service_role and the worker. Four existing function replacements
retain grants: snapshot exclusions, worker export, precompute export and synthetic
scheduling. Existing lifecycle RPCs continue reading the canonical generated E.
No new Auth/profile/preference hook is installed.

## Eligibility and legacy handling

The new frozen tag is `daily-fixed-expiration-v2`; immutable old rows keep
`legacy-cutoff-active` or `provisional-target-v1`. Snapshot creation still freezes
the last admitted source version strictly before 19:55, effective round consent,
eligibility and prior ledger-backed expiration. Post-cutoff enrollment/preferences
cannot enter this roster. A relevant later change withdraws, never upgrades it.

| Previous relationship | Frozen candidate evidence | Publication requirement |
| --- | --- | --- |
| Fixed-policy prior activation 20:03, E today 20:00 | Otherwise eligible, provisional; prior E recorded | Wait until real/scoped E, serialize final votes and finalize before new release |
| Prior E exactly 20:00 | Same provisional rule | Never finalize early or overlap |
| Legacy A+24h prior E 20:03 | Ineligible `active_temporary`, even if new A is 20:04 | Preserve legacy E; do not shorten or revive its frozen exclusion |
| Legacy prior E beyond 22:00 | Ineligible | Do not hold the entire new round until this chat ends |
| Missing/corrupt history or safety | Error/ineligible as appropriate | Fail closed, no latest-preference fallback |
| Post-cutoff Start/Resume or consent withdrawal | Not admitted/withdrawn | No late roster expansion |

The original rolling 20:03-expiry example is superseded: **a new-policy conversation
activated at 20:03 no longer expires at 20:03**. Legacy late-expiry records keep their
promised duration and exclusion rule. This is explicit coexistence, not a hidden
grace limit or historical reinterpretation.

## Precomputation, graph optimality and publication

Both preview and authoritative exports use `round_deadline(round_id, proposed_A)`
for the full prospective half-open interval. Fixed-policy manifests include an
explicit deadline-policy field; canonical input identity/digest bind it. Changing
policy before cutoff increments cache dirty revision; adoption misses the obsolete
calculation and performs a complete solve. Unknown manifest deadline policies fail.
Legacy manifest shape stays unchanged. Cache results never grant publication.

The existing complete compatibility graph, exact BigInt Blossom objectives,
128-user solver guard, 26-user synthetic ceiling, leases and fencing remain intact.
No greedy repair, arbitrary partitioning or candidate truncation is introduced.
Finalization/current safety changes invalidate the entire proposal generation;
the explicit bounded publisher recomputes all permitted candidates.

Preparation and initial scheduling are one whole-round transaction with one receipt,
generation/fence, canonical pairs, immutable common A/E and all participant intervals.
The publisher resolves older due synthetic relationships before adoption and again
inside gated scheduling before final graph validation. Independent member admission
still sees only a complete committed batch, never partial initial pairs. The GiST
exclusion on historic `[A,E)` plus unique `(round_id,user_id)` remains authoritative.
Adjacent intervals may touch, and fixed-policy shortening compared with 24h is a new
contract for new records, never a mutation of an old interval.

## Finalization, races and access

The exclusive transaction gate `(2101,1)` precedes round/source/relationship locks.
Votes sample the effective server clock after locks and must be strictly before E.
A vote admitted before E may commit afterward; the finalizer must wait behind that
transaction and consider its committed value. Passing the clock deadline alone is
not permission to skip resolution. No/one-sided Keep closes; mutual Keep creates
exactly one Connection on the same conversation. Historic pair/Connection exclusions
remain effective; permanent Connections do not consume future temporary capacity.

At E, temporary read/vote access stops even if finalization or next publication is
delayed. A later mutual-Keep resolution exposes only the permanent Connection.
Pause affects future participation, not an active chat; Block/restrictions revoke
access immediately through existing serialized safety closures. Unblock cannot
resurrect content. No peer choice/revision/timestamp is exposed. Anonymous, nonmember
and direct private-table access remain denied. Future messaging/media must inherit
this same primary authorization boundary; none is implemented here.

## Daily drift and DST analysis

`matching-daily-expiration-model.mjs` is deterministic analysis, not a clock override
or production scheduler. The unchanged synthetic staging lead is ten seconds.
For seven ordinary days with first preparation delayed three minutes and subsequent
days ready at target, the former 24h+lead model yields activation delays
190, 200, 210, 220, 230, 240, 250 seconds. The new fixed model yields
190, 10, 10, 10, 10, 10, 10 seconds, with E always next local day 20:00.
Independent preparation delays remain possible; inherited drift is removed.

At A=20:03:10, nominal lengths are 86210 seconds on ordinary summer/winter days,
82610 across spring DST, and 89810 across autumn DST. UTC stores actual instants;
local IANA boundaries govern the schedule. No fixed UTC offset or adjusted old E is
used. A canceled next round does not extend yesterday's chat. Seven-day assignment
lookback continues using original Bucharest dates; productive reconciliation remains
deferred. Second Chance's approved elapsed cooldown would use the actual stored E
in a future phase; Second Chance matching is not changed here.

## Stale admission: counterexample retained

The three narrow `admission-246.mjs` laboratory cases reuse the guarded isolated
245 protocol analogue. An actual `SyncRep` wait delays **admission COMMIT**, not
only scheduling. Before that commit, a separate primary snapshot still sees
`scheduled`. Admission sampled before the shortened stale surrogate can commit
afterward; a fresh later snapshot then sees `active` and the current protocol accepts
the original identity beyond stale. The durable record proves a pre-stale admission
of an already committed scheduling batch; it does **not** prove admission visibility
before stale. A fresh first admission after stale with no prior marker fails closed.

This is a demonstrated **production-promotion blocker**, not proof the hard 22:00
visibility rule is solved. The owner must separately decide whether an exceptional
post-boundary commit of a pre-boundary admitted batch counts as allowed delayed MVP
availability, or whether hard first visibility by 22:00 requires stronger authority.
Do not silently interpret the duration amendment as that approval. No real publisher
is enabled. The experiment used seconds as stale surrogate, actual lab SyncRep, no
local-WAL flush stall, no development DB restart, no host clock change, no replica
failover and no custom PostgreSQL binary. The isolated lab is stopped afterward.

## Verification and data preservation

The focused rerun passed **28/28**, no failures/skips. The final full serial command
enabled `RUN_LOCAL_MATCHING_DB_TESTS=1` and `RUN_LOCAL_PREFERENCES_DB_TESTS=1`, then ran
`node --test --test-concurrency=1 tests/*.test.mjs` plus the existing lab guard and
244 readiness test files. **368 tests: 364 passed, 0 failed, 4 skipped/deferred,
0 cancelled**, duration 643.068 seconds. The 28 new entries are six unit tests,
21 database child cases and their parent. Existing solver/oracle, foundations,
safety/signup, snapshot/admission, lifecycle, worker, precomputation, publication,
preferences/RLS and frontend/authentication regressions passed.

The four prior production placeholders remain explicitly unexecuted: strict-D2
competing real publishers; production crash/restart/access-duration confirmation;
productive fairness reconciliation; automatic older **real** finalization. They are
historical deferrals, not passing tests of the revised daily policy. Existing
lifecycle's 13 genuine races and publication's nine genuine races were rerun.
The three **new genuine-session races** passed: admitted vote commits after fixed E
and finalizer waits; Pause holds the gate before finalization and whole-generation
recompute; uncommitted pre-stale admission crosses the controlled boundary while a
member request waits. No deadlocks or unexpected serialization/timeout errors were
observed. The third test verifies a counterexample, not a hard-stale guarantee.

The isolated three-case lab run also passed: pre-stale delayed admission COMMIT,
COMMIT across stale with late observation, and first admission only after stale.
Evidence is `research/atomic-publication-lab/results-246-2026-10-13T22-50-34.041Z-00000000-0000-4000-8000-000000000002.json`.
Its successful counterexample reproduces the promotion blocker; it does not certify
the application schema or physical failover.

`npx tsc -b`, lint and production build passed. Lint retains only the pre-existing
unused `privateClient` warning in `tests/rpc-security-test.mjs:43`. Build retains
the large main chunk warning (591.16 kB, 170.06 kB gzip) and `PLUGIN_TIMINGS` notice;
Vite completed in 10.76 seconds. A new unused import was removed before the full
regression run. `git diff --check` passed with Git's existing LF/CRLF notices.

An initial focused run had 21 passes/four failures (three child assertions plus
their parent): using nonexistent `generation` instead of cache `revision`, attempting
first admission at next-day expiry after stale, and expecting an exception rather
than the scheduler's `stale` receipt. Correcting these tests restored the intended
contracts. They were not fixed by weakening deadlines or bypassing authorization.
The final suite is clean. No unresolved automatic-review rejection occurred in this
phase; no Cloud/reset/commit/deployment action was attempted.

Aggregate baseline and final audit:
six users, six profiles, two preferences, two legal documents, six acceptances,
one preserved safety row, zero participation; 22 prior migrations/74 private
functions become 23 migrations/77 private functions as expected. Full-row protected
fingerprints match, not just counts. All original 22 migration rows/statements have
the unchanged fingerprint `2bd4698c64c1881f791ae675f938312c`. Input heads (6), versions
(6), epoch (1) and blocks (0) also retain their fingerprints. All 21 audited
fixture/round/operation/lifecycle/receipt tables are empty. PostgreSQL 17.11 identity,
UTC/fsync/synchronous_commit/WAL/commit-tracking settings, development containers,
ports, networks and mounts are unchanged. No matching/test Node process remains;
the isolated lab is stopped with its dedicated volume retained. Final permissions
audit confirms RLS, no direct role access/new-helper EXECUTE, both generated deadline
columns and the existing GiST exclusion constraint. Git HEAD remains
`7bc67683849f81254a7f6ffaba039259a3b67402`.

Head/version/epoch/block fingerprints are captured separately. Fixture
cleanup uses exact UUIDs transactionally, never email-domain deletion or a reset.
See `matching-rolling-expiry-baseline.json`, `matching-daily-expiration-preservation.json`
and `matching-daily-expiration-test-evidence.json`. The older publication test runner
writes its result file on regression; its new run was saved separately as
`matching-daily-expiration-legacy-regression-evidence.json`, then the original 245
artifact was restored byte-for-byte (SHA-256
`637a487d76a267ebec396f76888b9d7a84c6e8a339aae452fbb1924128c2f657`). Earlier evidence
and research are retained rather than relabelled as daily-policy proof.

New files: the forward migration; `matching-daily-expiration.mjs` acceptance CLI;
`matching-daily-expiration-model.mjs`; two daily-expiration test files;
`research/atomic-publication-lab/admission-246.mjs` and versioned lab results;
baseline/test/preservation and separate legacy-regression evidence; this document. Modified files: synthetic fixture
utilities (explicit fixed-policy/older-policy setup), worker manifest validator and
dated architecture note and lab README. No solver, frontend, environment, Cloud, scheduler,
productive fairness, chat/media, retention job, commit or deployment changes.

## Exactly one owner acceptance command

```powershell
& { Set-Location -LiteralPath 'C:\Users\theli\Desktop\dating-app'; node scripts/matching-daily-expiration.mjs --synthetic-daily-expiration acceptance }
```

Creates fresh registered fixtures only; demonstrates prior 20:03 activation/fixed
next-day 20:00 E, provisional cutoff inclusion, refusal before expiry, correct old
closure, new two-pair batch after 20:04, common A/E with next local 20:00 expiration,
no overlap, Block veto and idempotent replay. Expected aggregate output includes
`deadline_policy:daily-fixed-expiration-v2`, `existing_accounts:6`,
`protected_fingerprints_unchanged:true`, `synthetic_cleanup:true`,
`production_release_enabled:false`, `hard_stale_visibility_proven:false`.

Time is a **controlled private fixture clock**, never browser input or a global
production clock. This command does not prove real failure-time timing. Do not run
it concurrently with other database fixtures/preservation audits. Stop on failure;
do not perform broad cleanup. Stop after Phase 2.4.6 and await owner results.
