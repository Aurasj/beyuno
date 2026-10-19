# Phase 2.0 — Supabase matching backend architecture

**Status: design for approval, not an implementation specification approved for deployment.**
Prepared 2026-10-12. This document creates no database objects or services. All
new entity/function names below are proposals. Confirmed product rules remain
binding; choices labelled D1–D12 require approval in section 15.

> **Phase 4.1/4.2 forward update, 2026-10-19:** The owner approved automatic
> participation after onboarding and explicit gender preferences for newly
> admitted beta accounts, with Pause/Resume retained. Defaults for NEW preference
> selections are 18–99 and “Open to all” (the existing `figuring_out` value).
> No legacy account is automatically admitted, enrolled, or assigned zero history.
> Disclosure enrollment remains an independent eligibility requirement, and
> photographs still require bilateral conversation-specific approval. Bounded
> automation preparation does not activate a scheduler or production publication.
> See [the Phase 4.1/4.2 report](beyuno-phase-4-1-4-2-report.md) for verification,
> deployment blockers and the still-sealed production boundary. Earlier explicit
> Start-only statements below describe the historical foundation contract.

> **Phase 4.0 update, 2026-10-16:** The owner approved a serialized operational
> admission deadline, replacing the strict 22:00 first-visibility requirement.
> Fresh admission must occur after the publication locks and strictly before
> 22:00 Bucharest; an admitted transaction can exceptionally commit afterward.
> Atomic visibility is proved separately from admission time. Fixed next-day
> 20:00 expiration remains authoritative. The new release-origin contract and
> durable multi-day fairness are tested only with fresh registered synthetic
> accounts. Production is sealed disabled, with no scheduler or activation API.
> See [matching-operational-publication.md](matching-operational-publication.md)
> for implementation, evidence, limitations and prerequisites for later work.

> **Phase 2.4.6 update, 2026-10-14:** The owner superseded the elapsed-24-hour
> requirement for new rounds: one common E is 20:00 Europe/Bucharest on the next
> local calendar day, independent of actual A. Legacy records keep their immutable
> elapsed deadlines; new fixed-policy synthetic records use a versioned policy.
> Atomicity, cutoff, safety and nonoverlap remain mandatory. Production is disabled;
> stale admission COMMIT visibility remains unproven. See
> [matching-rolling-expiry-eligibility.md](matching-rolling-expiry-eligibility.md).
> Earlier duration proposals/evidence are historical, not rewritten approval.

> **Phase 2.4.5 update, 2026-10-14:** The owner approved an MVP scheduled-window
> timing contract that explicitly tolerates exceptional initial availability loss
> after a common future A, while keeping E=A+86400 UTC seconds, atomic whole-round
> admission and immediate safety revocation. Strict physical-visibility D2 remains
> unproven. Only newly created, owner-registered local synthetic fixtures have a
> publication path; no real-user publisher, productive fairness or scheduler exists.
> See [matching-safe-mvp-publication.md](matching-safe-mvp-publication.md) for actual
> schema, boundaries, tests and production blockers. Earlier timing proposals and
> research findings below remain historical; they are not deployment approval.

> **Phase 2.1 update, 2026-10-12:** The original Phase 2.0 text below is a
> historical design proposal. Product decisions subsequently approved: D1 strict
> 24 elapsed hours from actual publication; D2 whole-round atomic publication;
> D3 recovery through 22:00 Bucharest; D4 explicit enrollment with independent
> disclosed default-ON second chances; D5 compatibility edits withdraw pending
> eligibility, noncompatibility edits do not; D6 successful eligible-unmatched
> rounds alone increase waiting; D7 accepted genuine text, existing milestones,
> no AI quality scoring, revocable photo consent; D8 new-first then leftover
> rematches, 30 elapsed days from expiry and at most one second chance; D9 closed
> temporary chats disappear, unilateral Connection termination without reopening;
> D10 limited secure retention in principle; D11 controlled beta/fail whole round
> above verified capacity, no truncation; D12 email alerts with section 12 thresholds.
> Exact retention/erasure, release-confirmation mechanics, verified capacity,
> provider and remaining content/abuse details are still unresolved. The proposed
> five-second release protocol is **not** approved or implemented.
>
> Local Phase 2.1 is now implemented: seven private foundation tables, self-service
> participation/block RPCs, safety and sanitized event helpers, deterministic time
> helpers and revision markers. Actual schema, grants, tested behavior and deferred
> dependencies are in [matching-database-foundations.md](matching-database-foundations.md).
> Table/function names below remain proposals where they differ from that document.
> No snapshots, worker, matches, chat or release coordinator exist. Section 16
> describes the original documentation-only delivery, not this later local work.

> **Phase 2.2 update:** Local immutable input history, per-round consent and
> shadow-only eligibility snapshots are implemented; see
> [matching-eligibility-snapshots.md](matching-eligibility-snapshots.md) for actual
> schema, lock order and limitations. Fairness remains synthetic/null in real
> snapshots until a confirmed-publication ledger exists. No worker, publisher,
> temporary conversation lifecycle or final-release coordinator is implemented.

## 1. Repository baseline and deployment boundary

> **Phase 2.4 update:** A local synthetic-only shadow worker now exports versioned
> inputs, executes the unchanged solver outside transactions, fences private proposals
> and revalidates whole generations. See [matching-worker-publication.md](matching-worker-publication.md).
> The latest approved task restores provisional cutoff eligibility for intervals
> ending by 20:00, superseding Phase 2.3's strict-cutoff interpretation. Production
> D2 release and real fairness reconciliation remain blocked by the documented
> timestamp/commit/visibility proof gap; there is no live publisher or scheduler.

> **Phase 2.3 update:** Local private lifecycle tables, authenticated private votes,
> guarded expiration, Connections and safety closure now exist; see
> [matching-lifecycle-invariants.md](matching-lifecycle-invariants.md) for the exact
> implementation and tests. Production D2 release remains blocked; only explicitly
> synthetic fixtures can supply release evidence. The latest approved Phase 2.3
> rule supersedes the original provisional 19:55 model below: a temporary interval
> active at cutoff excludes its participant from that round, even if it expires
> at 20:00. Historical descriptions below are not proof of implemented publication.

Inspected the three local migrations, seed/config, authentication/destination
resolution, signup, onboarding/profile/preferences services, matching source,
scenario/oracle tests and developer runners, and the matching technical review,
scalable/prototype/recent-history/scenario notes. Also reviewed onboarding,
preferences and password-recovery notes. SQL snippets are developer diagnostics,
not additional migrations; they were not executed. No user records or environment
secrets were read. No local database or Cloud schema was queried.

### Existing schema: use these names and values

| Existing entity | Actual fields and constraints | Actual access/lifecycle |
| --- | --- | --- |
| `public.profiles` | `id uuid` PK/FK `auth.users(id) ON DELETE CASCADE`; nullable `first_name`, `birth_date date`, `gender`, `gender_custom`, `city`, `bio`; `onboarding_completed_at timestamptz`; nonnull `created_at`, `updated_at`. Trimmed first name 1–50, city 1–100; bio <=500 characters. `gender_custom` is required (trimmed 1–100) only for `self_describe`, otherwise NULL. | RLS SELECT/UPDATE only own `id=auth.uid()`. Final migration grants UPDATE only `first_name, gender, gender_custom, city, bio`; birth date and completion are not client-editable. SELECT is own-row, not a public profile directory. |
| `public.dating_preferences` | `user_id uuid` PK/FK auth user, cascade delete; nonnull `preferred_genders text[]`, `min_age integer`, `max_age integer`, `relationship_intention text`, timestamps. Unique, non-null, one-dimensional 1-based gender array of 1–5 supported values; inclusive ages 18..120 and min<=max. | Own-row SELECT, column-limited INSERT/UPDATE, no client DELETE; private trigger maintains `updated_at`. A valid row means configured; no completion boolean exists. |
| `public.legal_documents` | UUID `id`, `document_type` in `terms,privacy`, `version`, `is_active`, `created_at`; unique `(document_type,version)` and `(id,document_type)`; at most one active document per type by partial unique index. | RLS; no anon/authenticated access. `supabase_auth_admin` can SELECT under its policy. |
| `public.legal_acceptances` | UUID `id`, auth `user_id` cascade delete, `document_id`, `document_type='terms'`, `accepted_at`; composite FK to legal document; unique `(user_id,document_id)`. | RLS; no client access. Records Terms acceptance only, **not a Privacy checkbox acceptance**. |

Stored genders are TEXT checks, not PostgreSQL enums:
`man`, `woman`, `non_binary`, `self_describe`, `prefer_not_to_say`.
Intentions are TEXT checks: `long_term`, `casual`, `figuring_out`.
Reuse exactly; custom gender text is never inferred as a category. No existing
participation, suspension, match, chat, vote, Connection, clue or photo table exists.

Migration order and responsibilities:

1. `20261008182248_create_profiles.sql`: profile table/RLS, update validation,
   initial signup trigger, `private.finish_onboarding()` and no-argument public
   `complete_onboarding()` wrapper. Completion requires first name, birth date,
   gender and city and an adult birthday; repeated completion is idempotent.
2. `20261008202715_secure_signup.sql`: narrows profile update grants, legal tables,
   `private.check_signup_age(jsonb)` Auth hook, replacement signup trigger that
   creates birth-date-bearing profile and acceptance together. The hook validates
   birthday, boolean `age_confirmed`, boolean `terms_accepted`, active `terms_version`.
   Trigger rechecks these facts. Functions use empty search paths and explicit
   grants. Preserve the Auth hook role and function permissions.
3. `20261011160000_create_dating_preferences.sql`: permanent preferences and own-row
   policies. Repository notes report local application only, not Cloud deployment.

The profile grant sequence revokes table UPDATE before granting the five allowed
columns; PostgreSQL also revokes corresponding column grants in that operation.
Future migration tests must verify effective privileges, not merely SQL comments.
[PostgreSQL REVOKE semantics](https://www.postgresql.org/docs/17/sql-revoke.html).

`seed.sql` inserts active `terms/dev-0.1` and `privacy/dev-0.1`, explicitly local
development placeholders. Signup sends `birth_date`, `age_confirmed`,
`terms_accepted`, `terms_version='dev-0.1'` and refuses endpoints other than
`http://127.0.0.1:55321`. Privacy is a notice link. Do not remove that restriction
or seed development acceptances into Cloud. Production legal text/versioning,
registration enablement and deployment reconciliation are separate approvals.
Future matching eligibility uses authoritative profile/Auth records, never mutable
raw user metadata as current age, consent or administrator authority.

Auth uses implicit sessions, centralized AuthProvider/AuthResolution, verified
`getUser()` and `email_confirmed_at` before profile destination lookup. Protected
routes are navigation controls; RLS protects data. Onboarding writes five fields,
then calls `complete_onboarding()`. Preferences remain independent of onboarding.
Recovery UI state is not a backend authorization claim. Leave all these workflows
unchanged in this phase.

Local config is PostgreSQL 17, exposed schemas `public,graphql_public`, API row
limit 1000, private schema unexposed, email confirmation on, local Auth hook enabled,
private Storage capability available but no configured photo bucket. None of this
proves a Cloud project has the same schema, extensions, grants, hooks or settings.

## 2. Recommended system boundary

Keep PostgreSQL authoritative for eligibility, deadlines, votes, overlap exclusion,
publication, access and fairness history. Run the existing pure TypeScript solver
in a small separately scheduled Node worker, in the same region as the database.
Use short privileged database functions for transitions and an isolated process
for CPU-bound solving. Never hold a database transaction while the solver runs.
Cloudflare Pages serves the existing frontend with publishable credentials only.

```mermaid
flowchart LR
  UI[React on Pages] --> API[Authenticated narrow RPCs / media gateway]
  API --> DB[(PostgreSQL private state + RLS)]
  Clock[Periodic due-work trigger] --> Jobs[Durable operations + lease]
  Jobs --> Worker[Node worker / isolated solver]
  Worker --> DB
  DB --> Notice[Sanitized round status / invalidation notice]
  Notice --> UI
  API --> Media[Private Storage]
```

The worker receives opaque stable UUIDs, computed integer ages, exact category
preferences and needed history. It does not need names, birthdays, city, bio,
messages, legal payloads or photograph paths. Its database role can invoke only
snapshot/claim/result/publication functions, not arbitrary profile or vote queries.
Separate media and lifecycle function privileges from solver privileges. Do not
give a general service-role key to browsers or put secrets in `VITE_*` variables.

## 3. Time model and daily eligibility

Store all instants as `timestamptz` and exchange UTC ISO timestamps. Use
`Europe/Bucharest` to derive the date and schedule; never hardcode UTC+2/+3 or add
24 hours to obtain tomorrow's local cutoff. Round date is a SQL `date`, not an
instant. Precompute each day's UTC cutoff and intended publication from local
19:55 and 20:00, record timezone and policy version, and do not recompute already
published deadlines when timezone data changes.

| Field | Meaning |
| --- | --- |
| `round_date` | Local Bucharest matching day, unique for the single global pool |
| `cutoff_at` | That date at 19:55 converted to UTC; no new entrants afterward |
| `planned_publish_at` | That date at 20:00 converted to UTC |
| `published_at` | Server-controlled effective release instant of a committed publication |
| `vote_deadline_at` | Exclusive upper bound for accepting new vote revisions |
| `temporary_expires_at` | Exclusive upper bound for temporary message admission |
| `resolved_at` | When final votes/outcome were durably resolved, possibly later |
| `completed_at` | Round assignment/fairness transaction completion marker, not conversation expiration |

**D1 recommendation:** use 24 elapsed hours from effective publication for both
normal and delayed matches: deadlines = `published_at + interval '24 hours'`,
computed independently of session timezone (not calendar `interval '1 day'`).
Thus normal Saturday 20:00 expires Sunday 21:00 across spring-forward and Sunday
19:00 across fall-back. Spring participants skip Sunday if still active at 20:00;
fall participants have a one-hour gap. A local 20:00-to-20:00 alternative yields
23/25 elapsed hours, conflicting with a uniform minimum-24-hour promise in spring.
An alternative `max(24h, next local 20:00)` preserves the minimum but gives 25h
in fall. Approve one explicit rule before lifecycle code; never mix normal local
calendar expiry with strict late-only elapsed semantics silently.

`[published_at, temporary_expires_at)` and `[published_at,vote_deadline_at)` are
half-open. At equality, new messages/votes are rejected even if the sweeper is
down. Permanent Connections do not consume a temporary-match slot.

Publication timestamp accuracy needs an explicit commit boundary. A timestamp
sampled early in a transaction shortens the visible period by its commit delay.
Propose an atomic **scheduled release**: after validation choose server time plus
a short activation lead (proposed 5 seconds); all new rows remain invisible and
unusable before that shared `published_at`. A deferred end-of-transaction deadline
check aborts if release is already due; a bounded short commit timeout and healthy
clock margin are release prerequisites. This is still not a mathematical guarantee
against an unbounded database commit/availability stall. If a commit becomes
observable after its intended release, a mandatory recovery gate suppresses client
exposure and atomically moves release/deadlines forward before releasing the round;
never serve a shortened conversation. Implement the gate at the API/service layer
with a durable release-confirmation flag and idempotent confirmation transaction.
All reads require confirmation **and** `clock_timestamp()>=published_at`.
Confirmation must occur before the scheduled release, or reschedule all unpublished
rows; operations must alert on repeated deferrals. D2 includes approving this release
protocol. No user-facing period begins while the round is still preparation-only.

**Release protocol acceptance gate:** a database flag alone cannot prove that its
own commit became visible before a future release instant. The API release
coordinator must independently observe the confirmation commit before that instant
and authorize the scheduled release; without that observation it must keep the
round hidden and recover it. Do not expose a direct public read RPC that bypasses
this gate. Persist a verifiable release observation/receipt for restart recovery;
never reschedule a round already exposed. Proving the coordinator's crash/restart
and commit-stall behavior is a prerequisite to D2 implementation approval. If the
deployment cannot support that contract, use a simpler database-publication-time
definition only after explicitly agreeing what commit latency means for the 24h
promise; do not claim an unresolved distributed timing guarantee has been solved.

There is also a product-visible consequence: **even a five-second release delay
means expiry five seconds after tomorrow's target**, and under the confirmed
overlap rule those participants skip tomorrow. This applies to ordinary commit
jitter, not just a 20:03 incident. The proposed activation lead deliberately favors
duration safety over daily availability. D1/D2 must approve that consequence or
define a different coherent scheduling policy; neither a grace interval nor a
shortened 23h59m55s conversation is silently authorized here. The exact Monday
20:00 example below assumes an actual 20:00 release as stated in the task.

**D3 recommendation:** mark an unpublished round stale after 2 hours past planned
publication (22:00 local for that round); stop retries and ask an operator to
cancel it. Do not roll it into tomorrow, reuse consent or backdate publication.
Threshold is proposed, not an existing rule. Always block overtaking: resolve an
older round to published/completed or cancelled before preparing the next round's
fairness inputs. A shorter/longer threshold remains a product choice.

### The 19:55 / 20:00 handoff

At cutoff, provisional eligibility ignores a temporary conversation whose fixed
expiry is <=planned publication. A conversation expiring later excludes its users
for that round even if publication later slips past that expiry; no post-cutoff
entrants are added. Eligibility also requires confirmed Auth identity, adult age,
completed onboarding, valid permanent preferences, active participation and no
authoritative safety/account restriction. Connections do not globally exclude a
person, only the already-connected pair.

| Local time | Monday match and Tuesday round behavior |
| --- | --- |
| Tuesday 19:54 | Monday's conversation is active; messages/vote revisions accepted. Participation, consent and preference changes can still enter Tuesday. |
| 19:55 | Freeze Tuesday candidate admission and round-specific preferences/consent. Monday 20:00→Tuesday 20:00 participants are provisional candidates. A Monday 20:03→Tuesday 20:03 match excludes its participants. |
| 19:59:59 | Old messages/votes may still be admitted under locks before deadline. Solver result remains a proposal. Pause/block/suspension can invalidate it. |
| 20:00 | Old temporary message/vote admission stops by timestamp. Resolve due votes under the same locks as voting. Mutual Keep creates a Connection atomically; all other outcomes close without disclosing votes. Final graph revalidation happens after this resolution. Publish only a fully validated result, using the short release protocol above. |
| 20:03 | Late Monday participants are still excluded from Tuesday; they were not cutoff-eligible. Their old match now expires and resolves. If Tuesday preparation is still delayed, show preparation; all eventual Tuesday matches get their full approved duration and keep Tuesday's round ID. |

Before publication, compare the **whole final candidate graph**, not merely selected
edges: account/participation/safety revisions, blocks, newly created Connections,
history, expiry, consent withdrawals and effective preference changes. If a vertex
or edge changed, discard the proposal, increment its input generation and solve
again over the entire surviving cutoff pool. Degrees/scarcity must also be
recomputed. Dropping a pair or patching only unmatched users can lose global
cardinality and the established fairness order. No partial success fallback.
Guarantee optimality only relative to the final accepted graph and policy version,
not the earlier cutoff graph that has since become unsafe.

## 4. Proposed normalized data model

All new base tables below live in `private` and are absent from the Data API schema
allowlist. Revoke all table/sequence privileges from `PUBLIC,anon,authenticated`;
enable RLS with no browser policies as defense in depth. Narrow public RPC wrappers
return purpose-built records. Schema invisibility alone is not authorization.
`private` currently has authenticated USAGE for onboarding; do not infer SELECT or
new function EXECUTE from that. Existing public profile/preferences policies stay
owner-only.

Conventions: UUID identifiers; all timestamps UTC; positive bounded revisions;
pair keys `(user_low,user_high)` with `user_low<user_high` in canonical UUID order;
no self-pairs. Use canonical lowercase UUID strings for solver ordering. Every FK
gets a supporting index unless covered by its PK/leading index. Outcome/history
tables have no browser mutation. Fields named status/choice below are proposed
checked text values, not claims about existing enum types.

### 4.1 Participation and input snapshots

| Entity | Keys, fields, constraints/indexes | Lifecycle, FKs/deletion, authorized access |
| --- | --- | --- |
| `matching_participation` | PK `user_id`; `enabled`, `eligible_from_round_date`, `allow_second_chances DEFAULT true`, `second_chances_disclosure_version`, `revision`, timestamps. Index `(enabled,eligible_from_round_date)`. | User FK auth cascade. Owner RPC reads/changes own pause/resume/second-chance setting. Resume after cutoff sets next available round; a pause invalidates current proposals immediately. Initial `enabled` default requires D4. Disclose default-ON second chances; no browser-supplied owner. |
| `matching_account_state` | PK `user_id`; `suspended_at`, `deleting_at`, `safety_excluded`, `revision`; partial index restricted accounts. | Auth FK cascade. Privileged moderation only; public API gives only safe own-account availability. Absence/unknown state fails closed until enrolled. Does not store report text. |
| `matching_input_versions` | PK `(user_id,version)`; `effective_at`, `effective_from_round_date`, validated matching fields, participation revision and source schema version; unique revision; index `(user_id,effective_at DESC)`. | Auth FK cascade. Server-maintained history of only fields needed to reconstruct cutoff, not names/bio/city. Store derived age input privately or protected birthday if needed for future cutoff age calculation; do not send birthday to worker. Immutable versions after commit, finite retention D10. Mandatory hooks on existing profile/preference writes, participation and consent changes. Enables accurate delayed cutoff capture. |
| `matching_rounds` | UUID PK; UNIQUE `round_date`; timezone fixed to Bucharest; `cutoff_at`, `planned_publish_at`, `stale_after_at`, `state`, `generation`, `policy_version`, solver revision/digest, snapshot/result digests, counts and objective scores, `published_at`, `release_confirmed_at`, verifiable `release_receipt`, `completed_at`, failure category. Checks ordered instants/nonnegative counts. Index `(state,planned_publish_at)`. | No user FK. `scheduled→snapshot_ready→solving→ready→release_pending→published→completed`; retries move ready back to snapshot_ready with new generation; terminal cancelled/failed states never silently reopen. All transitions privileged. Sanitized own-round status API only; retain aggregate history. |
| `matching_round_participants` | PK `(round_id,user_id)`; cutoff input version, admission state, effective gender/age/preferences, accepted consent version, waiting/recent counts, final eligibility/reason, `assigned_match_id` nullable, `fairness_applied_at`; index `(user_id,round_id)`. | Round FK restrict; auth FK cascade on approved erasure; assigned match FK restrict. Server-only snapshots, finalized once. No participant-list endpoint. Own Today gets generic outcome, not candidate counts or block-derived reasons. |
| `matching_round_consents` | PK `(round_id,user_id)`; optional expanded `min_age,max_age` both present or both absent, bounds 18..120/min<=max; `intent_flexibility` boolean; version, admitted/withdrawn timestamps. Index user+round. | Round FK cascade only when purging a never-published round; auth cascade. Owner RPC only; accepted before cutoff for that round. Freeze accepted version in snapshot. Revocation can veto use before publication; expansion after cutoff targets next round. No overwrite of permanent preferences. |

Do not duplicate public preference storage permanently in a second editable table.
Input versions are immutable historical evidence, written in the **same transaction**
as source edits, with a known baseline before the first round. This is necessary
because existing tables keep only the latest value and `updated_at`; a delayed
19:55 job cannot reconstruct what was true at cutoff from those alone. Backfilling
from today's current row is not retroactive evidence. If required versions are
missing, fail the round rather than guessing.

### 4.2 Assignments, conversations, votes and history

| Entity | Keys, fields, constraints/indexes | Lifecycle, FKs/deletion, authorized access |
| --- | --- | --- |
| `conversations` | UUID PK; canonical pair, `kind` temporary/connection, `state` preparation/active/closed, safety closure timestamp, policy version. Index `(user_low,user_high)` and per-member indexes. | Both auth FKs restrict pending coordinated erasure. Privileged creation only. Member RPCs return opaque conversation IDs, no identity-bearing pair IDs. Mutual Keep changes kind; preserves messages/progress. Pair history is not readable by members. |
| `daily_matches` | UUID PK; round FK, UNIQUE conversation FK; pair, `attempt_number` 1 or 2; shared `published_at`, vote/temporary deadline, resolution state, `resolved_at`; UNIQUE `(round_id,user_low,user_high)` and `(user_low,user_high,attempt_number)`; due index `(resolution_state,temporary_expires_at)`. | Round/conversation/pair FKs restrict. No publication without both participants. State preparation→active→resolved_keep/resolved_closed, or safety_closed; semantic expiry is timestamp-based. Privileged writes only. Member read projection never includes votes or other's profile. |
| `match_participants` | PK `(match_id,user_id)`; `round_id`, nonempty finite `active_during tstzrange`, UNIQUE `(round_id,user_id)`; index user and GiST exclusion described below. | Match/round FK restrict, auth restrict until erasure. Exactly the two match users enforced by deferred constraint trigger and writer function, including same round/range as parent. User range is temporary-only, even after Keep. |
| `match_votes` | PK `(match_id,user_id)` with composite FK to match participant; `choice` keep/let_go, `revision`, `accepted_at`, idempotency reference. Index already supports finalization by match. | Cascade with permitted match-data erasure. Only vote RPC may insert/update own row; no DELETE or peer SELECT. Owner can retrieve own current vote until retention removes it. Resolved individual choices never exposed. Purge schedule D10. |
| `connections` | UUID PK; UNIQUE canonical pair (one lifetime relationship row); UNIQUE `origin_match_id`; UNIQUE conversation FK; `created_at`, `closed_at`, status active/closed/blocked. | Match/conversation/users FKs restrict, controlled deletion. Only finalizer creates active Connection from mutual Keep. A closed record remains history; no automatic reconnect or second Connection. Reopening/dissolution semantics D9. Connections do not affect a user's other daily eligibility. |
| `pair_history` | PK canonical pair; first/last published match and expiry, `published_attempts` 1..2, `second_chance_used_at`; indexes member+last expiry. | Auth/match FKs restrict until erasure. Transactional projection of published matches, reconciled against them; not a second source of assignment events. Rolled-back/unreleased proposals do not consume a chance. Backend only. No votes or chat IDs returned to users. |
| `user_blocks` | PK `(blocker_id,blocked_id)`; no self; `created_at`, revision; reverse `(blocked_id,blocker_id)` index. | Auth cascade. Owner RPC can create/remove own directed block. Pair matching/access treats either direction as blocked. Block immediately gates messages, votes, reveals, media and pending publication; privileged transaction closes/revokes affected active relationship access. Unblock never resurrects closed chats or past consent. |

Avoid an extra assignment-event table: published `daily_matches` plus its two
`match_participants` and immutable round outcomes are the assignment ledger.
`pair_history` is a rebuildable pair-level projection used for rematch constraints.
Do not retain both a connection participant table and duplicate conversation
membership for two-person chats: the canonical pair plus participant records
suffice, with all cross-table equality checked at write boundaries.

**Overlap enforcement:** on `match_participants`, propose a GiST exclusion
`(user_id WITH =, active_during WITH &&)` using `btree_gist`, covering every
published/reserved nonempty temporary interval. Adjacent half-open intervals can
touch at 20:00. A plain UNIQUE index cannot enforce temporal overlap. Do not use
`WHERE expires_at > now()` in an index predicate. Exactly-two-member and equal-parent
interval checks need deferred triggers/serialized writers; a row CHECK cannot
validate other rows. PostgreSQL range exclusion is the appropriate database-level
backstop. [PostgreSQL range constraints](https://www.postgresql.org/docs/17/rangetypes.html#RANGETYPES-CONSTRAINT).

Keep reservation intervals after expiry/Keep for history. Safety-closed chats may
remain reserved to their original deadline (conservative, no surprise replacement).
Unreleased reservations are atomically rescheduled or removed on cancellation;
they never count as a received assignment. Finalization does not extend old ranges.
No `now()`-dependent persisted active boolean is trusted for access.

### 4.3 Messages, progressive identity and private media

| Entity | Keys, fields, constraints/indexes | Lifecycle, FKs/deletion, authorized access |
| --- | --- | --- |
| `messages` | UUID PK, conversation FK, sender auth FK, client nonce UNIQUE `(conversation_id,sender_id,client_nonce)`, server `accepted_at`, body, `progress_eligible`, policy version, optional moderated/deleted marker; index `(conversation_id,accepted_at,id)`. | FKs restrict while retained. Sender must be member; server validates deadline/block/rate/content, supplies identity/timestamp. Read only through member RPC/pagination. Edits/deletes/eligibility policy D7. Content never enters solver or event logs. Erasure is controlled, with moderation retention D10. |
| `conversation_progress` | PK conversation FK; eligible counts per canonical participant, derived stage, revision; nonnegative counts. | Cascade when conversation purged. Server-only update in accepted-message transaction; reconcile from message metadata. Shared across conversion to Connection; never copied into a rematch. |
| `conversation_clues` | PK `(conversation_id,user_id)`; deliberate clue text, `version`, `submitted_at`, `withdrawn_at`; proposed max 200 characters (D7). | Conversation cascade, user restrict until erasure. Owner submits explicitly for this conversation; no automatic bio extraction. Peer projection only when threshold and consent present. Editing/withdrawal D7; no historic clue endpoint. |
| `photo_assets` | UUID PK, owner auth FK, opaque private Storage object key UNIQUE, immutable version, MIME/size, `state` quarantine/approved/deleted, created/deleted timestamps. Index owner+state. | Owner erasure initiates privileged object deletion, then row deletion; never delete Storage metadata directly. Service has upload/scan permissions; member access uses gateway only. No public bucket or enumerable filename. |
| `photo_reveal_requests` | UUID PK, conversation FK, requester auth FK, state open/granted/declined/revoked, revision, timestamps; at most one open request per conversation via partial unique index. | Conversation cascade, requester restrict until erasure. Request RPC requires 20-message stage and 8 eligible contributions each. Generic peer response, throttled requests. No automatic photo exposure at threshold. |
| `photo_reveal_consents` | PK `(request_id,user_id)`; consent decision, own `photo_asset_id` and immutable asset version, accepted/revoked timestamps, revision. Composite membership verified; asset must belong to consenting user. | Request cascade, asset restrict while consent retained. Own RPC only. Both participants must explicitly consent to the same request/version before either can retrieve the other's asset. Replacing an asset or revoking consent invalidates the grant; fresh consent required. Independent of Keep. |

Identity stage needs no duplicative public identity table. Authorized projections
join the counterpart profile inside a hardened function and return only permitted
fields. Raw birthday is never returned; age is derived, with D7 deciding age-at-
conversation versus current age. City and bio have **no automatic release**.
Legal records, email, custom gender free text and owner UUID are not chat payloads.

### 4.4 Durable operations and operational records

| Entity | Keys, fields, constraints/indexes | Lifecycle, FKs/deletion, authorized access |
| --- | --- | --- |
| `matching_operations` | UUID PK, round FK, stage, input generation, UNIQUE `(round_id,stage,generation)`, lease owner/expiry, monotonically increasing fencing token, attempts, next retry, heartbeat, bounded result manifest/digest, error category; index `(state,next_retry_at)`. | Round restrict. queued→leased→succeeded or retryable/terminal_failed. Backend only. Result IDs are private, not logs. Obsolete generation results cannot publish. Retention D10. |
| `matching_events` | UUID/sequence PK, round FK, operation FK nullable, stage/state transition, timestamps, counts, solver version, duration/delay, failure/validation codes; index `(round_id,occurred_at)` and failure+time. | FKs restrict or SET NULL only for purged operations; round aggregates retained. Append-only backend. No user FK, private vote, pair list or message/body. Administrative access only. |
| `operation_receipts` | PK `(actor_scope,operation_name,idempotency_key)`; canonical request hash, outcome reference/code, recorded_at; index expiry. | Private. Actor is verified account or worker identity, never arbitrary client scope. Backend-only mutation; user gets only own operation receipt through RPC. Retention at least retry window (D10). Same key/different body rejected. Never duplicate private vote content in operational logs. |

FK deletion policy is deliberate: do not cascade an Auth deletion through a
counterpart's conversations accidentally. A privileged account-erasure operation
first marks `deleting_at`, revokes access, invalidates pending rounds, closes
relationships, deletes permitted personal data and resolves/purges dependent rows
under an approved retention policy, then deletes Auth. Auth/profile/preferences
existing cascades remain unchanged. Restrict FKs can make deletion fail until this
workflow finishes; frontend must not promise immediate physical deletion. D10
blocks final erasure/retention implementation; logical safety disablement is immediate.

## 5. Cutoff capture, solving and atomic publication

1. A periodic due-work process ensures one round/date, calculates local deadlines
   with IANA timezone, and creates operations idempotently. Poll UTC every minute
   or more frequently near deadlines; business timestamps, not wakeup timing,
   determine eligibility. pg_cron may create due rows; a worker can poll directly.
2. At/after cutoff, capture a consistent snapshot of all candidates whose qualifying
   changes were admitted before cutoff. Reconstruct from immutable input versions,
   not latest mutable rows if capture is late. Materialize input generation and digest
   in a short transaction. Freeze the admission set: no resume/new enrollment after
   cutoff can sneak in during recomputation.
3. Claim operation with lease/fencing token. Export all eligible candidates without
   API truncation (the local API's row limit is not pagination). Verify exported
   count and digest. If pool>128, fail and alert; do not take the first 128 or batch
   arbitrarily. Bounded serialized inputs; history fetched as aggregates/set facts,
   not unbounded user payloads.
4. Outside any transaction, build the compatibility graph with approved effective
   preferences, canonical IDs and the unchanged lexicographic objectives. Run exact
   BigInt Blossom in a killable child process with deployment-specific time/memory
   budgets. Catch failure at job boundary; never return a partial matching.
5. Validate symmetric/disjoint mates, edge membership, counts and objective sums;
   reference-check small pools during shadow rollout. Store private result manifest
   and solver/code/input hashes tied to generation and fence. Feasibility validation
   is not a general proof of optimality; preserve audit limitations.
6. At/after 20:00, resolve due old conversations before preparing the final graph.
   In a short locked publication transaction re-read all mandatory facts and compare
   graph digest. Newly permanent pairs, blocks, history and safety states must be
   included. Any changed graph aborts publication and schedules full recomputation.
7. For an unchanged final graph, reserve all pairs/participant intervals and apply
   every round outcome in **one transaction**, with constraints enabled. Reject
   stale time, obsolete fence/generation, overlap, missing participant or rule
   violation. Create release-pending state and shared activation timestamp; confirm
   release as described in section 3. No individual pair is visible early.
8. Apply delivered assignment/pair-history/waiting effects exactly once from the
   durable release receipt, together in a single reconciliation transaction, and
   mark completed. Reserved match rows already exist atomically; they count as
   actual assignments only once release is established. Until this transaction
   completes, later rounds cannot consume fairness state. A cancelled never-released reservation has no assignment/fairness
   effect. Notification delivery is after commit and optional: notification failure
   cannot roll back or repeat assignments. Client state comes from read RPCs.

The release confirmation transaction repeats graph/safety validation under the
exclusive gate; reservations alone cannot lock in permission after a Block/Pause.
If invalidated before exposure, release the entire unreleased reservation set,
invalidate its generation and recalculate. Any premature fairness projection must
remain generation-scoped and uncommitted as a delivered outcome until actual release;
the durable release receipt is the authority for delivery. A recovery process may
reconcile that receipt into ledger projections idempotently, but the next round
must wait until reconciliation completes. This distinguishes atomic pair exposure
from asynchronous observation/notification, and must be exercised in failure tests.

**D2 recommendation: whole-round atomic publication.** Zero-pair valid results are
successful completed rounds, not solver failures. Partial batches would allocate
fairness differently, reduce the space for recalculation and need separate product
approval; they are not part of this recommendation.

**Preference race (D5):** recommend cutoff preferences determine the round, with
post-cutoff changes applied next round; pause/block/suspension and explicit consent
withdrawal remain immediate vetoes. Because gender/profile eligibility can change
and users must not receive unwanted pairs, recommend removing a participant from
the pending round when a post-cutoff matching-relevant profile or permanent-
preference edit would alter their compatibility, even if the edit expands options.
Do not admit newly added edges/users that day. Label this behavior clearly in UI.
An alternative strict frozen snapshot requires explicit user understanding. Backend
must not silently use incompatible old data while showing newly saved preferences.

## 6. Concurrency, deadlines and idempotency

### 6.1 Initial serialization protocol

Use one global **transaction-scoped advisory publication gate** for the initial
small pool: exclusive during cutoff materialization, final graph validation,
reservation/release confirmation and coordinated erasure; shared for every
matching-affecting mutation (pause, block, suspension, preferences/profile versions,
votes, messages/reveals and ordinary finalization). This is a bounded initial
serialization design, not a large-scale performance claim. Computation never owns
the gate. Missing gate coverage is a correctness defect, not an optional optimization.

Consistent lock order: gate → round rows in date order when needed → affected
`matching_participation` rows in UUID order → conversation/match rows in UUID order
→ votes/progress/child rows. Resolve the full affected-user set before acquiring
user locks; restart if discovery expands it. Under exclusive publication gate,
resolve due old conversations involving the cutoff set, including their partners,
in that order. A finalizer must not hold a conversation lock then seek a user lock.
Bound lock/statement timeouts and retry deadlocks/serialization failures with a new
transaction, current facts and the same idempotency key.

Existing direct profile/preference writes need future statement-level admission
hooks acquiring the shared gate **before row locks**, plus transactional version
creation; or a separately approved transition to controlled write RPCs. A row
trigger acquiring the gate after a source row lock can deadlock a publisher that
already holds the gate. Do not implement a design that only serializes new RPCs
while legacy writes bypass it. Version timestamps represent server admission after
locks; uncommitted/rolled-back versions never become snapshot facts.

Recompute/publish uses READ COMMITTED with explicit locks, or SERIALIZABLE plus
the same constraints and retry contract. SERIALIZABLE alone is not a publication
idempotency or deadline mechanism. Worker lease expiry alone is also insufficient:
every result and state transition must match the current fencing token/generation.
No TTL lock or process-local mutex substitutes for durable database constraints.

### 6.2 Voting and expiration linearization

Vote RPC authenticates the caller; acquires shared gate, ordered user rows, then
the match row `FOR UPDATE`; checks membership, release, blocks, account safety and
unresolved status. **Only after acquiring these locks**, sample `clock_timestamp()`.
Accept if strictly before `vote_deadline_at`. Client clocks, request-send time,
HTTP-arrival time, `now()` (transaction start) and statement start do not determine
acceptance. A request queued before 20:00 but acquiring its lock at 20:00 is rejected.
This admission definition must be in UI/API documentation.

Serialize all vote revisions and finalization on the same match lock. Accepted
vote writes commit before releasing it. If admitted at 19:59:59 and committed at
20:00:01, finalization waits and includes that vote. If the voter rolls back, it
was never accepted durably. The finalizer locks, samples current time, requires
deadline reached, reads the latest committed vote per participant, then atomically
marks resolved and creates at most one Connection. It never resolves a future
deadline merely because a job runs early. No edit after finalization or deadline.

Use expected vote revision to prevent a delayed old tab from overwriting a newer
choice; conflict returns own current revision for explicit retry. Idempotency keys
distinguish a retry from a new vote. A retry after expiry returns the receipt of an
already committed vote; it must not cast a fresh vote after expiry. Both Keep→active
Connection, all other cases→closed, with missing votes treated as no consent.
Neither vote revisions nor finalization reason codes are returned to the peer.
Mutual Connection necessarily reveals the mutual outcome; never reveal individual
Let go versus absent vote, timestamps or counts.

At expiry message/vote admission stops even while finalization is waiting or down.
After successful Keep, the same conversation becomes permanent, so progress and
photo consent persist under their own lifecycle. No gap permits writing to an
expired temporary conversation under an assumed future Keep outcome.

### 6.3 Specific races

| Race | Required result |
| --- | --- |
| Two preparers | UNIQUE round/date and operation key; one lease owner. Obsolete results fenced out even if old worker finishes. |
| Two publishers / retry after publish | Gate + round lock + state/generation checks. Already released returns the same assignment receipt; no inserts or fairness changes. |
| Parallel Keep revisions | Same match lock and expected revision; final accepted revision wins, not HTTP ordering. |
| Vote vs expiry | Post-lock server time as above; finalizer waits for accepted transaction or rollback. |
| Last-second Pause | If pause commits first, graph invalidated. If publication wins the gate, assignment is already linearized and pause affects future rounds; pause is not retrospective cancellation. UI reports whether current round was already assigned. A block can still revoke interaction immediately. |
| Last-second Block | Same gate/user locks. Before release: invalidate/recompute entire pending graph. After release: deny further interaction and close/revoke access; never undo history or create a replacement match silently. |
| Preference/profile edit after cutoff | Versioned change plus D5 behavior; cannot mutate solver inputs without generation invalidation. |
| Connection creation vs publication | Finalization locks and pair uniqueness; graph must see the new Connection before publication. Same pair cannot become both a fresh match and an existing Connection. |
| Everyone opens app at 20:00 | Reads return preparing/available with server timestamps; clients never run jobs. Deduplicated polling/realtime invalidations; no per-user synchronous solving. |
| Old round still unresolved at next cutoff | Do not compute fairness from incomplete prior assignments; cancel or recover in date order within stale policy. |

### 6.4 Failure matrix

| Operation | Failure | Persistent state | Safe recovery | Operator? |
| --- | --- | --- | --- | --- |
| Cutoff snapshot | Worker absent / history missing | scheduled or failed_input, no matches | Reconstruct exact cutoff from versions; fail if unavailable | Yes if history unavailable/stale |
| Solve | Crash, exception, timeout or pool>128 | durable input/operation, no released matches | Lease expires; bounded retry current generation; capacity error terminal | Yes on capacity/repetition |
| Store result | Connection lost | result either committed once or absent | Read operation/digest; retry same key | Usually no |
| Revalidate | Pause/block/Connection/profile change | proposal obsolete | New generation, full graph recalculation; no pair deletion shortcut | Only if stale/churning |
| Publish reservations | Crash midway / constraint error | transaction fully rolled back or full release_pending reservation set | Query round receipt; retry/inspect overlap; never assume half a round succeeded | Yes for invariant violation |
| Release confirmation | Commit acknowledgement lost or release time missed | pending/confirmed distinguishable in DB | Read receipt; keep hidden, reschedule pending round if needed; never shorten duration | Alert on repeat |
| Fairness/history | Crash while applying | delivered receipt remains; ledger projections all committed or all absent | Idempotent receipt reconciliation before next round | Yes for discrepancy |
| Vote update | Client cannot tell if committed | prior or new vote + receipt | Same key returns original receipt; fresh key after deadline rejected | No |
| Finalize | Worker crash / Connection uniqueness race | whole transaction committed or unresolved | Deadline already blocks writes; retry locks, return existing outcome | Backlog/invariant only |
| Notification | Provider unavailable | round already published | Retry notification independently, deduplicate event ID | If persistent |
| Block/media revocation | API retry | committed block revision or no block | Same receipt; each future request checks block, never trust cached consent | If enforcement error |
| Stale round | Retry exceeds approved threshold | cancelled/stale terminal | No late blind publish; safe user notice; next approved round | Yes, cancellation workflow |

Operator tools can inspect aggregates, retry a retryable generation, cancel an
unreleased stale round and reconcile derived state. They cannot force unsafe pairs,
edit private votes, bypass overlap constraints or expose private content. Require
separate privileged role, audit reason and immutable administrative event.

## 7. Fairness persistence and reconciliation

Use immutable finalized round-participant outcomes as the source of truth; derive
waiting for the initial small deployment. Optional future cached counters must
have unique `(user,round)` application and be reconcilable, not independently edited.
For completed eligible rounds: an actual released assignment resets waiting to 0;
eligible unmatched increments by 1, including degree-zero users. Paused/ineligible
rounds freeze the counter, matching current prototype semantics. Resume does not
reset accrued waiting or award skipped days. Suggest flexibility only after two
eligible unmatched outcomes; never imply relaxing preferences is required.

Proposed treatment (D6): a failed/cancelled whole round freezes all counters and
adds no assignment; fairness reflects delivered opportunities, not an outage.
Participant invalidated before release is final-ineligible and freezes; a safe
remaining eligible unmatched participant increments once if the round completes.
Late publication records exactly one assignment under the original `round_date`;
next-round overlap exclusion freezes waiting. Deletion/suspension never accrues
waiting while ineligible. Retries never increment twice. Blocking after delivery
does not erase the assignment or refund a rematch; otherwise counters are gameable.

Recent count for local round date D is the count of **actual released assignments**
whose originating local round dates are `[D-7,D)`, not the last 168 UTC hours,
messages or Keep outcomes. Use date subtraction; map each SQL date to a safe integer
calendar ordinal for `dayIndex/dailyMatchDays`, never divide a Bucharest-midnight
UTC timestamp by milliseconds/day. Keep current/future round exclusions and unique
assignment/day. Process prior rounds to terminal status first, including late ones.
Day changes/DST do not create extra opportunities. Do not set missing historical
data to zero unless the account genuinely has no completed matching history;
missing expected ledger/version data is an input-integrity failure.

Pair history derives from committed publication, not proposal. Existing Connections,
either-sided blocks and effective round consent are authoritative DB facts. Record
only solver-needed values in snapshots. Reconcile projections against ledger after
crash recovery and periodically, with discrepancy alerts and no silent repair of
already delivered assignments.

## 8. Temporary flexibility and Smart Second Chance

Today may write consent only for a server-selected upcoming round. ±2/±5 shortcuts
and manual entry produce explicit inclusive bounds within 18..120; server validates
the resulting interval and explicit approval. A one-round expansion must contain
the permanent interval unless product later approves narrowing as a separate
feature. UI displays the exact saved bounds; no hidden clamping. Intention
flexibility is a separate boolean. Long-term/casual needs explicit opt-in from both
users for the same round. Consent cannot alter gender categories or bypass blocks,
adult status, history, Connections or overlap. No consent is implicitly renewed
after failure, cutoff or a changed round date. Withdrawals before publication veto
use; new approvals after cutoff wait for the next round.

Second chances are **not implemented by the current engine**, which excludes all
prior pairs. Do not clear prior-history lists to pretend support exists.
Recommended D8 policy is a two-stage matching process, subject to approval:

1. Run the unchanged five-objective solver over never-before-matched edges.
2. Freeze those new pairs; among remaining users only, build eligible rematch edges
   and run the same objective order. Label the output as a second-chance phase.

This strictly prioritizes new candidates but is **not** generally maximum-cardinality
over the union graph. A different new-only optimum could leave a better rematch
residual, and a union solution could use fewer new edges to form more total pairs.
That tension cannot be resolved by silently adding a bonus weight: it changes the
approved objective order or the meaning of new-candidate priority. D8 must decide
whether two-stage restricted-pool optimality is acceptable, or define a new explicit
combined policy for a later solver extension. Until approved and tested, second
chances stay disabled operationally despite the disclosed preference default ON;
UI must distinguish a saved preference from feature availability.

Every rematch still requires both current permission settings and cutoff eligibility,
no block/Connection, compatible round preferences, exactly one prior published
attempt and an unused second chance. Propose cooldown measured from prior temporary
expiry/closure later bound plus **30 elapsed days** (D8), evaluated at publication
and cutoff snapshot consistently; alternative local-calendar days needs approval.
Pair lock plus unique attempt 1/2 and checked `published_attempts<=2` prevents races.
Never revive an old conversation: new conversation ID, fresh progress/clue/photo
request/consent, and no old message endpoint. No historical vote is exposed or used
as a matching signal.

## 9. Server-enforced progressive identity and photographs

| Stage | Total eligible messages | Minimum by each participant | Newly authorized capability |
| --- | ---: | ---: | --- |
| Initial | 0 | 0 | Anonymous chat only; no name, age, clue, city, bio or photograph |
| Age | 5 | 2 | Counterpart age, never birthday |
| Clue | 10 | 4 | Only that participant's voluntarily supplied clue, if present |
| First name | 15 | 6 | Counterpart first name |
| Photo request | 20 | 8 | Ability to request; **no photo authorization yet** |

Progress is recomputed from server-accepted message records (or an atomically
maintained/reconciled projection). No client stage/count update API exists. Server
sets sender from authenticated membership, validates nonce and body, admits using
post-lock current time, and marks progress eligibility using versioned rules.
Proposed D7: count accepted nonempty human text messages, excluding system events,
duplicate retries, rejected/removed abusive content and attachments; bounded message
size/rate and anti-spam rules require approval before implementation. Counts alone
cannot prove genuine conversation quality. Define whether edits/deletes decrement
progress and whether already revealed identity is sticky; do not pretend previously
seen information can be made unknown again.

All identity RPCs independently check caller, membership, release, block/account
state, conversation access and both contribution thresholds. Responses omit
unauthorized keys, not merely NULL-hide UI sections backed by readable rows.
Use opaque conversation-local member labels, not auth UUIDs as public handles.
Do not permit broad joins, public profile views, Storage listing, realtime raw-row
payloads or error messages that leak identities. Keep current own-profile SELECT
policy; never add a blanket counterpart SELECT policy because age has unlocked.

Raw photos live only in a private bucket. Upload authorization is own-user and
size/MIME limited; server validates actual content, strips EXIF/location metadata,
scans/moderates and records an immutable approved asset version. No client can
choose someone else's asset or overwrite a consented version. Mutual grants bind
the conversation, request, both users and both asset versions. Photo consent is
independent from voting; Keep does not grant it and Let go does not reveal it.
Conversion to Connection keeps existing progress and still-valid photo grants.

Use an authenticated media gateway: each request checks current membership,
mutual consent, asset versions, blocks/suspensions and conversation state before
streaming private content with `Cache-Control: private, no-store`. Storage signing,
if needed internally, uses a proposed <=60-second object-specific URL not disclosed
to the browser; never grant peer Storage SELECT/list. A short-lived viewer token
must be bound to authenticated viewer, conversation and asset, and revalidated
on every fetch. This supports immediate revocation for future requests; a bearer
Storage signed URL handed directly to a peer cannot be reliably recalled on Block.
Even a gateway cannot retract downloaded pixels, screenshots or bytes already
authorized in flight. State these physical privacy limits explicitly. Private
Storage access controls support the storage boundary, not the complete consent
model. [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control).

## 10. RLS, RPC and privilege design

| Boundary | Proposed callable surface | Authorization |
| --- | --- | --- |
| Own participation | read/change pause/resume, second-chance preference | authenticated UID, expected revision, explicit disclosure; no input owner ID |
| Today / round consent | read own preparation/outcome, set/withdraw upcoming-round consent | own row, server-selected round, cutoff and consent version |
| Conversation | read safe summary/messages, send message, own clue | member, release confirmed/time, no block/safety closure; deadline or active Connection |
| Vote | set own vote, read own vote/receipt | post-lock deadline, expected revision, no peer choices |
| Reveal | request/respond/revoke, read authorized identity, fetch media | stage/contributions plus explicit own consent and current relationship checks |
| Block | create/remove own directed block | authenticated blocker; avoid user enumeration through guessed target IDs; use authorized conversation reference |
| Worker | claim/snapshot/store proposal/validate/reserve/confirm/finalize/reconcile | dedicated backend role, operation/fence, no browser grants |
| Admin | safe round diagnostics/retry/cancel | separate operator identity/role, reason and audit event; no general browser admin flag |

Public wrappers are explicit allowlists. Private SECURITY DEFINER functions use
empty `search_path`, qualified objects, fixed SQL, least-privileged non-login owner
and explicit `auth.uid()`/membership checks; revoke default EXECUTE from PUBLIC
and grant only intended roles. SECURITY INVOKER wrappers alone do not make a
privileged callee safe. Never trust user metadata for operator permissions. Use
verified user JWTs for user RPCs; service-role bypass is not evidence of RLS safety.
Do not depend on frontend auth/recovery gates to protect a callable endpoint.

For the D2 coordinated release option, conversation/assignment read and mutation
entry points are reached through the authenticated API release gateway, which
checks the release receipt as well as ordinary DB authorization. The corresponding
database routines are backend-only, not callable directly with a browser JWT to
bypass release gating. The gateway verifies the JWT with Auth and binds the actor
to that verified subject; it never trusts a body-supplied actor. Its dedicated role
cannot issue arbitrary SQL or mutate vote/consent ownership. Direct user RPCs remain
appropriate for own settings that do not expose pending assignments. The schema
grants and negative tests must reflect the chosen D2 option consistently.

Do not publish raw private tables through Realtime. Send only authorized opaque
invalidation notices; clients refetch through the same gate. Block disables future
subscriptions/reads/writes, and server checks each message even if a socket was
opened earlier. Closed-conversation read retention is D9; writes always stop at
temporary expiry until permanent Connection is finalized.

Local authorization tests must call REST/RPC/Storage as anon, owner, peer, unrelated
user, suspended user and privileged worker. Assert hidden fields cannot be obtained
by direct SELECT, filters, joins, guessed UUIDs, Storage URLs or realtime payloads.
No hidden PII may appear in result manifests or diagnostics sent to clients.

## 11. Worker options and scaling constraints

| Option | Fit and limitations | Recommendation |
| --- | --- | --- |
| Supabase Edge Functions | TypeScript/Deno can use BigInt; bundle the pure ESM core and verify imports/runtime, not Node test-loader code. Hosted limits currently 256 MB memory, 2 seconds CPU/request, wall time 150s free / 400s paid; background tasks still bounded. Useful for short APIs/media/orchestration; not unlimited CPU scheduling. | Optional API gateway, not first solver host without dedicated measurements. |
| Separate Node scheduled worker/container | Closest runtime to current tests; killable child process, explicit memory/CPU/deadline, durable lease polling, local Docker reproduction. Requires secret management, health checks and hosting; process restarts are routine, not exactly-once delivery. | First small-deployment choice; one replica initially, fencing supports another later. |
| PostgreSQL scheduling alone | pg_cron can create/claim due operations and invoke short SQL transitions. No reason to port BigInt Blossom into PL/pgSQL or hold long transactions. | Orchestration only; do not run CPU solver inside DB. |
| External scheduled invocation / CI job | Minimal staging trigger, but scheduler delays, cold starts, logs/secrets and hard limits still matter. Not a database transaction or precise 20:00 clock. | Development/shadow runs only until explicit reliability review. |

Limits verified against [Supabase Edge limits](https://supabase.com/docs/guides/functions/limits)
on the design date; recheck selected plan at deployment. Supabase Cron uses pg_cron;
its job records can assist initial operational inspection.
[Supabase Cron](https://supabase.com/docs/guides/cron).

Do not attach backend secrets to Cloudflare Pages build output. Hosting provider
selection, region, exact resource budget and paid plan require later approval;
no assumed unlimited runtime or cost quote. Initial costs are worker hosting,
database/Storage, egress and optional notifications, not a new remote optimization
service. Use database operations/events plus structured worker logs before buying
a monitoring stack. Local worker targets local CLI/Docker with synthetic fixtures.

Current 128 guard is an input safety bound, **not verified production capacity**.
Only fixtures through 26 were timed. Preserve O(n³) arithmetic reasoning and dense
BigInt bit/memory costs from the audit. Before launch, measure the approved small
admission envelope with representative graph shapes and abort limits, without
silently increasing the guard. Above supported envelope: explicit failed_capacity,
preparation/unavailable UI, operator alert and no participants dropped. Product D11
decides waitlist/admission versus later solver capacity work. Never arbitrarily
chunk a global graph. Proven disconnected components can potentially be solved
separately only after exact fairness/tie equivalence testing and with global
scarcity values preserved; this is future optimization, not authorization now.

## 12. Monitoring, recovery and administrative operations

Record round ID/local date, stage/state transition, operation/generation/fence,
start/completion/heartbeat, eligible/edge/pair counts, aggregate unmatched reasons,
solver+policy version, objective totals, validation status, duration, publication
delay, attempts and bounded failure category. Normal `no_compatible_candidates`
and `not_selected_due_to_capacity` are successful outcomes; input/solver/overlap/
stale/capacity errors are failures. Restrict candidate/reason totals to operations
staff; do not expose small-cohort aggregates publicly.

Proposed initial alert thresholds (D12, tunable after local rehearsal):

| Alert | Trigger/action |
| --- | --- |
| Not prepared | No ready generation by 19:59; warn, show preparation at 20:00 |
| Publication delayed | >5 minutes after 20:00; operator page; stale policy still applies |
| Solver failures | Two consecutive attempts fail, or any invalid output; quarantine round, inspect code/input hashes |
| Overlap/invalid assignment | Any attempted invariant violation; stop publication, high-priority alert |
| Finalization backlog | Oldest due unresolved match >2 minutes; sweep/retry without reopening votes |
| Worker unhealthy | Missing heartbeat for 2 minutes during due work; lease recovery |
| Capacity exceeded | Any pool beyond approved envelope/128; no silent subset |
| Coverage anomaly | Compare completed eligible coverage with recent similar-size rounds; proposed >20 percentage-point drop over 7-round baseline, minimum sample required; investigate compatibility shifts, never weaken preferences |

SQL operational views and worker JSON logs provide low-cost initial visibility.
Dashboard access is privileged, no admin frontend in this phase. External pages,
email/SMS/chat alerts require an approved notification provider; durable event
insertion alone does not notify a sleeping operator. An independent dead-man check
is needed because a dead worker cannot report itself. Do not put messages, photos,
auth tokens, private votes, pair identities or full snapshots in operational logs.
Debug snapshots stay encrypted/private with strict retention and audited access;
prefer hashes and synthetic replay. Never log database exception payloads blindly.

## 13. Local-first implementation sequence (future work only)

No phase below is started by this document. Every phase needs review of its
additive local migrations and tests; no reset of the current local database.
Cloud deployment is a separate final approval and schema/config reconciliation.

| Phase | Deliverable / migrations or services | Security, tests and manual acceptance | Deferred / prerequisites |
| --- | --- | --- | --- |
| 2.1 Foundations and privacy contracts | Local schemas/roles, participation/account safety, round/operation/receipt tables, block model; deterministic time helpers and constraint skeletons. Decide erasure FK policy; verify existing grants/hooks remain intact. | Role tests deny peer profiles, birthday and private tables; gate/constraint tests. Manually own pause/resume around simulated cutoff; anon/unrelated RPC denial. | No live solver/publication/chat. Requires D1–D6, D10–D11 choices affecting schema; legal Cloud readiness remains separate. |
| 2.2 Versioned eligibility and fairness snapshots | Input history hooks compatible with existing writes, round consent, exact cutoff snapshot and ledger-derived history; synthetic shadow rounds. | Test delayed cutoff reconstruction, post-cutoff edits, all gender/intent/age rules, previous-round order, missing history failures, consent expiry. Manually edit before/after cutoff; resume after cutoff enters next round only. | No real assignments; requires statement-lock ordering and D5/D6. |
| 2.3 Lifecycle invariants before publication | Conversations, matches/participants overlap exclusion, private votes, Connections, deadline/release protocol and finalization on synthetic fixtures. | Concurrent vote/expiry/Keep/Block tests, two publishers, adjacency and late overlap, DST, lost-response idempotency, release confirmation crash tests. Manually Monday 20:00/20:03 handoff; race vote with expiry. | No scheduled production jobs or public chat. Requires D1/D2/D9/D10; 24h guarantee must be demonstrated, not assumed. |
| 2.4 Worker execution and atomic shadow publication | Bounded Node worker, claim/fence/digest protocols, real unchanged solver against synthetic DB snapshots, full recalculation, atomic fairness application, preparation RPC. | Kill worker at every boundary; verify no partial visibility, no lost/duplicate history, 129-user fail-safe, no greedy fallback, all existing matching regressions. Manually Block after solving; retry a committed publication receipt. | No Cloud; no rematch until D8. Requires 2.2/2.3 and resource envelope review. |
| 2.5 Messaging and progressive revelation | Authenticated conversation RPCs, trustworthy message/progress metadata, clue consent, stage projections, private media assets/gateway and photo consent. | Direct-access/Storage/realtime negative tests, nonce/rate/content tests, 5/10/15/20 and per-user 2/4/6/8, revocation/Block, Keep carry-over, rematch isolation. Manually unilateral photo consent reveals nothing; Block denies the next media request. | Requires D7/D9/D10 and moderation/retention decisions; no public raw photos. |
| 2.6 Reliability rehearsal and operator tooling | Operational views/events/alerts (instrument earlier phases from start), external notification/dead-man provider, reconciler, runbooks and synthetic DST/outage drills. | Alert delivery and provider outage tests, reconciliation correctness, privacy-redacted logs, stale cancellation. Manually miss worker deadline; recover without backdating or overlap. | Requires D3/D11/D12. No public admin dashboard. |
| Separate second-chance phase | Approved D8 policy, cooldown/attempt ledger, fresh conversations and dedicated solver-contract tests. | Counterexamples contrasting union vs two-stage optimum; concurrent permission revocation, 30-day boundary, third attempt rejection; old chat never readable through new ID. | Planned feature remains off until policy approval. Does not silently modify current objectives. |
| Separate deployment review | Compare local migration ledger/schema/grants/Auth hook/Storage/extensions to approved Cloud inventory; real legal documents and signup decision, secrets/SMTP/region/backup review. | Synthetic staging end-to-end; least-privilege and data-erasure verification; rollback/recovery rehearsal. | Explicit future Cloud/deployment approval, never inferred from local tests. |

## 14. Technical risks and acceptance gates

- **High if unaddressed before launch:** raw profile/photo/realtime leakage;
  writes bypassing publication serialization; incorrect vote boundary or release
  confirmation shortening duration; incomplete deletion/retention policy; treating
  mutable metadata as verified eligibility. These are design hazards, not newly
  asserted bugs in the existing synthetic engine.
- **Medium:** old locally maintained JS Blossom core, no runtime optimality
  certificate, synchronous resource risk, unverified 128-user capacity, history
  integrity and direct-edit version capture, revocation of already fetched media,
  optimistic recomputation under repeated safety changes. Full review and isolated
  runtime budgets are launch gates.
- **Policy conflict:** second-chance new-first semantics versus global union
  cardinality needs an explicit product decision, not an implementation shortcut.
- **Operational:** cron/worker/provider outages and database commit stalls; deadlines
  remain authoritative regardless of job execution. Proposed stale/cancel and
  release policies must be rehearsed locally before production promises.

## 15. Decisions requiring product approval

These questions are unresolved; they do not reopen confirmed thresholds, private
votes, reciprocal compatibility, no overlapping temporary chats or the five current
fairness priorities.

| ID / situation | Options and trade-offs | Recommendation | Blocks implementation? |
| --- | --- | --- | --- |
| D1: DST duration | Strict 24h creates spring skipped rounds/fall gaps; local 20→20 gives 23/25h; max(24h,next20) gives unequal duration. | Uniform 24 elapsed hours, explicit UI deadlines and overlap skips. | Yes, lifecycle/time schema behavior. |
| D2: atomic release / true full duration | All-round atomic scheduled release with confirmation is more coordinated; partial publication complicates global optimality and fairness; early transaction timestamps shave time. | Whole-round atomic reservation plus confirmed scheduled release and full duration from release; approve proposed 5s lead, timeout/late-confirmation protocol. No partial publication. | Yes, publisher and API visibility. |
| D3: stale round | Short deadline sacrifices delayed opportunities; long deadline causes next-round overlaps and old consent use. | Proposed +2h stale cutoff, explicit cancellation, never blind publish or transfer to tomorrow. | Yes, scheduler/recovery. |
| D4: initial participation | Default active delivers immediately after eligibility; explicit join avoids surprise but adds a step. | Explicit enrollment for initial launch; second-chance preference remains disclosed default ON independently. | Yes, enrollment writes/UX. |
| D5: post-cutoff preference/profile edits | Strict snapshot is stable but may surprise users; invalidate affected participant loses today's chance; live re-admission changes cutoff semantics. | Invalidate participant on compatibility-changing edit, next-round new choices; safety/withdrawal immediate; no new entrants. | Yes, versioning and publication. |
| D6: failed-round fairness | Freeze treats outage as no opportunity; increment compensates waiting but changes prototype accounting. Pauses could freeze or reset. | Freeze failed/cancelled/ineligible rounds; retain established pause freeze; increment eligible no-candidate outcomes only in completed rounds. | Yes, history updates. |
| D7: eligible messages and reveal lifecycle | Text-only vs attachments; spam/deletion rules; sticky versus reversible stage; clue editing; age at start vs current. | Start with bounded accepted human text, reject spam/duplicates, deliberate per-chat clue; approved visibility once learned cannot be unlearned, but Block always removes future access; age-at-start projection. Approve exact limits and moderation/deletion policy. | Yes, progress/media implementation, not core matching. |
| D8: second-chance semantics | New-first two-stage sacrifices possible union optimum; joint constrained policy requires explicit revised optimization contract. 30 calendar vs elapsed days and start point differ. | Approve new-only then residual rematches with honest limited optimality claim; cooldown >=30 elapsed days from prior expiry; otherwise keep feature off pending a joint-policy specification. | Yes, second chances only. |
| D9: closed chat / Connection lifecycle | Immediate content loss vs read-only retention; unilateral disconnect/reconnect and photo withdrawal behavior not specified. | No writes at temporary expiry, generic pending resolution, read access only under approved retention; either user can revoke photos; Block denies access immediately; no automatic Connection reopen. | Yes, closure/read/consent APIs. |
| D10: retention and erasure | Immediate purge protects privacy but loses history/safety evidence; retained pseudonymous history is still personal data and requires approved policy. | Specify separate retention for messages/votes/media/snapshots/receipts/aggregates, legal review, controlled erasure and object cleanup; do not invent day counts here. | Yes, production data lifecycle and FK deletion workflow. |
| D11: capacity excess | Waiting/closed enrollment vs investing in larger exact solver capacity; arbitrary chunking weakens global guarantee. | Fail whole round safely and alert; agree small enrollment envelope before launch, then planned capacity work. No truncation/guard increase. | Yes, launch/capacity operations. |
| D12: operational tolerances/provider | Proposed alerts may be noisy at tiny sample sizes; paid external notification versus manual observation. | Approve section 12 thresholds, minimum coverage sample and external dead-man/notification provider/budget. | Yes for unattended launch; not local schema tests. |

## 16. Verification and scope of this deliverable

Only this document was created. No executable code, tests, schema, configuration,
environment, matching algorithm or limit was modified. No migrations, SQL snippets,
runtime tests, database access, Supabase reset/Cloud operation, endpoints, jobs,
deployments, commits, pushes or Notion updates were performed. Runtime tests were
not required for documentation-only work. Technical platform facts were checked
against linked official documentation; deployment limits must be rechecked later.

Recommended next action is product/technical review of D1–D12, then separately
authorize **Phase 2.1 local foundations**. This design does not authorize that work.

## Implementation update — 2026-10-13, Phase 2.4.2

Bounded private synthetic precomputation and authoritative cutoff adoption are now
implemented; see [matching-shadow-precomputation.md](matching-shadow-precomputation.md).
New frozen snapshots explicitly distinguish prior expiry by the 20:00 target from
later expiry. Historical snapshots retain their original flags. The worker no
longer revives historical `active_temporary` exclusions. Durable dirty state,
complete input/code identity, fenced claims and full revalidation permit calculation
reuse, never cached publication permission. D2 release and productive fairness
remain unproven/disabled. The preceding design and approval discussion is retained
as historical context, not a claim that a production publisher has been implemented.
