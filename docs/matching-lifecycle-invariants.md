# Phase 2.3 — Private match lifecycle invariants

Implemented locally on 2026-10-12. **No production publication, automatic matching,
scheduler, messages, media, frontend integration or Phase 2.4 is implemented.**

## Scope, inspection and compatibility

Inspected the Phase 2.0 architecture, foundation and eligibility documents, all six
preceding migrations, their functions/triggers/grants/RLS, secure signup and safety
provisioning, existing SQL fixtures, Phase 2.2 independent-session admission tests,
and matching/fairness tests and diagnostic runners. Existing signup, onboarding,
preferences, opt-in participation and solver code are unchanged.

The latest Phase 2.3 instruction supersedes the original architecture's provisional
19:55 eligibility: **an interval containing the next cutoff excludes that user**.
A Monday 20:00 release ending Tuesday 20:00 therefore excludes Tuesday at 19:55.
This is a deliberate product-rule change, not a scheduling optimization. The new
snapshot enrichment hook enforces it. Permanent Connections do not reserve any
additional temporary capacity. Historical temporary reservations remain intact.

Other differences from the original proposed schema are intentional: there are
no messages or reveal entities; all new evidence FKs use RESTRICT rather than
unapproved erasure cascades; publication evidence is explicitly synthetic-only;
and existing Phase 2.2 fairness fields remain unavailable. Existing snapshot rows
are not recomputed; a new `excluded_pair_ids` field defaults to an empty array.
Future publication must reject/revalidate old generations, not infer completeness
from that default. No production snapshot or assignment existed during migration.

## Exact migration and local application

Added `supabase/migrations/20261012220000_matching_lifecycle.sql`. Applied to
`supabase_db_dating-app` / database `postgres`, atomically with migration-ledger
version `20261012220000`, after rollback rehearsal and baseline fingerprints.
Local server: PostgreSQL 17.11. `btree_gist` 1.7 was available and is now installed
in `extensions`. No other extension, dependency, remote migration or reset was used.

The migration adds nine private tables, helpers/triggers, five authenticated RPCs,
one backend finalizer, and lifecycle enrichment of future shadow snapshots. Its
only alteration of an existing constraint extends snapshot exclusion reasons with
`active_temporary`; it adds no new interpretation of prior safety clearance.

## Tables, keys, constraints and indexes

Every table below is in `private`, owned by `postgres`, RLS enabled with no browser
policies. All direct privileges are revoked from PUBLIC, anon, authenticated and
service_role. Every INSERT/UPDATE/DELETE has a BEFORE STATEMENT admission gate.
All new foreign keys use ON DELETE RESTRICT. No view or Realtime publication is
added; `private` remains outside the Data API's exposed schemas.

| Table | Keys, references, important fields and invariants | Indexes/lifecycle |
| --- | --- | --- |
| `conversations` | UUID PK; canonical `user_low < user_high`, both Auth FKs; unique `(id,user_low,user_high)`; kind temporary/connection; state prepared/active/closed; revision; created/closed timestamps. Membership immutable. Closed state cannot reopen. | Per-member/state indexes. Same ID survives mutual Keep; closure is terminal. |
| `matching_release_receipts` | UUID PK; unique round FK; `source` CHECK permits **only `synthetic_fixture`**; finite UTC `published_at`; composite unique `(id,round_id,published_at)`. | Unique round index. No public or service creation RPC. Updates rejected. This is a test contract, not durable production confirmation. |
| `daily_matches` | UUID PK; round FK; unique conversation; composite canonical-pair FK to conversation; attempt 1..2; unique `(pair,attempt)` and `(id,round_id)`; optional composite release FK including round/time; generated UTC expiry; prepared/open/kept/closed/safety_closed; resolution timestamp. | Round and `(state,expires_at)` indexes. New rows require prepared conversations and prepared/open initial state as appropriate. Pair attempts sequential for released evidence. Assignment identity/times immutable; terminal resolution immutable. |
| `match_participants` | PK `(match_id,user_id)`; Auth FK and composite match/round FK; UNIQUE `(round_id,user_id)`; nullable `active_during tstzrange`. Trigger enforces canonical membership, correct round and exact interval. Deferred constraint trigger requires exactly two members. | Per-user/match index; GiST exclusion `(user_id WITH =, active_during WITH &&)` using `extensions.gist_uuid_ops`. Unreleased rows have NULL interval. Published intervals persist after closure/Keep. |
| `match_votes` | PK `(match_id,user_id)` with composite participant FK; keep/let_go; positive revision; admitted timestamp. Trigger validates open release, timestamp inside interval and revision progression. | PK supports finalizer and own-vote lookup. Only RPC supplies real admission time; no direct client writes. Final choices retained privately, never exposed to peers. |
| `connections` | UUID PK; unique origin match FK; unique conversation with canonical composite FK; UNIQUE canonical pair across **all** states; active/closed/safety_closed; created/closed timestamps. Insert requires expired, open released match, two Keep votes and clear pair safety. | Reverse-member index plus pair uniqueness. Closed cannot reopen; historical pair excludes later assignment. |
| `published_assignments` | Match PK/FK, release FK, round FK and original local round date, canonical pair, attempt, publication and expiry. Inserted by released-assignment trigger in same transaction. No private vote data. | Round index and unique `(pair,attempt)`. UPDATE denied. Owner-only synthetic cleanup is permitted; normal APIs cannot edit/delete evidence. |
| `pair_history` | Canonical pair PK/Auth FKs; count 1..2; last assignment FK to ledger; last actual fixture publication and expiry. | Reverse-member index. Transactional projection of ledger, not an independent publication source. Unreleased rows do not update it. |
| `lifecycle_receipts` | PK `(actor_id,operation,request_id)`; actor Auth FK; operation vote/end_connection; canonical request hash; own result JSON. | PK is actor-scoped lookup. Retained original response under retry, including after relationship closure. No operational logging of receipt content. |

Constraints reserve half-open `[published_at,expires_at)` intervals. Adjacent
intervals may touch; overlapping intervals for a user cannot commit, even after
the earlier match closes. There is no `active=true` uniqueness shortcut or
time-dependent partial index. Prepared assignments still reserve the user's
one-assignment-per-round slot. No replacement is made after early safety closure.

Database owner powers are a trusted administrative boundary, not a client API.
Owner fixture cleanup explicitly deletes only generated synthetic IDs in FK order.
There is no normal deletion RPC, automatic purge, or permission for a browser to
perform that cleanup. Immutable here means immutable through supported operations
and UPDATE guards, not tamper-proof against the PostgreSQL owner.

## Role and API authorization

| Boundary | anon | authenticated | service_role | database owner |
| --- | --- | --- | --- | --- |
| Direct lifecycle tables | Denied | Denied | Denied, despite RLS bypass | Trusted fixture/admin SQL |
| `set_match_vote(uuid,text,bigint,uuid)` | Denied | Own authorized active match | No EXECUTE grant | Testing only with actual authenticated role |
| `get_my_match_vote(uuid)` | Denied | Own current vote during active temporary interval | No EXECUTE grant | Trusted inspection |
| `get_lifecycle_receipt(text,uuid)` | Denied | Own prior acknowledgment | No EXECUTE grant | Trusted inspection |
| `get_conversation_summary(uuid)` | Denied | Authorized member, currently accessible relationship | No EXECUTE grant | Trusted inspection |
| `end_connection(uuid,boolean,uuid)` | Denied | Active member, confirmation exactly true | No EXECUTE grant | Trusted inspection |
| `private.lifecycle_finalize(uuid)` | Denied | Denied | Granted, backend guard required | Granted, backend guard required |
| Other lifecycle helpers, clock, creation/release | Denied | Denied | Denied | Trusted implementation/fixtures only |

Security-definer functions have an empty search path and qualified application
objects; all new functions explicitly revoke default PUBLIC EXECUTE. User identity
comes from existing `matching_verified_user()` (Supabase-verified JWT identity,
confirmed nonanonymous Auth account, not deleted/banned), never a caller user ID.
Each relationship read/write checks membership, active conversation, release,
time, both safety rows and both directions of Block. Missing safety fails closed.

The safe summary contains only conversation ID, kind, optional Connection ID and
temporary expiry. It reveals no peer ID, email, date of birth, name, preferences,
votes, vote revisions/timestamps or clues. Own durable receipts remain readable
after closure; they acknowledge only the caller's own request, not a peer's choice.
Unknown/nonmember/closed relationship operations use neutral unavailable errors.
No access is granted by possession of an old conversation ID.

## Clock semantics, vote linearization and finalization

UTC publication time and expiry are authoritative. The generated expiry expression
adds 24 hours to the **UTC timestamp without time zone**, then converts back to UTC.
It is independent of the session TimeZone and of Bucharest DST. Exactly 86,400
elapsed seconds pass, including spring and autumn transitions. A 20:03 publication
expires after 24 elapsed hours; its next local wall-clock hour can differ on DST.

`lifecycle_now()` calls `clock_timestamp()`. There is no timestamp argument or
browser-configurable clock. Rollback SQL tests temporarily replace this private
function within their transaction; independent-session races use the real clock.
After tests the deployed function was checked to still call `clock_timestamp()`.

Vote transaction: authenticate; acquire global gate; validate request and look up
own idempotency receipt; lock conversation then match; authorize; lock own existing
vote; **sample clock after those locks**; require sampled time strictly less than
expiry; check expected revision (absent vote = 0); insert/update and persist receipt
atomically. No request-arrival, transaction-start `now()` or statement-start clock
is used. Revision conflict is SQLSTATE 40001. A new stale request must reload and
obtain a fresh intentional decision/key, not silently overwrite a newer vote.

An exact retry returns its original receipt before re-admission, even after expiry
or closure, without casting another vote. Reusing a key with different match,
choice or expected revision is rejected (22023). Keys are isolated per actor and
operation; peers cannot retrieve each other's receipts.

Finalizer: backend authorization; same gate; conversation then match locks; sample
clock; reject unreleased/not-yet-expired matches; return recorded terminal state
on retry. It sees the latest committed votes because it waits behind admitted vote
transactions. Two Keep votes with a safe active pair create exactly one Connection,
change the **same** conversation to kind connection, and mark assignment kept in
one transaction. Otherwise close conversation and mark closed. Missing votes are
not consent. Failure/rollback cannot leave a partial Connection. A delayed job does
not extend the voting deadline. There is no scheduled finalizer in this phase.

Before finalization completes, an expired temporary conversation is already
inaccessible. This can briefly include a future mutual-Keep conversation while its
outcome is pending; no peer vote hint is returned. Finalization restores access
only as an active Connection. The other outcomes remain inaccessible permanently.

## End Connection, Block and safety

End requires active membership and explicit `p_confirm=true`. It closes both the
Connection and conversation atomically, writes an own durable receipt, and returns
neutral `{"closed":true}`. It does not create a Block or send a notification. Exact
retry succeeds from the receipt; fresh attempts cannot reopen anything.

Existing privileged safety updates and authenticated Block RPCs retain their
authorization and revision contracts. Added AFTER triggers on safety state,
active block changes and Auth updates close affected conversations in deterministic
ID order, mark open/prepared assignments safety_closed, and close active Connections.
Deleting a safety row also revokes access. Suspended/deleting/excluded, banned,
unconfirmed, deleted and anonymous accounts cannot interact. Auth physical deletion
of retained relationship members is restricted by evidence FKs.

Unblock or administrative clearance does not reverse closure. Accepted receipts
remain acknowledgments, not restored permission. A permanent Connection's original
kept assignment outcome is not rewritten when its Connection is later safety-closed.
Future message/identity/media APIs must reuse this authoritative authorization
boundary on every request, including signed-media access; frontend hiding is not
authorization. No photo consent/access is created here.

## Lock protocol and genuine race evidence

The existing small-pool protocol uses the **exclusive** transaction advisory gate
`pg_advisory_xact_lock(2101,1)` and READ COMMITTED. All lifecycle writes take it in
BEFORE STATEMENT triggers, before row locks. Member APIs also acquire it explicitly
before locking. Existing Auth/profile/preference/participation/safety/block writes
already take the same gate. Snapshot and lifecycle work therefore serialize.

Within lifecycle RPCs: gate → conversation → daily match → own vote / Connection /
receipt. No round or participation rows need locking for voting/finalization. Owner
fixture insertion creates round before conversation/match. Safety source triggers
can close relationships before the existing safety setter finishes its participation
update: this is the existing fully serialized, reentrant-gate model, not a new shared
gate protocol. It is safe because all competing protected mutations acquire that
exclusive gate before any source row lock. Do not relax it to shared/per-round
gates without redesigning **all** source trigger and publisher lock ordering.

`tests/matching-lifecycle-races.test.mjs` uses independent Docker/psql sessions,
committed random synthetic fixtures, bounded 8-second lock waits and 12-second
statements. The holder signals readiness only after its real operation, then holds
the transaction while a second session enters. All fixtures are removed by exact
generated IDs in `finally`, with zero-user cleanup assertions.

| Race | Observed result |
| --- | --- |
| Two first votes from same user | First commits; second rejects stale revision 40001 |
| Competing Keep → Let go / Keep changes | Let go revision 2 preserved; stale writer rejected |
| Last admitted Keep held across expiry vs finalizer | Vote commits; finalizer waits and creates Connection |
| Request waits at gate until after deadline | Vote rejected 42501 despite earlier arrival |
| Two finalizers | Both return kept; one Connection exists |
| Lost response and concurrent identical retry | Both succeed; vote remains revision 1 |
| Block vs waiting vote | Block commits; vote denied |
| Block vs finalizer | Terminal safety_closed; no active Connection |
| Finalizer vs waiting Block (reverse order) | Kept assignment preserved; Connection safety_closed and conversation closed |
| End vs peer summary | End commits; peer read denied |
| Overlapping future reservations | First commits; second fails exclusion 23P01 |
| Adjacent reservations | Both commit |
| Safety restriction vs vote | Restriction closes relationship; vote denied |

All 13 races passed with no deadlock (40P01), unexpected lock timeout (55P03), or
statement timeout (57014). These are bounded deterministic interleavings, not a
production load/availability proof. Prior Phase 2.2 multi-session tests also passed.

## D2 release boundary, assignment history and deferred work

**Production release is structurally unsupported.** Receipt source accepts only
`synthetic_fixture`; there is no per-match activation RPC, worker grant, all-round
publisher, release confirmation or automatic job. Prepared assignments have no
release/time/ledger/interval and are invisible. They cannot be updated into released
assignments with current guards. Phase 2.4 must design that transition rather than
using owner fixture insertion as a production shortcut.

Synthetic fixtures intentionally permit arbitrary past/future publication instants
and round dates so real-time race and DST tests do not require a daily wait. They
do not set `matching_rounds.published_at`, complete a productive round, enforce a
real 20:00–22:00 release window, or claim actual commit visibility at their stored
timestamp. `published_at` alone cannot prove D2. Real whole-round atomic visibility,
durable confirmation across crash/restart/commit stall, and preservation of the
full conversation duration remain blocking Phase 2.4 proof obligations. Never
substitute transaction-start time or a fixture receipt for confirmed visibility.

The assignment insert trigger writes participant reservations, synthetic ledger
evidence, pair history and conversation activation atomically. Rollback consumes no
pair attempt. Unreleased rows never enter ledger/history. Original Bucharest round
date stays separate from UTC publication/expiry. Future real reconciliation must
filter/forbid synthetic evidence and require a proven production release protocol.

New shadow snapshots gain active-at-cutoff exclusion and an ordered set of prior
pair/Connection IDs. They continue to have NULL waiting/recent counters, pending
outcomes and `publication_ledger_unavailable`. There is no exactly-once productive
round reconciliation or complete fairness persistence. Prepared pairs do not enter
history. Failed, withdrawn, ineligible and successful-unmatched cases must remain
distinct when that reconciliation is implemented.

Second Chance is **not implemented**. Attempt 1..2, pair uniqueness, sequential
released count and last expiry provide future evidence. Fresh-first matching,
remaining unmatched pool, explicit permission of both users and 30×24-hour cooldown
must be enforced by a future approved publisher/solver adapter. No automatic third
attempt is representable. Historical Connections exclude the pair even if closed.
The solver and its lexicographic priorities and 128-user guard are unchanged.

## Recovery and retention boundaries

| Failure | Persistent state / recovery |
| --- | --- |
| Vote connection lost before commit | Nothing accepted; retry same key, then inspect own receipt |
| Response lost after commit | Original durable result returned, no new revision |
| Finalizer crashes or transaction cancelled | Transaction rolls back; retry after deadline |
| Finalization response lost | Terminal assignment state returned; unique Connection unchanged |
| Safety closure fails | Whole source safety/block transaction rolls back; caller must retry; no success claimed |
| Overlap/duplicate/invalid fixture | Whole statement/transaction fails; no partial published round claimed |
| Job never runs | Voting/access still expire; operational finalization remains manual/backend-only |
| Production release requested | No supported code path; wait for D2 design/proof and Phase 2.4 approval |

No retention duration, purge schedule, irreversible erasure cascade or content
storage is invented. All new evidence is retained and private. RESTRICT means the
future account-erasure workflow must resolve retained relationships/evidence before
deleting Auth; current frontend must not promise immediate physical erasure.
Database-owner synthetic cleanup is not an approved real-account erasure policy.
No messages, photographs, tokens or private votes are written to operational logs.
Existing sanitized event helpers remain available, but no monitoring job is added.

## Automated verification and existing-data preservation

Full command (PowerShell, local Docker available):

```powershell
$env:RUN_LOCAL_MATCHING_DB_TESTS='1'
$env:RUN_LOCAL_PREFERENCES_DB_TESTS='1'
node --test --test-concurrency=1 tests/*.test.mjs
npx tsc -b --pretty false
npm run lint
npm run build
npm run matching:demo
npm run matching:scenarios
npm run matching:scalable
```

**228 passed, 0 failed, 0 skipped, 0 cancelled.** Includes previous 213 tests and
the lifecycle SQL wrapper plus 13 race subtests and their parent. SQL assertions
inside a wrapper are not misreported as separate Node tests. All prior database,
signup/auth/recovery/onboarding/preferences and solver regression tests passed.
DST fixtures cover January, July, March 27→28 and October 30→31, 2027, at 20:03
Bucharest, asserting 86,400 seconds and before/exact/after deadline behavior.

TypeScript passed. Lint exited 0 with the existing unused `privateClient` warning
in `tests/rpc-security-test.mjs:43`. Production build passed with the existing
591.16 kB JS bundle warning and plugin timing advisory. All three matching demos
passed; only their existing small fixtures ran, not a population benchmark.

Aggregate full-row fingerprints were captured before migration and compared after
the full suite. No account contents or credentials were printed:

| Entity | Count | Baseline and final fingerprint |
| --- | --- | --- |
| Profiles | 6 | `cecba200c3f6ff475a985c6c87e7cb9f` unchanged |
| Dating preferences | 2 | `22306a2875eb1a6d41ecf0e9d5b7e8eb` unchanged |
| Legal documents | 2 | `7e46d39046c547bf5a9353c59495b13f` unchanged |
| Legal acceptances | 6 | `cb4aa9bb4fa2d5484602eabda30964db` unchanged |
| Safety state | 1 | `71cc1399e0f3c435cd8563248ada9e15` unchanged |
| Participation | 0 | `d41d8cd98f00b204e9800998ecf8427e` unchanged |
| Auth users | 6 | `fa583ec17dea525e1b8fc576ffdd90e1` → `825e92e2bedbf596b0d53548f9a1a663` |

The Auth aggregate is **not byte-identical**. Aggregate audit inspection found one
token refresh and one token revocation during the observation period, with one
recently updated Auth row and no recent sign-in. This is consistent with background
session refresh; without a per-field baseline it is not proof of the exact changed
columns. The migration does not update Auth rows, and new tests mutate only their
generated synthetic accounts. No attempt was made to restore session fields or
overwrite an existing account. Input history remains six versions, and all other
fingerprints above match. This limitation is reported rather than claiming a fully
unchanged Auth fingerprint.

Final counts: zero rounds, conversations, daily matches, release receipts,
Connections, published assignments and lifecycle receipts. Race fixtures explicitly
verified zero remaining generated Auth IDs. SQL fixtures use BEGIN/ROLLBACK.

Draft bugs corrected before application: parenthesized CASE expressions required
by PL/pgSQL parsing; omitted generated expiry from BEFORE UPDATE immutability
comparison; explicit trigger-record field branching; existing-vote UPDATE rather
than INSERT/ON CONFLICT to enforce separate initial/subsequent revision checks.

## One manual acceptance test: mutual Keep → Connection → End (rollback)

Open **http://127.0.0.1:54323**, select SQL Editor → New query, retain the local
`postgres` role, and execute this **entire script once**. It creates only two random
synthetic adult accounts through existing signup triggers. Member calls explicitly
switch to `authenticated`; the owner cannot accidentally stand in for that role.
The owner-only test clock replacement is transactional and disappears on rollback.
Run this while no other local database task is running; it briefly holds the global
gate. Expected result is `manual_lifecycle_passed = true`, followed by ROLLBACK.
This exact documented SQL was executed locally and returned true, then rolled back.
If an error interrupts execution, run `ROLLBACK;` before doing anything else.

```sql
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(2101,1);
CREATE TEMP TABLE manual_lifecycle AS SELECT
 gen_random_uuid() AS a, gen_random_uuid() AS b,
 gen_random_uuid() AS round_id, gen_random_uuid() AS conversation_id,
 gen_random_uuid() AS match_id, gen_random_uuid() AS release_id,
 clock_timestamp() AS publication;
SELECT set_config('test.manual_clock',publication::text,true) FROM manual_lifecycle;
CREATE OR REPLACE FUNCTION private.lifecycle_now() RETURNS timestamptz
LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT current_setting('test.manual_clock')::timestamptz
$$;
INSERT INTO auth.users(id,email,email_confirmed_at,is_anonymous,raw_user_meta_data)
SELECT u,u::text||'@manual-lifecycle.invalid',clock_timestamp(),false,
 jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,
 'terms_accepted',true,'terms_version',(SELECT version FROM public.legal_documents
 WHERE document_type='terms' AND is_active))
FROM manual_lifecycle f CROSS JOIN LATERAL unnest(ARRAY[f.a,f.b]) u;
INSERT INTO private.matching_rounds(id,round_date,policy_version)
SELECT f.round_id,(SELECT coalesce(max(round_date),'2300-01-01'::date)+1
 FROM private.matching_rounds),'phase-2.3-manual-synthetic' FROM manual_lifecycle f;
INSERT INTO private.conversations(id,user_low,user_high)
SELECT conversation_id,least(a,b),greatest(a,b) FROM manual_lifecycle;
INSERT INTO private.matching_release_receipts
SELECT release_id,round_id,'synthetic_fixture',publication FROM manual_lifecycle;
INSERT INTO private.daily_matches(id,round_id,conversation_id,user_low,user_high,
 release_id,published_at,state)
SELECT match_id,round_id,conversation_id,least(a,b),greatest(a,b),release_id,
 publication,'open' FROM manual_lifecycle;
SELECT set_config('test.manual_match',match_id::text,true),
 set_config('test.manual_conversation',conversation_id::text,true),
 set_config('test.manual_a',a::text,true),set_config('test.manual_b',b::text,true)
FROM manual_lifecycle;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',
 current_setting('test.manual_a'),'role','authenticated')::text,true);
SET LOCAL ROLE authenticated;
SELECT public.set_match_vote(current_setting('test.manual_match')::uuid,
 'keep',0,gen_random_uuid());
RESET ROLE;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',
 current_setting('test.manual_b'),'role','authenticated')::text,true);
SET LOCAL ROLE authenticated;
SELECT public.get_my_match_vote(current_setting('test.manual_match')::uuid);
-- Above: own choice NULL and revision 0, never participant A's Keep.
SELECT public.set_match_vote(current_setting('test.manual_match')::uuid,
 'keep',0,gen_random_uuid());
RESET ROLE;
SELECT set_config('test.manual_clock',expires_at::text,true)
FROM private.daily_matches WHERE id=current_setting('test.manual_match')::uuid;
SET LOCAL ROLE service_role;
SELECT private.lifecycle_finalize(current_setting('test.manual_match')::uuid);
-- Above: kept; one Connection, same conversation identity.
RESET ROLE;
SELECT set_config('test.manual_connection',id::text,true) FROM private.connections
WHERE origin_match_id=current_setting('test.manual_match')::uuid;
SET LOCAL ROLE authenticated;
SELECT public.get_conversation_summary(current_setting('test.manual_conversation')::uuid);
SELECT public.end_connection(current_setting('test.manual_connection')::uuid,
 true,gen_random_uuid());
DO $$ BEGIN
 BEGIN
  PERFORM public.get_conversation_summary(current_setting('test.manual_conversation')::uuid);
  RAISE EXCEPTION 'Closed relationship unexpectedly readable';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
SELECT c.state='closed' AND cn.state='closed' AND m.state='kept'
 AND c.id=cn.conversation_id AND m.conversation_id=c.id
 AND extract(epoch FROM m.expires_at-m.published_at)=86400
 AS manual_lifecycle_passed
FROM manual_lifecycle f JOIN private.daily_matches m ON m.id=f.match_id
JOIN private.conversations c ON c.id=m.conversation_id
JOIN private.connections cn ON cn.origin_match_id=m.id;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
```

Stop at Phase 2.3. D2 production release proof, productive fairness reconciliation,
retention/erasure approval and any Phase 2.4 implementation remain separate work.

## Implementation update — 2026-10-13, Phase 2.4.2

The historical strict-cutoff rule described above was superseded by the owner's
Phase 2.4/2.4.2 provisional-target contract. New frozen snapshots now explicitly
permit an otherwise eligible prior 20:00 expiry and exclude a prior 20:03 expiry.
The adapter respects those flags without reviving old exclusions. Finalization
is still required at the actual due deadline, and full UTC interval overlap,
Keep/Connection exclusion, immediate safety revocation and private voting remain
unchanged. See [matching-shadow-precomputation.md](matching-shadow-precomputation.md).
Production release remains blocked; cached proposals are never lifecycle records.
