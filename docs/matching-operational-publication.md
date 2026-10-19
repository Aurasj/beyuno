# Phase 4.0 — Operational publication and durable fairness

> Forward update (2026-10-19): [Phase 4.1/4.2](beyuno-phase-4-1-4-2-report.md)
> adds a clean-beta admission/eligibility adapter, automatic initial participation,
> Today discovery and bounded scheduler iterations. The timing, receipts, exact
> solver and synthetic provenance described here remain authoritative. Production
> remains sealed disabled; this historical Phase 4.0 evidence is not a claim that
> the new deployment path has been exercised in Supabase Cloud.

Implemented locally on 2026-10-16. **Production matching is disabled.** This
phase supplies a separate publication contract exercised only by fresh registered
synthetic accounts. It adds no scheduler, invite system, browser publishing RPC,
production worker launcher or Phase 4.1/4.2 activation.

## Approved timing contract

All daily boundaries use the IANA timezone `Europe/Bucharest` and are stored as
UTC `timestamptz` instants. The existing round date and generated boundaries are
reused: cutoff 19:55, target 20:00, exclusive admission deadline 22:00.

The publisher acquires the admission gate and required locks, finalizes due old
relationships, rebuilds and validates the complete graph, then samples the server
clock. Fresh admission requires `target <= sampled_time < stale_at`. Neither
transaction-start `now()`, arrival time, solver completion nor a previous attempt
authorizes fresh publication. A request waiting on the gate past 22:00 is denied.

**Admission is not commit visibility.** The entire round becomes visible only at
transaction commit. A transaction admitted at 21:59:59 can exceptionally commit
after 22:00. The receipt's `admitted_at` does not certify a commit instant. Core
`published_at` and the lower bound of the historical exclusion interval carry
that conservative admission instant for this new origin. No member API can see
these uncommitted rows. Availability may therefore start later than that lower
bound; it is never backdated access. Round `completed_at` is likewise a logical
transaction timestamp, not proof of physical commit or delivery to a device.

Expiration is **20:00 on the next Bucharest calendar day**, independent of
admission/commit delay. Access after 22:00 to an already committed conversation is
allowed until that deadline or safety closure. No full-24-hour access guarantee
is made. For example, 20:03 admission before the spring/autumn DST change yields
82,620/89,820 seconds to the next local 20:00; a normal day yields 86,220 seconds.
Existing immutable elapsed-policy records retain their original deadlines.

The local executor bounds lock waits to 5 seconds, SQL statements and PostgreSQL
17 transactions to 15 seconds, and its process wait to 20 seconds. These limit
ordinary stalls; they cannot prove a hard physical commit deadline during a
storage/kernel/network failure. No WAL or Docker fault was injected. This
residual is accepted by the operational contract, not claimed solved by a clock.

## Forward-only database changes

Applied in one transaction with migration-ledger entries:

1. `20261016010000_operational_release_authority.sql`
2. `20261016011000_operational_fairness_publication.sql`

Local migration count increased from 36 to 38. No earlier applied SQL file,
historical receipt, profile, preference, consent or protected account was edited.

Implementation inventory:

- `scripts/matching-operational.mjs`: bounded claim/manifest/solve/store/publish adapter.
- `scripts/matching-operational-migrate.mjs`: explicit local checks, preservation,
  rollback rehearsal and the two-migration transactional application (refuses
  reapplication once the expected 36-entry starting ledger has changed).
- `scripts/matching-operational-fixtures.mjs`: fresh registration, scoped clocks,
  real synthetic JWT login and exact ownership-checked teardown.
- `scripts/matching-operational-acceptance.mjs`: the single interactive workflow.
- `tests/matching-operational.test.mjs`, `tests/matching-operational-db.test.mjs`,
  `tests/matching-operational-boundaries-db.test.mjs`,
  `tests/matching-operational-smoke.sql`: unit, SQL/HTTP/concurrency and rehearsal proof.
- `scripts/chat-local-fixture.mjs`: recognize the two exact additional migration
  versions/names without weakening its local target or fixture checks.
- `tests/matching-snapshots-db.sql`: current informed enrollment for new
  rollback-only eligible fixtures; original assertions retained.
- This document, the architecture's forward update, and explicit supersession
  notices in the prior cutoff review and visibility decision. Existing research
  model files are preserved; no solver, frontend, dependency or environment change.

| New private entity | Contract |
| --- | --- |
| `operational_boundary` | Singleton; production flag defaults false and has `CHECK (NOT production_enabled)`. Also records a fresh-fixture floor. There is no enable operation. |
| `operational_test_scopes` | Owner-registered existing synthetic scope; first local date and isolated controlled/elapsed test clock. Registration rejects pre-floor fixtures. |
| `operational_rounds` | Round PK/FK; test scope or sealed production mode, state, generation, fence, worker, bounded lease/attempts, solver/input/result digests and private proposal. |
| `operational_baselines` | User PK/FK; exact fresh scope and proven first date. Only verified new test accounts can receive an initial zero. No legacy import or reset exists. |
| `operational_fairness_heads` | User PK/FK; reconciled through-date, waiting days and revision; checked against immutable outcomes before use. |
| `operational_inputs` | Immutable `(round,user)` cutoff projection and version/revision references. Matching fields only; no name, email, birthday, city, bio or photos. |
| `operational_releases` | One immutable receipt per round; stable request hash, generation/fence, admission, expiration, pair count and digests. |
| `matching_release_authorities` | Constrained common FK target for two distinct receipt origins; exactly one nonnull subtype FK must equal its ID. One authority per round. |
| `operational_outcomes` | Immutable `(round,user)` and unique `(user,local_date)` final outcome, with assignment and receipt where applicable. |

Foreign keys use restrictive deletion, not new account-erasure cascades. The two
core release FKs now target the constrained authority bridge. All conversation,
pair, round-participant, half-open GiST overlap, vote, Connection and assignment
ledger constraints remain in force. A deferred release constraint verifies pair
counts against both matches and assignment ledger, completed state and complete
participant outcomes before commit. It rejects an incomplete batch.

Indexes include round state/ID and `(user_id,round_date)` outcome lookups with
included outcome/match fields, in addition to PKs, uniqueness and existing
relationship/history indexes. See migrations for exact definitions.

### Preserve synthetic provenance; separate the new origin

The original `matching_release_receipts.source = 'synthetic_fixture'` CHECK is
unchanged. Its original provenance functions and synthetic publication machinery
remain intact. A bridge trigger copies only real existing receipt facts; it does
not relabel accounts, manufacture synthetic receipts for real users or relax the
old source constraint. Tests reject null subtype forgery and cross-origin data.

The existing lifecycle and messaging authorization bodies are retained under
`legacy_*` names with their original bodies, settings and ACLs. New dispatch
wrappers recognize only a valid constrained operational receipt, verify its
completed round and strict scope, then delegate to existing membership, safety
and deadline authorization. The original synthetic deadline trigger body is
unchanged and still handles every non-operational insertion; a separate guarded
trigger verifies the new receipt and fixed deadline.

`production` is a distinct, sealed mode. Future activation requires a separately
approved forward migration/capability and a verified real eligibility/history
baseline adapter. Changing an environment variable or updating a boolean cannot
enable this implementation. In particular, real users cannot be put into a test
scope to get around missing history. This is a prepared contract, **not an
activation-ready production pipeline**.

## Authorization and execution

Every new table has RLS and denies direct access to anon, authenticated,
service_role, legacy matching/photo workers and the new worker. The private
schema remains outside the Data API. No browser capability or secret was added.

`matching_contract_worker` is a NOLOGIN role. Only the existing local database
owner may assume it; no browser or service role inherits it. Its function grants
are limited to claim, proposal store, publish, reconcile and finalize. Owner-only
synthetic registration, clocks, failed-round closure and baseline creation are
not worker capabilities. SECURITY DEFINER functions have an empty fixed search
path and schema-qualified SQL; default PUBLIC EXECUTE is revoked.

The Node executor uses the existing fixed local Docker socket, project label,
container and database checks, then assumes that narrow role. It accepts no
remote database URL or private account IDs. This local execution adapter must be
replaced with a separately approved backend identity at deployment time; it does
not grant browsers access to Docker or to a database owner.

## Claim, solve, proposal, publication

1. Register a fresh exact synthetic scope and its genuinely empty first-date
   history. Account creation retains existing legal/safety/signup triggers.
2. Claim one round under the global transaction advisory gate `(2101,1)` and
   round locks. Reject early/stale rounds, active competing leases and exhausted
   attempts. A 30-second lease, increasing fencing token and at most ten claims
   bound work ownership. No solve runs in this transaction.
3. Freeze the latest input admitted strictly before cutoff, plus that round's
   consent and disclosure revision. Late enrollment or changed inputs cannot
   admit a new participant. Prior temporary matches with expiration at target
   may be provisional; later expirations exclude participation.
4. Export the entire private candidate graph using only matching-relevant
   fields. Recheck current participation, confirmed/adult/complete status,
   restrictions, enrollment, revisions, consent, blocks, historical pairs,
   Connections and overlapping intervals. Reciprocal category, inclusive age
   and intention rules remain mandatory. Self-described/undisclosed categories
   require explicit category selection.
5. Verify byte digest, schema/policy, counts, canonical IDs, fairness fields and
   complete edge manifest. Run the unchanged exact BigInt Blossom solver in the
   existing bounded child: 10-second wall limit, 128 MiB V8 heap, 64 KiB output,
   1 MB input. There is no greedy fallback or silent truncation. The child also
   reconstructs compatibility independently; pools up to twelve compare with
   the independent oracle. Feasibility validation alone is not an optimality
   proof for arbitrary larger inputs.
6. Store a private proposal only if worker, generation, fence and unexpired lease
   match. Stable request/result retries return the same proposal; obsolete workers
   cannot overwrite it. Solver source digest is checked before and after compute.
7. Publish under gate → round → participation/safety UUID order → conversation/
   match ID order → subordinate records. Existing mutation triggers/RPCs use the
   same gate. Finalize due older operational conversations and rebuild the whole
   graph. A changed digest invalidates the entire generation and returns
   `recompute`, with no new pair exposed. Do not drop individual pairs.
8. After all required locks and validation, sample the authoritative clock. If
   admitted, create one receipt and every conversation/match in one transaction.
   Existing triggers create participants, historical assignment intervals, pair
   history and published-assignment ledger. Complete all fairness outcomes and
   projections in that transaction. Only commit exposes the full round.

Production uses `clock_timestamp()`. Controlled/elapsed clocks are available
only through owner-managed, fresh registered synthetic scopes, never through a
member RPC. Test-only history-clock replacement uses transaction-local DDL under
the same gate and restores the exact original function before commit.

## Durable fairness and calendar ordering

The solver's objectives are unchanged: maximum pairs, maximum waiting served,
minimum previous-seven-date assignment burden, scarcity, canonical ordering.
Second Chance is not implemented; all prior pairs remain excluded.

For each user, reconstruct consecutive final daily outcomes from a verified
first-date baseline before consuming the projection. Compare the recomputed
waiting total, revision and through-date with the stored head. Missing dates,
unsupported foreign assignment ledgers, incomplete outcomes or a corrupted head
fail closed. A prepared proposal never counts as a delivered assignment.

| Final daily outcome | Waiting effect |
| --- | --- |
| Published with this committed release and assignment ledger | Reset to zero |
| Successful completed eligible-unmatched, including degree zero/zero pairs | Increment once |
| Ineligible, withdrawn/paused, failed or cancelled | Freeze |

Recent burden counts actual assignments from prior Bucharest round dates
`[D-7,D)`, not a rolling 168 UTC hours and not today's proposal. Failed/cancelled
rounds require a durable terminal outcome, not a silently skipped calendar date.
Later rounds cannot advance across unreconciled earlier history. Nine-day tests
cross the seven-date lower bound, include a cancelled day, serve an earlier
unmatched participant on the next day and replay reconciliation without doubling.

These invariants are durable for the registered new cohorts exercised here.
Existing accounts have no automatically invented zero-history baseline; importing
or validating their historic fairness remains a separate trusted approval step.
No existing fairness, pairing or participation data was reset.

## Crash, retry and lifecycle behavior

| Situation | Safe result/recovery |
| --- | --- |
| Two claims | Gate serializes; valid existing lease rejects competitor. |
| Worker crashes before storing | Lease expires; successor increments fence and recomputes. |
| Old worker finishes after takeover | Store and publish reject stale fence/lease. |
| Store committed, response lost | Exact store request replays while lease is valid; after expiry, take a new fenced claim. |
| Transaction fails after inserting pairs | Receipt, relationships, ledger, outcomes and heads all roll back. |
| Publish committed, response lost | Exact request hash returns the existing receipt, including after 22:00; no fresh admission or writes. A different request is rejected. |
| Two publishers | One complete committed receipt; competitor sees the exact retry or rejection. |
| Block/Pause/edit/withdrawal before admission | Final graph validation invalidates the complete proposal. Recompute remaining cutoff-admissible graph. |
| Block queued after publication admission | Serialized publication may commit first; subsequent Block immediately safety-closes access through existing lifecycle logic. |
| Gate acquired after 22:00 | Reject fresh publication regardless of when request started. |
| Later round before prior reconciliation | Fail closed; explicit trusted recovery needed, no waiting reset. |

Mutual Keep retains the same conversation and creates one Connection through
the existing finalizer. Missing/Let go closes it. End, Block, safety restrictions,
expiration, enrollment withdrawal and bilateral photo authorization remain
independent existing boundaries. No message, identity field or photo becomes
visible merely because a publication receipt exists. An existing Connection
does not consume the user's future temporary capacity, but its pair is excluded.

## Verification and preservation

Final configured runs: **497 unique Node test entries: 493 passed, 0 failed,
4 skipped**. Repeated successful checks are not counted twice. Breakdown:

| Executed group | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Solver, worker guards, auth/routing, chat/progress/disclosure/enrollment, peer-photo and relationship units (25 files, including 5 new operational units) | 281 | 0 | 4 |
| Photo frontend service/gallery units plus historical visibility decision model (3 files) | 36 | 0 | 0 |
| Existing processor and loopback HTTP security units with synthetic in-memory identities | 29 | 0 | 0 |
| New operational SQL/HTTP/multi-session suite (including its parent entry) | 25 | 0 | 0 |
| New admission-gate, worker-disconnect and disclosure/photo downstream tests | 3 | 0 | 0 |
| Existing foundations, safety, snapshot, admission, lifecycle, messaging, progress, disclosure and enrollment database regressions (10 files) | 118 | 0 | 0 |
| Existing private-gallery six-permutation SQL/Storage regression | 1 | 0 | 0 |

The four skips are the pre-existing `matching-worker.test.mjs` production/
strict-full-duration D2 placeholders. Their old physical-visibility/duration
claims were not made passing by changing the product wording. New operational
admission behavior is tested separately. The owner acceptance CLI was not run.
The migration plus SQL lifecycle smoke also passed a separate rollback rehearsal;
it is not included as another Node test.

Initial test-development attempts failed on a final-row JSON parsing assertion,
synthetic history clocks in concurrent Block fixtures, a wrong ledger column in
the seven-date assertion and a psql meta-command escape. These harness errors
were corrected and the expanded suite rerun successfully. The old snapshot
regression also initially failed because its fixtures predated informed
enrollment; only its new rollback-scoped users now explicitly accept the current
notice through the real authenticated RPC before eligibility assertions.

An overly broad optional photo invocation was stopped: storage/gallery suites
rejected missing explicit opt-in flags and photo HTTP tests hit the sandbox's
`connect EACCES 127.0.0.1:55330` restriction. A focused repeat confirmed that exact
cause. The 29 processor/HTTP units then passed using the approved local-network
tool permission and an ephemeral loopback-only test server with fake identities.
No existing service, port mapping, firewall or Docker setting was changed.
The separately reviewed, explicitly opted-in gallery-order regression passed
with exact cleanup. The two full private-photo storage/gallery integration suites
were **not completed or counted passing**; full media delivery/browser acceptance
remains outside this verification. New operational bilateral authorization and
the pure photo frontend tests did pass.

TypeScript (`tsc -b`), lint and Vite production build passed. Lint retains the
pre-existing unused `privateClient` warning at `tests/rpc-security-test.mjs:43`;
there are no new lint warnings. The unchanged frontend bundle is about 655.69 kB
and retains Vite's >500 kB chunk warning and Tailwind callback timing advisory.
Whitespace checks pass; Git emits its existing LF/CRLF conversion advisories.
All relative links added to the four architecture/review documents resolve.

Test labels describe actual independent PostgreSQL sessions,
controlled/elapsed clocks and HTTP JWTs belonging only to fresh fixture accounts.
The late-commit case deliberately holds a publication transaction open before
COMMIT; it is not evidence from a storage failure, network partition or SyncRep
pause. No runtime benchmark or production readiness claim follows from it.

The migration runner first verifies `desktop-linux`, project identity and the
existing `supabase_db_dating-app` volume mounted at `/var/lib/postgresql/data`.
It captures aggregate full protected-row and associated-record fingerprints,
all old migration source bytes, complete old ledger, original function bodies/
settings/ACLs and Storage policy/bucket metadata. The private hash-only local
baseline is ignored by Git. Rollback rehearsals precede local application.

The final comparison against that pre-migration baseline passed for all six
full Auth rows including activity timestamps, associated protected records,
original 36 source files and migration ledger, original function bodies/settings/
ACLs, and Storage metadata/objects. Both new migration files exactly match their
applied ledger statements. All nine new private tables have RLS; direct worker/
browser table grants and browser/service EXECUTE grants on new helpers are zero.
The worker is NOLOGIN with membership granted only to the local owner.
All operational scope/input/receipt/outcome/head/baseline rows and common release
authorities are empty after cleanup; only the sealed boundary singleton remains.

Strict preservation includes Auth activity timestamps: none are normalized or
ignored. Synthetic teardown requires exact provenance and rejects mixed-user
relationships, foreign round consents or unowned photo records. It removes only
the new exact scope, including its own messages, votes, receipts and history.
No protected account authentication, backup, Docker change, Cloud operation,
reset, broad cleanup, commit or push is part of this work.

## Limits and prerequisites for later phases

- Production is sealed disabled and has no enrollment roster/history importer,
  worker identity, scheduler or automatic activation. Implement those only under
  future approval; do not use a test registration as a production workaround.
- The global exclusive gate intentionally serializes the small-pool correctness
  path. Export/revalidation builds a quadratic graph; fairness reconstruction
  reads complete per-user history. Larger histories need measured indexing and
  reconciliation/checkpoint improvements without changing semantics.
- The solver's 128-user guard is unchanged and is **not measured production
  capacity**. No large pool or 1,000-account fixture was run. Exact weighted
  Blossom has cubic algorithmic work and quadratic graph memory; BigInt costs
  and Node resource overhead matter. Measure a launch envelope separately.
- Child V8 heap/time limits are not OS CPU or whole-process memory isolation.
  No additional worker is automatically started after a failure.
- SQL audits/events store counts, digests, validation stage and outcomes. They
  do not log pair identities, preferences, votes, messages, photos or credentials.
  Receipts/outcomes are the durable evidence for every committed assignment and
  fairness update. Rejected transactions roll back their events too; they do not
  provide an autonomous durable failure log. Obsolete proposal payloads are not
  a retained per-generation audit archive. Future worker observability must
  record sanitized failures separately; neither is proof of commit visibility.
  External alerts, notifications, retention/erasure policy and deployment remain
  deferred. No new irreversible account-erasure cascade or retention window was
  introduced.

Small in-memory measurements on Node 24.16.0, Windows x64, with fully compatible
synthetic graphs and the independent oracle enabled:

| Candidates / edges | Pairs | Solver time | Child wall time incl. startup/oracle | Sampled RSS |
| --- | ---: | ---: | ---: | ---: |
| 4 / 6 | 2 | 1.78 ms | 852 ms | 94,826,496 bytes |
| 8 / 28 | 4 | 10.21 ms | 881 ms | 95,453,184 bytes |
| 12 / 66 | 6 | 28.01 ms | 1,111 ms | 95,354,880 bytes |

These are single samples, not peak memory measurements, service throughput or
an approved launch capacity. No larger-load claim is made.

## One owner acceptance workflow — not executed automatically

From the repository root in PowerShell, with the existing local stack running:

```powershell
node .\scripts\matching-operational-acceptance.mjs --local-synthetic-operational acceptance
```

This explicit interactive command runs the bounded synthetic contract and gate
boundary suites sequentially (nine-minute process limit). No browser, credential
entry, photo service or real account IDs are required. It verifies publication,
cutoff, retries, real-session races, nine-day fairness, member HTTP authorization,
Keep/End, negative permissions, exact cleanup and full protected-row equality.
Success ends with `operational_acceptance_passed: true`,
`production_enabled: false`, `synthetic_only: true`. On failure, stop and inspect
the named test stage; do not reset or broadly delete data. Do not activate real
publication or begin Phase 4.1/4.2 on the strength of this command alone.
