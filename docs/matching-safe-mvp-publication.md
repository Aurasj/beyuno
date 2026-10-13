# Phase 2.4.5 — Safe synthetic MVP publication

Local implementation, 2026-10-14. **Synthetic-only; production publication is
disabled.** The owner approved a new scheduled-window MVP contract, not the former
strict D2 claim. No Cloud execution, scheduler, productive fairness, chat, media,
Second Chance, deployment or next-phase work is included.

## Contract change and authority

The round still uses Europe/Bucharest: strict 19:55 cutoff, target 20:00 and latest
new publication boundary 22:00. Target is not an exact activation promise. The
complete round receives one server-chosen **future A**, and every temporary match
gets UTC **E=A+86400 seconds**, half-open `[A,E)`. Normal preparation delays choose
a later A. Block/restriction can close early; Pause does not close active chats.

The new owner-approved MVP tolerates exceptional initial availability lost to a
database stall, outage, gate wait or recovery after scheduled A. E stays fixed;
there is no per-user extension, second epoch, intentional backdate or claim that
lost time was usable. **Strict D2 is not proven.** The earlier readiness/clock
research and its counterexamples are retained unchanged.

All member access uses the PostgreSQL primary through the existing authenticated
lifecycle functions and the exclusive `(2101,1)` gate. Workers only act on explicit
synthetic scopes. Uncertainty denies access. Browser clients cannot select A,
clock, generation, fence, recipients or release identity. No commit-timestamp
shortcut or distributed coordinator is used.

## Inventory and migrations

New forward-only migrations, rollback-rehearsed and applied to the fixed local
`supabase_db_dating-app` / `postgres` instance:

1. `20261013210000_matching_synthetic_publication.sql`: three private tables,
   provenance, lease/schedule/admission contracts, source invalidation and
   synthetic-scoped lifecycle integration.
2. `20261013211000_matching_synthetic_publication_signal_fix.sql`: fixes the JSONB
   iterator column in the new invalidation trigger. The failing signup fixture
   transaction rolled back; no existing record was changed.
3. `20261013212000_matching_synthetic_publication_generated_fix.sql`: excludes
   generated `expires_at` from BEFORE UPDATE identity comparison. Activation
   remains immutable; PostgreSQL derives the deadline rather than allowing writes.
4. `20261013213000_matching_synthetic_publication_replay.sql`: scoped replay lookup
   before re-entering the shadow calculation pipeline after a worker restart.
5. `20261014001000_matching_synthetic_publication_provenance_hardening.sql`:
   explicitly rejects missing trusted boundary and NULL/mismatched fixture email.
6. `20261014002000_matching_synthetic_publication_source_admission.sql`: a
   private-table-only hook records matured whole-round admission before private
   participation/safety/block changes, so Pause after A preserves a chat even
   before its first member read. Auth/profile/preference tables get no new hook.
   Rows without a registered pending fixture involvement return unchanged.

No applied migration was edited. The ledger grows from 16 to 22; private functions
from 59 to 74. These authorized definition changes are audited separately from
unchanged user/source data.

New scripts: `matching-synthetic-publication.mjs`,
`matching-synthetic-publication-fixtures.mjs`,
`matching-synthetic-publication-acceptance.mjs`,
`matching-synthetic-publication-migration.mjs`,
`matching-synthetic-publication-benchmark.mjs`. New tests are
`matching-synthetic-publication.test.mjs` and
`matching-synthetic-publication-db.test.mjs`. The fixture cleanup now deletes its
own zero-pair receipt as well as related assignment receipts, using the exact UUID.
Identity, registry, lifecycle and account records are removed in one transaction;
mixed fixture/other-user conversations stop cleanup before any deletion.
The production/default shadow worker and matching algorithm are unchanged.

New lab files `mvp-245.sql`/`mvp-245.mjs` and uniquely named `results-245-*.json`
exercise a **simplified protocol analogue**, not a restarted development database
or the complete application schema. They retain original lab evidence and resources.
The lab README records the distinction and the required serial preservation audits.
New evidence files are `matching-safe-mvp-baseline.json`,
`matching-safe-mvp-test-evidence.json`, `matching-safe-mvp-performance.json` and
`matching-safe-mvp-preservation.json`. The main architecture has a dated MVP note;
earlier uncommitted phase files and Studio snippets were preserved as found.

## Private schema, privileges and provenance

| Entity | Keys, immutable facts and lifecycle | Access |
| --- | --- | --- |
| `synthetic_publication_boundary` | One boolean PK; migration-time `fixture_floor`. Existing accounts predate it. No enrollment or legacy safety clearance. | Private, owner-controlled; RLS, no direct browser/service/worker grants. |
| `synthetic_publication_scopes` | Round PK/FK RESTRICT to registered shadow scope; approved solver digest; controlled or elapsed-offset fixture clock, test instant/anchor. | Created only by local owner fixture utilities. No API for arbitrary user registration or browser time changes. |
| `synthetic_publications` | One row per round; operation FK, worker/generation/fence/request, unique release FK, input/result/source/solver digests, pair count 0..13, immutable A and generated E, full scheduling XID, state and observation instant. | Private, RLS, no direct client/service/worker access. Supported transitions cannot alter identity/deadline or reopen terminal state. |

All FKs restrict deletion; no retention period or account-erasure cascade is
invented. The old release `source='synthetic_fixture'` CHECK remains unchanged.
No general production release type is introduced. Whole fixtures may be removed
only by trusted exact-ID cleanup after provenance validation; that is not an
ordinary user erasure API or retention policy.

Provenance requires an existing owner-created shadow scope plus publication
registration, `new_synthetic_zero`, distinct exact roster, at most 26 users,
creation/start instants after the migration floor, matching Auth creation facts
and the fixture's exact UUID-derived email convention. The convention alone is
not authority: browsers cannot register scopes or change protected Auth facts.
The six pre-existing accounts are rejected even if accidentally substituted into
a test roster. Missing or inconsistent provenance fails 42501.

Only the existing NOLOGIN/NOINHERIT `matching_shadow_worker` receives five narrow
private EXECUTE grants: claim, schedule, observe, finalize older fixture matches
and replay. No direct table grants, public publisher RPC, service-role browser
credential, Realtime exposure or Storage route is added. Owner-only helpers and
SECURITY DEFINER functions use empty search paths and qualified relations; PUBLIC,
anon, authenticated and service_role EXECUTE are explicitly revoked on new helpers.
Existing member RPC grants remain unchanged. The local Docker endpoint/project is
pinned; TCP/SSH contexts and environment overrides are refused.

## State machine and atomicity

```mermaid
stateDiagram-v2
    [*] --> PrivateProposal
    PrivateProposal --> Staging: current frozen graph and publish lease
    Staging --> Scheduled: one transaction commits complete batch
    Staging --> PrivateProposal: rollback or worker failure
    Scheduled --> Activated: independent whole-batch admission on primary
    Scheduled --> Cancelled: relevant mutation before admission
    Scheduled --> Failed: stale or uncertain initial admission
    Activated --> Expired: nominal E, independent of finalizer delay
    Activated --> SafetyClosed: committed safety revocation
```

`Staging` is transient inside the scheduling transaction. There are no visible
per-pair commits. `Expired` and safety closure derive from the actual conversation/
match lifecycle; the publication identity remains retained. Prepared calculation
and scheduled rows are not delivered fairness outcomes.

Scheduling serializes at the global gate, validates round generation and a live
30-second publish lease, solver identity, complete input/result digests and output
feasibility. It chooses A after those preparations, normally current scope server
time plus a **10-second development lead**. This is an operational margin, not a
certified COMMIT bound. A is never intentionally past and must be at/before stale.

The entire prospective `[A,E)` is re-evaluated by moving only the registered
worker evaluation instant and revalidating the **whole graph**. A changed candidate,
edge or evidence invalidates the entire generation. Node recomputes/adopts at most
three times; it never drops an invalid selected pair or uses greedy repair.

One transaction creates the synthetic receipt, publication identity, every
conversation and match, two canonical participants per match, historic half-open
GiST intervals, then changes the whole publication to scheduled. Deferred member
constraints are checked before return. A final precommit sample rejects preparation
already beyond A; it does not prove subsequent COMMIT timing. Failure rolls back
all rows; no partial initial release can become committed.

The unchanged solver's lexicographic objectives and 128-user guard remain intact.
The worker's existing 26-user synthetic ceiling stays. SQL validates feasible
canonical disjoint pairs and objective totals; the trusted Node path validates
complete inputs/results and uses the independent oracle for small graphs. SQL
feasibility alone is not an independent global-optimality proof against arbitrary
privileged operator tampering. No production capacity claim is made.

## Admission, common A/E and delivery evidence

The actual `lifecycle_authorize` path first verifies membership, then the registered
whole-round publication, then locks conversation/match and applies existing
membership, state, account safety, bidirectional Block and deadline checks.
All callers own the global gate. No member or third party sees a prepared pair.

For a pending scheduled batch, admission checks:

1. A has arrived using the server-controlled scope clock.
2. The complete scheduling transaction is visible in a **different fresh primary
   snapshot**, using its full `xid8`, not `commit_timestamp < A`. Own uncommitted
   scheduling rows cannot be promoted.
3. All pairs match the proposal, count, shared release/A and current source digest.
   Every relationship remains safe and no relevant source mutation has survived.
4. Server admission is no later than the round's stale boundary.

The transaction admits the **whole** batch, activates all conversations, records
an observation of previously committed scheduling data, changes the round to
published and inserts the entire synthetic assignment ledger/pair projection
exactly once. A first member call cannot release only its own pair. A zero-pair
round uses the narrow backend observation operation; no fake assignments result.
Current-generation source controls prevent stale workers from creating a new batch.

The observation is an authoritative **admission of independently committed data**,
not a timestamp equated with its own final COMMIT or an exact physical P. It is a
durable synthetic receipt for this limited MVP. API acknowledgment may follow later;
exceptional resulting availability delay is the explicitly approved relaxation.
Clock readiness, primary failover and exact delivery semantics remain production
review obligations. No productive waiting counter or completed outcome is applied.

The lifecycle assignment-insert trigger skips the old immediate ledger/history
effect for a managed scheduled release. It leaves those conversations prepared.
Legacy explicit fixture releases retain their old behavior. Scheduled proposals
therefore do not count as delivered. After admission, an identical schedule retry
returns the original receipt and deadline even if its original lease has expired.
The backend replay lookup also avoids trying to solve an already released round.
Replay reports current lifecycle state with the immutable original receipt/A/E;
it does not promise an unchanged JSON status field after activation.

## Concurrency and source invalidation

All supported paths use the existing exclusive `(2101,1)` transaction gate.
Publication/admission take round/release rows before relationship rows; individual
votes retain their conversation/match/vote order and sample time after all locks.
Because the gate serializes all covered operations, existing internal lifecycle
ordering remains compatible. No solver work occurs while holding the gate.

The clock determines maturity, not the first phone view. Before a matching-private
source mutation, a pending registered batch whose A has arrived is admitted against
its unchanged committed evidence, then the mutation applies. This preserves an
active chat on post-A Pause even before any member read, and treats post-A private
safety changes as revocation. The private input-head hook covers derived profile/
preference source versions; no new hook is installed on public profiles/preferences
or Auth. Normal legacy rows do not invoke new admission work.

Source-head, consent, Connection, daily-match, pair-history and ledger triggers
cancel the **whole pending scheduled publication** on relevant changes, including
changes after A before a safe whole-batch admission. Ordinary display edits that
leave the matching version unchanged do not invalidate. Self-staging writes are
ignored only during the private staging state; admission's own ledger writes happen
after whole-batch state changes to activated, avoiding recursive cancellation.

A cancelled scheduled generation is terminal in this implementation: records and
interval evidence stay until controlled fixture cleanup. It is not silently
replaced in the same round. Before scheduling, graph invalidation can trigger
bounded full recomputation. No active published round is re-solved or given a new
timer by the publication CLI. Do not invoke shadow revalidation as a delivery or
recovery operation after scheduling; use the scoped replay contract.

| Race | Outcome |
| --- | --- |
| Two claims | One live lease, loser 55P03; reclaim increases fence, stale worker cannot schedule. |
| Two publishers | Global gate and unique round/release serialize; identical retry returns original, conflicting request 40001. |
| Edit/Pause/Block/restriction/consent before staging | Full generation invalidated; no batch created from outdated proposal. |
| Veto before initial admission | Entire pending round cancelled, including unaffected selected pair. |
| Pending veto crosses A | Member waits at gate. Committed veto denies; rollback permits original A/E with accepted availability loss. |
| Block after whole admission | Existing safety trigger closes affected interaction; others retain the common release identity. |
| Pause after admission | Enrollment changes, current conversation remains active. |
| Final vote/finalizer | Original revision/idempotency and post-lock deadline rules serialize final decisions; no peer vote access. |

No pending safety transaction is bypassed. The gate is not held across a scheduled
ten-second wait by a publisher; it only covers the short transactional work.
Controlled races use explicit independent session barriers and confirm contenders'
actual Lock wait states. Their bounded waits are test controls, not runtime delay
proofs. Deadlock/statement timeouts are errors, never counted as race success.

## Lifecycle, old chats and safety

New helper `lifecycle_effective_now(match_id)` preserves real `lifecycle_now()` for
all ordinary/legacy matches. Only proven registered synthetic relationships (and
their explicit older synthetic fixture chats) use a private controlled/elapsed
clock. There is no authenticated clock-management function or GUC override.
Fixtures reuse older transaction-local history setup, restored before COMMIT
under the gate; no persistent global history/lifecycle clock replacement is made.

The existing own-vote RPC keeps its receipt/revision/privacy semantics, using this
effective clock after all locks. The own state still contains choice, revision and
own accepted timestamp; it contains no peer fields. At E, temporary read/vote
admission stops regardless of finalizer timing. Mutual Keep creates exactly one
Connection on the same conversation; other outcomes close. End Connection remains
unilateral, confirmation-required, terminal and separate from Block.

Before solving/releasing, a narrow backend helper finalizes due **older fixture**
matches using the existing transactional finalization algorithm. It requires both
old members to belong to the registered new fixture scope and a synthetic receipt;
it cannot finalize a development user's relationship. Resulting Connections and
history invalidate/recompute the whole graph. A 20:00 expiry may be provisionally
eligible but is finalized only when actually due in the trusted clock domain.
An old 20:03 interval is frozen ineligible, even at a new 20:04 release. Permanent
Connections do not consume temporary capacity; that canonical pair stays excluded.

The future activation lead itself can make an ordinary new chat expire a few
seconds after the next day's planned 20:00. Under the approved overlap/cutoff rule,
that user is excluded from the next frozen roster, just as for another late chat.
This consequence is not hidden by shortening E or inventing a grace period.

Historic participant GiST range exclusion and unique `(round_id,user_id)` remain.
Reservations cannot overlap even after closure/Keep, and adjacent half-open
intervals remain allowed. No early safety closure creates an automatic replacement.
Unblock/clearance never reopen closed conversations. Missing safety fails closed.
Future chat/media must reuse this primary authorization boundary, not cached UI
permission, Realtime subscriptions or signed media URLs.

## Stale policy and recovery

Never start scheduling with A past 22:00. If an uncertain/unobserved scheduled
batch is first presented after stale, deny and fail it through the backend
observation path. A member error rolls back its transaction, including attempted
failure bookkeeping, but still denies every attempt; a backend observation commits
the terminal failure. Do not infer release from a precommit timestamp. Once a
whole-batch admission of independently committed data was recorded before stale,
the same A/E may remain authorized after 22:00 until E or approved safety closure.

This conservative policy can reject a scheduled but unobserved valid round after
22:00. It does not claim to recover its precise first physical availability.
There is no blind stale activation, rescheduling of an already exposed epoch or
fabricated delivery. A publication/admission acknowledgment or commit crossing
stale remains a hosted/deployment proof obligation: the MVP records server admission,
not an exact commit/visibility timestamp. That ambiguity blocks promotion until
the production stale/receipt semantics and execution assumptions are reviewed.

| Failure | Persisted state | Recovery |
| --- | --- | --- |
| Before staging COMMIT / rollback / fixture backend death | No new batch/receipt | Retry current fenced operation, without assignment effect. |
| COMMIT acknowledgment lost | One whole scheduled identity may exist | Query scoped replay or retry same request/hash/fence; never choose another A. |
| Worker death after scheduling | Complete committed batch | No precise-A worker callback needed; primary member admission/observation uses the same A/E. |
| COMMIT stalls past A | Batch initially unavailable | On safe pre-stale admission, preserve A/E and explicitly accept lost availability. |
| Scheduling COMMIT crosses stale | No timely independent admission evidence | Fresh late admission fails closed; no W<A shortcut. |
| Pending veto rolls back after A | Original scheduled identity | Access may be delayed; same interval, no new epoch. |
| Restart before/crossing/after A | Durable scheduled/admitted identity | Keep original A/E; validate source/safety and stale policy. Local lab restart is not physical failover. |
| Expired/revoked/ended | Terminal lifecycle state | Never reopen from retry, worker restart or unblocking. |

Continuous disciplined server UTC is an operational assumption, not a durable
monotonic-clock proof. Unsupported wall-clock steps, failover continuity and a
durable expiration latch through every host failure are not certified by these
synthetic tests. Terminal closed states remain irreversible. No actual host clock
was changed or custom PostgreSQL binary introduced.

## Fairness boundaries

Only admitted synthetic releases enter the synthetic assignment ledger/pair
projection. Prepared/scheduled proposals do not. Real participant outcomes stay
pending and waiting/recent fields unavailable; no real user's fairness is updated.
Zero-pair observation does not fake successful per-user reconciliation.

A future phase needs approved delivery authority and unique receipt/user/round
application keys: delivered resets waiting; successful eligible-unmatched increments;
failed/cancelled/withdrawn/ineligible freezes; recent burden uses `[D-7,D)` original
Bucharest round dates. Later rounds must wait for complete prior reconciliation.
The MVP observation is not silently promoted to productive exactly-once fairness.

## Verification and limitations

Final regression command (run serially, with all local database suites enabled):

```powershell
$env:RUN_LOCAL_MATCHING_DB_TESTS='1'
$env:RUN_LOCAL_PREFERENCES_DB_TESTS='1'
node --test --test-concurrency=1 tests/*.test.mjs research/atomic-publication-lab/guards.test.mjs research/atomic-publication-lab/readiness-244.test.mjs
```

**340 tests: 336 passed, 0 failed, 4 skipped/deferred, 0 cancelled** in 499.912
seconds. This includes foundations, signup/safety provisioning, preferences/RLS,
snapshots, admission races, lifecycle SQL and its 13 independent-session races,
worker/shadow precomputation, solver/oracle/audit scenarios, frontend/auth
regressions and the lab guard/readiness unit tests. The 37 new test entries comprise
three publication unit tests, 33 database child tests and their parent.

The four explicit prior production deferrals remain: strict-D2 competing real
publishers; production crash/restart/full physical access duration; productive
fairness reconciliation; and automatic finalization of older **real** conversations.
Synthetic counterparts do not convert these deferrals into passing production tests.

Nine new genuine session races passed: competing publishers, competing claims,
Pause/Block/restriction/edit/consent before scheduling, pending veto COMMIT after A,
and pending veto ROLLBACK after A. Barriers verify actual database Lock waits.
No deadlocks or unhandled serialization failures were observed. Other tests cover
specific fixture-backend termination before COMMIT, lost acknowledgments, lease
expiry/fencing, same-identity replay, zero pairs, DST spring/autumn, exactly 86400
seconds, no early/expired access, overlap rejection, old 20:00/20:03 chats, member
privacy, whole-generation invalidation, Keep/Let go, terminal safety closure and
Pause after A before either participant first opens the chat. Missing safety,
missing provenance floor and NULL fixture email fail closed. No browser helper or
direct table access was granted.

Five isolated analogue fault tests passed, zero failed, in the versioned artifact
`research/atomic-publication-lab/results-245-2026-10-13T21-10-42.354Z-00000000-0000-4000-8000-000000000003.json`:
actual synchronous-replication COMMIT waits crossing A and crossing a shortened
stale boundary; isolated database restart before A, across A, and after admitted
activation/stale. A/E and receipt identity remain fixed. The lab was stopped,
its dedicated volume retained, and the development database was never restarted.
These experiments use the simplified lab schema and are not complete application
restart tests, physical failover tests or hosted Supabase certification.

`npx tsc -b`, lint and production build passed. Lint retains the existing unused
`privateClient` warning in `tests/rpc-security-test.mjs:43`. The build retains the
existing large-chunk warning (591.16 kB main bundle; 170.06 kB gzip) and Vite
`PLUGIN_TIMINGS` notice. No new dependencies or frontend/solver changes were made.
`git diff --check` passed; Git's existing LF/CRLF notices are not runtime failures.

### Preservation audit

The saved before/after evidence is `matching-safe-mvp-baseline.json` and
`matching-safe-mvp-preservation.json`. Sorted full-row fingerprints, not just
counts, match for every protected category:

| Existing data | Before | After | Full-row fingerprint |
| --- | ---: | ---: | --- |
| Auth users | 6 | 6 | Unchanged |
| Profiles | 6 | 6 | Unchanged |
| Dating preferences | 2 | 2 | Unchanged |
| Legal documents | 2 | 2 | Unchanged |
| Legal acceptances | 6 | 6 | Unchanged |
| Safety states | 1 | 1 | Unchanged, restrictions preserved |
| Participation | 0 | 0 | Unchanged, no enrollment |

The history epoch (1), input heads (6), immutable input versions (6) and blocks (0)
also match their initial fingerprints. All 21 audited fixture/round/operation/
conversation/assignment/receipt tables are empty after exact transactional cleanup.
The original 16 migration rows and their SQL statements have the same fingerprint;
the six additive migrations bring the ledger to 22. Private functions change from
59 to 74 as expected. This is not a claim that modified function definitions match
the old definitions.

The final read-only audit verified PostgreSQL 17.11, database identity, settings
(UTC, fsync on, synchronous_commit on, logical WAL, commit tracking off), development
container identities, mounts, networks and ports unchanged. It also verified RLS
on the three new tables, zero direct grants for browser/service/worker roles, zero
client helper EXECUTE permissions and exactly the five intended worker grants.
No matching/test Node process remains. The isolated lab is stopped with no host
ports. Git HEAD remains `7bc67683849f81254a7f6ffaba039259a3b67402`; no commit,
push, database reset, Cloud operation or deployment was performed.

### Performance, not capacity

One four-user/two-pair sample per equivalent path, with an independent small-input
oracle on cold and cached adoption, gave:

| Stage | Cold transport ms | Cached transport ms | Cold database ms | Cached database ms |
| --- | ---: | ---: | ---: | ---: |
| Proposal adoption | 2273.98 | 887.72 | Not separately measured | Not separately measured |
| Separate final revalidation sample | Not separately measured | Not separately measured | 28.042 | 24.500 |
| Private staging and scheduling | 246.53 | 258.64 | 45.594 | 44.639 |
| Backend observation/shared admission | 266.10 | 199.99 | 35.490 | 23.880 |
| Idempotent replay | 168.50 | 198.14 | 7.313 | 7.548 |

Database figures are EXPLAIN execution measurements inside rolled-back benchmark
transactions; transport includes Node/Docker overhead. Adoption includes the
complete calculation/adoption path, not only solver CPU. The suite's bounded
cached acceptance pipeline measured 1635.292 ms. These single development samples
measure the backend observation's shared authorization path; they are not end-to-end
browser or JWT member-RPC latency measurements. They
are not percentiles, memory/CPU certification or a launch capacity estimate. The
26-user synthetic ceiling and solver's unchanged 128-user hard guard remain safety
limits, not verified production capacity.

### Failures found and resolved

Initial failures are retained/reported: trigger iterator name, generated-column
comparison, CLI dynamic-import cycle and extra test JWT setup output were fixed.
The first focused suite reported 25 passing / 8 failing tests; six child failures
were an incorrect own-vote field expectation, one a stale Unblock revision, and
the parent failed accordingly. Neither is an implementation privacy change.
An intermediate full run had 331 passes, two failures and four skips: the missing
safety test used an older history clock with a later fixture input revision, and
its parent failed. Correcting that fixture clock restored the intended check.
The final source hook fixes post-A Pause before first read; provenance now explicitly
rejects a missing floor and NULL email. Fixture cleanup is atomic, including the
release registry and exact accounts; a size check rejects oversized fixture creation
before allocating accounts. All final tests passed after these changes.

Automatic review rejected a proposed broad Auth/public source hook. The implemented
alternative is private-only and checks registered pending fixture relevance before
new admission/gate work; it received approval. No new Auth/profile/preference-table
trigger was applied. An initial migration rehearsal wrapper was rejected for its
unclear transaction boundary; the explicit BEGIN/ROLLBACK rehearsal resolved it.
The final audit initially compared an in-memory undefined Docker mount name to its
JSON-omitted baseline; normalizing the JSON format fixed this audit-only mismatch.
No persistent data discrepancy was found and no unresolved approval rejection remains.

An initial lab audit overlapped temporary development fixtures and therefore
failed its whole-environment hash comparison; subsequent audits run serially.
A second lab run found the injected nonexistent synchronous standby still applied
to authorization's own writes, timing those writes out. The runner now restores
standby configuration immediately after releasing the intended scheduling writer.
The successful versioned lab run reports five passed, zero failed. These are
destructive-failure **analogues**, not proof of application-schema restart/failover.

## Production blockers and next action

- Only owner-registered, post-migration-floor synthetic accounts qualify. The real
  publisher remains absent, no automated schedule exists and no real-user enablement
  is implied by the five new worker grants.
- Hosted primary/replica, failover, clock discipline, stale-boundary admission versus
  commit acknowledgment and operational recovery assumptions need separate approval.
- Productive fairness, capacity certification, complete retention/erasure policy,
  moderation operations and future message/media authorization remain deferred.
- No new blocking privacy/correctness defect may be ignored because the synthetic
  acceptance passes. Failed checks stop publication, not a greedy fallback.

## Exactly one owner manual acceptance command

From PowerShell, use this bounded command:

```powershell
& { Set-Location -LiteralPath 'C:\Users\theli\Desktop\dating-app'; node scripts/matching-synthetic-publication.mjs --synthetic-publication acceptance }
```

It creates its own exact new fixture identities, adopts the complete validated
private proposal, schedules two pairs later than target (20:03 plus lead), rejects
early member access, checks common A/E and 86400 seconds, replays the same receipt,
tests active Pause and pending edit/Block whole-round cancellation, deletes only
its exact fixture rows and verifies the six protected accounts/source history.
Time is a **controlled private fixture clock**, not a physical day or failure-time
proof. Independent-session and restart experiments are separately recorded.

Expected: `existing_accounts:6`, `protected_fingerprints_unchanged:true`,
`synthetic_cleanup:true`, `production_release_enabled:false`,
`strict_d2_proven:false`, `mvp_synthetic_publication:true`, with the aggregate
observations above. Do not run database suites concurrently with this strict
preservation audit. A failure is not acceptance; inspect the exact registered
fixture rather than broadly deleting records.

Stop after Phase 2.4.5 and wait for owner acceptance. No production deployment,
commit, push, Phase 2.4.6 or Phase 2.5 is authorized.
