# Beyuno Phase 5 — Safety, reporting and moderation

## Scope and starting state

Starting branch: `main`. Accepted HEAD:
`28eda1d2235f0d619284bb9fa2f63598250894be`.
The working tree initially matched that checkpoint. There were 47 applied local
migrations and six protected developer accounts. Production publication was
disabled by the existing database seal. No real account was granted a moderator
role, restricted, authenticated, enrolled, or selected as a fixture.

This phase adds local safety workflows, not beta activation. The existing global
admission gate, verified Auth identity, account safety state, versioned matching
facts, released-assignment evidence, messaging, disclosure, photo gateway, private
votes and terminal Block/End behavior remain authoritative.

**Explicit owner decision:** Phase 5 temporary suspensions impose a reversible
access hold on otherwise-active Connections. Block, End, legacy safety closures
and permanent bans remain terminal. Temporary conversations retain their original
next-calendar-day 20:00 Europe/Bucharest deadline. Nothing reopens a closed row.

## Implementation inventory

Forward-only migrations, in order:

1. `supabase/migrations/20261020010000_safety_reporting_moderation.sql` — eight
   private tables, nine authenticated member/moderator RPCs, restriction and
   lifecycle integration, receipts, audit trail and backend email outbox.
2. `supabase/migrations/20261020011000_safety_appeal_alias.sql` — correct the
   independent-review Auth alias discovered by integration testing. The applied
   first migration was preserved.
3. `supabase/migrations/20261020012000_safety_controls_and_history.sql` — keep
   Block/Pause usable during suspension; deny fresh Start/Resume; paginate all
   self-sanctions instead of hiding older appeal opportunities.
4. `supabase/migrations/20261020013000_safety_staff_operations.sql` — verify Auth
   after acquiring the gate; close resolved-case evidence access except during a
   pending appeal; trusted, audited moderator offboarding and case reassignment.

Each migration is rehearsed in a rolled-back local transaction before application.
The runner checks the fixed local Docker context/project, existing volume,
migration ledger, empty fixture registry, protected aggregates and disabled seal.
No original migration is rewritten; no backfill or real-user moderation change is
performed. The final application/verification status is recorded below.

Frontend:

- `src/safety/safety-service.ts`: exact RPC bindings and bounded allowlist DTOs.
- `src/safety/safety-hooks.ts`: cancellation, synchronous identity-of-loader
  isolation, stale-response rejection and stable ambiguous-write retries.
- `src/safety/SafetyActions.tsx`: distinct Report and confirmed Block forms.
- `src/safety/SafetyCenter.tsx`: private notices, expired/permanent sanction
  history and one ordinary appeal per sanction.
- `src/safety/ModerationPanel.tsx`: queue, claims, justified message context,
  manual sanctions and appeal decisions.
- `src/safety/safety.css`: responsive dark styling and visible keyboard focus.
- `src/pages/SafetyPage.tsx`: safety and moderation pages using AuthProvider.
- `src/app/router.tsx`, `src/auth/return-path.ts`, `src/pages/ChatPage.tsx`,
  `src/pages/ConnectionsPage.tsx`, `src/pages/SettingsPage.tsx`: guarded routes,
  exact internal Login returns and anonymous relationship safety navigation.
- `src/safety/demo/SafetyDemoPage.tsx`: explicit, loopback-only DEV preview.
  Synthetic demo data is not part of the production bundle.

Backend/local tooling:

- `scripts/safety-migrate.mjs`: reviewed local migrations and preservation checks.
- `scripts/safety-fixtures.mjs`: newly registered synthetic operational scopes,
  controlled clocks restored within the same gated transaction and exact cleanup.
- `scripts/safety-email-boundary.mjs`: injectable backend-only generic delivery
  interface, tested with fakes; no configured provider or network send.
- `scripts/beyuno-safety-acceptance.mjs`: explicit consolidated owner workflow.
- `scripts/chat-local-fixture.mjs`: recognize only the exact additional migration
  versions/names; retain the original strict local API and fixture checks.

Tests: `tests/safety.test.mjs`, `tests/safety-hooks.test.mjs`,
`tests/safety-routing.test.mjs`, `tests/safety-db.test.mjs`,
`tests/safety-concurrency.test.mjs`, `tests/safety-email-db.test.mjs`,
`tests/safety-staff-db.test.mjs`, `tests/safety-browser.test.mjs`.
No dependency, environment, Supabase port or Docker configuration change.

## Private data and authorization

All eight new tables are in `private`, with RLS enabled, no browser policies and
no direct anon/authenticated/service-role grants. No view, Realtime publication,
public bucket or direct media URL is added. SECURITY DEFINER helpers use empty
search paths and schema-qualified references. Unsafe default EXECUTE grants are
revoked. Browser identity comes from verified Auth, never a supplied target ID or
an administrator flag in user metadata.

| Entity | Purpose and important boundaries |
| --- | --- |
| `safety_moderators` | Trusted explicit Auth user grant, active flag and separate exceptional-reconsideration permission. No client mutation. |
| `safety_reports` | Reporter/target/conversation, validated reason, optional description, claim/revision/status. Target derived from durable released membership. One pending case per reporter/conversation/reason. |
| `safety_sanctions` | One decision per report; target, responsible moderator, server start/end, kind, state and revision. |
| `safety_appeals` | One ordinary appeal per sanction, explanation, review state, reviewer, revision and independence result. Expired sanctions remain appealable. |
| `safety_audit` | Append-only actor/subject/case, action, private justification, structured decision/deadline, independence and bounded context cursor/count. No copied message bodies or photos. |
| `safety_notices` | Append-only self-only generic events and duration/deadline; no reporter, reason, evidence or moderation notes. |
| `safety_receipts` | Actor/request PK, action, canonical request hash and neutral result. Same request/different payload rejected. |
| `safety_email_outbox` | One job per notice, bounded attempts, lease/token and delivery state. Recipients resolved only inside the dedicated backend boundary. |

UUID primary keys are server-generated except durable client request IDs. FKs to
Auth, cases and relationships use `RESTRICT` deliberately: no unsupported account
erasure or evidence cascade is invented. Relevant indexes cover pending report
deduplication, chronological queues, active sanctions, self-sanction history,
self notices, audit case and due email leases. There are no beta-population limits
in the model; bounded pages/batches control individual operations.

| Actor | Allowed authority |
| --- | --- |
| Anonymous | No safety member/moderator RPC or private table access. |
| Authenticated member | Report/Block their own actually released relationship, own notices, own appeal. |
| Active eligible moderator | Narrow queue, revisioned claim, justified case context and confirmed manual decisions; never own case. |
| Trusted database owner | Explicit staff grants/revocation/reassignment, synthetic tooling. No browser credential. |
| `matching_contract_worker` | Existing matching authority plus bounded expiry housekeeping; no moderation decisions or private-table reads. |
| `safety_email_backend` | NOLOGIN/NOINHERIT role, only claim/finish email functions; no general table or moderation authority. |
| Photo service | Existing scoped photo authority; no new safety-data access. |

`can_moderate` is only a navigation hint. The backend independently checks every
queue/evidence/decision request. No protected developer account is automatically
assigned a staff role. Future real staff provisioning requires an explicitly
authorized owner operation in the separate beta environment.

## Report and Block

`submit_safety_report(p_conversation,p_reason,p_description,p_request_id)` verifies
the actor and derives the peer from confirmed publication evidence. It works
without messages and after expiry, Block or End, without restoring content
access. An unknown/nonmember/unreleased UUID receives neutral denial.

Reasons are harassment, threats, sexual safety, suspected minor, fraud, privacy,
or other. Text is bounded to 2,000 characters and rejects forbidden controls.
No screenshot, message selection or photo attachment is required. Repeated pending
reports of the same category coalesce without adding receipt/audit rows, including
concurrent requests. Other categories remain available. A resolved case allows a
new concern; there is no arbitrary cooldown preventing a genuine new safety
report. This does not replace future deployment-level abuse monitoring.

Reporting alone changes no safety, participation, relationship or disclosure
state. The response is only `{received:true}`. Report descriptions and reporter
identity are never sent to the reported member.

`block_conversation_person` requires explicit confirmation, derives the target and
delegates to the existing revisioned Block implementation. It is independently
idempotent and does not create a report. A suspended member can still Block or
Pause. Block immediately terminally closes/revokes the pair; Unblock never restores
the old conversation, Connection or photo access.

## Human review and evidence

`get_moderation_queue` returns bounded pending report/appeal summaries, not user
profiles. Reports have a chronological keyset cursor. The moderator claims using
an expected revision. Self-review is excluded even if the person has a staff
grant. A stale or competing decision cannot overwrite the committed review.

`get_moderation_context` requires a claimed active review or actual pending appeal,
plus a written justification of at least 20 characters. Each read is audited with
its exact cursor and returned count. Up to 20 messages are returned per explicitly
requested page, labeled reporting/reported participant. No sender IDs, profiles,
votes, photos or storage paths are returned. Resolved cases do not grant continuing
message access. No hidden personal information is fetched and then merely hidden
by CSS.

Trusted owner-only staff revocation prevents new staff operations. An abandoned
case can be reassigned with a revision, eligible replacement and recorded rationale.
There is no browser role-management interface or user-metadata escalation.

Moderator photo inspection is **not implemented**. The existing peer/owner photo
authorization remains unchanged; a future purpose-bound, audited moderation media
gateway needs a separately reviewed design. Do not use service keys or public
Storage access as a workaround for a photo report.

## Sanctions, timing and relationship holds

`decide_moderation_report` requires a claimed case, fresh revision, private rationale
and explicit confirmation. Choices are no action, 24 hours, 7 days, 30 days or
permanent ban. There is no strike counter or automatic sanction based on report
quantity. The responsible moderator and decision are retained in the audit.

Suspensions last 86,400 / 604,800 / 2,592,000 elapsed seconds from a post-lock server
instant. UTC arithmetic prevents DST from changing these durations. They are
independent of the daily conversation policy, which remains next-day 20:00
Bucharest calendar time. At the exact suspension end, the access predicate is no
longer restricted. A gated reconciliation records expiry and captures a new
matching input version. Matching remains conservatively restricted in immutable
facts until that reconciliation; missing history is never treated as zero.

The existing pair authorization predicate now includes active moderation holds.
Messaging, progress, disclosure, votes, peer photos and owner photo authorization
therefore deny access while restricted. Already viewed/downloaded information
cannot be recalled. Otherwise-active permanent Connections are preserved during a
temporary hold. When it ends/overturns, access returns only if every remaining
Auth, legacy safety, Block, enrollment, consent and lifecycle check permits it.
Existing bilateral approvals are not fabricated or automatically granted.

Temporary chats never gain time during a hold. At their original deadline the
existing finalizer still resolves them; a restricted pair cannot create a new
Connection. Existing terminal closures remain terminal. Permanent bans close
relationships and invalidate unpublished inputs. Overturning a ban does not reopen
those relationships or recreate consent/history.

Legacy `matching_account_state` restrictions are separate and never cleared by
expiry or appeal. The implementation does not set Supabase Auth bans, which would
prevent login and appeals. Private permanent sanctions deny matching and
interactions while preserving authenticated access to the safety center.

Expiry/review preserves intentional Pause. If participation remains enabled, its
next eligible date moves forward using the existing strict 19:55 Bucharest rule;
no retroactive cutoff entry occurs. The existing bounded matching tick can reconcile
up to 32 due users and return recovery-pending before proceeding. A synthetic tick
is limited to its registered cohort. No real scheduler is enabled. Expiry also
reconciles on an authorized self safety-center read.

## Appeals and notices

`submit_safety_appeal` accepts only the caller's sanction and one ordinary appeal,
including after expiry or a permanent ban. A committed retry returns the receipt;
a new second appeal is rejected. The UI explains a seven-day human-review target
without promising an automated deadline.

`review_safety_appeal` supports uphold, reduce or overturn with revision,
confirmation and rationale. A different eligible moderator is required when one
exists. A singleton fallback is recorded and disclosed to the appellant. Expired,
overturned or independently restricted states cannot be silently reinstated or
cleared. Reductions run from the original start, must be shorter, and may have
already elapsed. No terminal relationship is reopened.

Exceptional reconsideration is a separate backend permission, explicit flag and
longer justification (50 characters). It appends a new audit decision, rather than
rewriting history. The ordinary UI does not expose exceptional privileges. It
does not grant a standing right to browse resolved-case messages.

`get_my_safety_center` returns only own generic notices and paginated sanction
history. Notice content includes duration, expiry and appeal instructions, not
reporter/reason/evidence. Appeals remain reachable through AuthProvider independently
of profile-completion routing at `/app/safety`. Recovery and sign-out clear access.

## Concurrency and delivery

All new mutations acquire the existing transaction advisory gate `(2101,1)` before
row locks. READ COMMITTED and deterministic relationship ordering are retained.
Auth and staff authority are checked after gate acquisition, so a restriction
committed while waiting cannot authorize stale evidence access. Receipt lookup,
revision checks, decisions, notices and audit records commit together. Solver work
remains outside these transactions; no matching algorithm changes were made.

Matching facts capture a new version and invalidate an unpublished generation on a
new restriction. The existing publisher must revalidate/recompute the entire
applicable graph. Published assignments/fairness history remain actual assignments;
closing them for safety does not create a replacement match or erase burden.

The email boundary has two-minute fenced leases, at most ten jobs per claim and
five attempts. A stale token cannot acknowledge a newer lease. A delivered retry
is stable. A crash after sending but before acknowledgement requires provider
idempotency on the durable job ID; database receipts alone cannot prove exactly-once
external delivery. No hosted provider, sender configuration, scheduler or actual
email send exists. Subjects and fake-provider bodies are generic and direct users
to authenticated Safety and support. No recipient, token, raw provider error or
private job contents are logged.

## Preservation and tests

All four new migrations were rehearsed and applied **locally**: 51 applied in
total. Final read-only checks verified the four stored migration-source digests,
all 47 original files unchanged, six protected accounts, zero synthetic scopes,
zero records remaining in all eight new safety tables, and publication disabled.
No migration or runtime source changed after its final relevant check.

Final successful executions (Node counts include parent tests):

| Reviewed inventory | Passed | Failed | Skipped | Cancelled |
| --- | ---: | ---: | ---: | ---: |
| Phase 5: eight explicit test files, serial combined execution | 71 | 0 | 0 | 0 |
| Existing pure regressions: 42 explicitly reviewed files | 419 | 0 | 4 | 0 |
| Existing database regressions: 16 explicitly reviewed files | 157 | 0 | 0 | 0 |
| Full private photo/gallery/bilateral/Connections integration: five files | 59 | 0 | 0 | 0 |
| Existing mock browser regressions: five files | 33 | 0 | 0 | 0 |
| **Total distinct checks across these inventories** | **739** | **0** | **4** | **0** |

The 16-file historical database run completed at migration 50. The final Phase 5
inventory and complete media integration ran after staff migration 51; that last
migration affects new safety/staff functions only. The full 157-check historical
inventory was not unnecessarily repeated after that narrowly tested change.

The nine new genuine independent-session races cover duplicate reports, competing
claims, Auth restriction during a gate wait, competing decisions, both send/sanction
orders, Block/vote, End/Block, and ban/finalization. No deadlock was observed.
Other checks cover elapsed suspension durations across both DST transitions,
expired and permanent appeals, reduction/overturn, independent/singleton review,
cutoff/future-round exclusions, consent withdrawal during a hold, history
pagination, staff offboarding, mixed-scope cleanup rejection, private-table
permissions, actual fresh GoTrue JWT RPC calls, stale UI responses and email lease
fencing/five-attempt failure. Fake email tests send no network email.

The safety browser tests use the isolated DEV model. Fresh GoTrue JWT integration
checks actual report, self-center, queue, claim and context RPCs; the complete
sanction/appeal transitions are tested against real PostgreSQL authenticated-role
contracts with controlled synthetic clocks. A single real-browser-to-database
moderator sanction/appeal journey and hosted delivery are not claimed verified.

TypeScript (`tsc -b`), lint, Vite production build and Git whitespace checks passed.
Lint retains only the pre-existing unused `privateClient` warning in excluded
`tests/rpc-security-test.mjs`. The build retains the existing >500 kB chunk warning
(current main bundle 684.67 kB, gzip 195.09 kB) and Tailwind/Rolldown timing advice.
No new lint warning remains. The synthetic safety preview is absent from the
production bundle. Solver source/guard, package files, Supabase configuration and
Vite configuration are unchanged.

Earlier development failures were not counted as passing: the initial SQL run
had 17 passed/6 failed due to the appeal alias (corrected forward-only); an early
UI run had 1 passed/7 failed due to select accessible names (corrected). Initial
browser startup attempts timed out, including a concurrent run with 13 passed and
1 cancelled; the final serial 71-check run completed without cancellation. A
sandbox-restricted pure-test attempt could not bind local test listeners and was
stopped without a complete aggregate; the permitted local-listener rerun is the
419/0/4 result above. No existing owner service or Docker mapping was changed.

The four skips are unchanged historical tests in `tests/matching-worker.test.mjs`
for the old strict D2 visibility/full-duration protocol, old fairness reconciliation
and automatic real finalization. They are not passes. Current operational-admission
and fairness behavior is covered by the reviewed database regressions; neither
those tests nor this phase activate real publication. Unsafe legacy global
snapshot/admission races, unreviewed RPC/security suites and the owner's acceptance
entry point were not run.

The migration runner and database suites compare aggregate full-row fingerprints
entirely in memory under the owner's preservation-read authorization. IDs, values
and hashes are not printed or persisted. Auth activity timestamps remain strict;
they are not normalized or exempted. Existing migration sources and old ledger
entries are compared independently. Fixture users are fresh random identities
registered after their scope's provenance floor; only those members are passed to
login, snapshots, sanctions or relationships.

Safety fixture teardown proves scope membership and rejects mixed moderation
ownership before deletion. Safety rows are removed while the registry exists;
then the established operational cleanup removes only that cohort. Each stage is
transactional; a failure stops rather than triggering global cleanup. No existing
development user or backup is used. Controlled function clocks are restored before
the transaction commits; no authenticated time override exists.

Unsafe legacy global snapshot/admission tests are excluded. The owner's new
acceptance entry point is not executed automatically. The reviewed standalone
components are tested independently.

## Policy and beta launch gates

- **Implemented locally:** reports, distinct Block, private queue/context audit,
  manual sanctions/holds, notices, appeals, staff operations and fake-only email
  interface, subject to the final evidence below.
- **Not activated:** real-user publication/scheduling, real moderators on the six
  accounts, hosted email, Cloud, Netlify, DNS, monitoring providers or deployment.
- **Phase 6 dependency:** evidence retention periods, erasure handling, legal
  investigation holds and staff/audit retention need owner/legal decisions. No
  indefinite retention policy or automatic deletion schedule is invented. Current
  restrictive FKs intentionally block unsupported erasure cascades.
- **Before beta launch:** appoint eligible trained human reviewers, decide
  reporting escalation/coverage and emergencies, review notice/copy and retention,
  secure remote staff authentication/audit access, configure durable backend email
  and monitoring, rehearse failures/backups and validate a separate clean beta
  environment. Case descriptions/messages can contain sensitive user-written text;
  justified access does not eliminate staff confidentiality obligations.
- **Media review deferred:** design a purpose-bound moderation photo gateway;
  never widen peer/Storage access for staff convenience.
- The small beta size is not an application population limit. Global locking,
  bounded queues/batches and the unchanged 128-user solver guard remain practical
  scaling constraints; this phase makes no new capacity claim.

**Recommendation:** local owner acceptance only after the final checks below pass;
NO-GO for live beta deployment/production activation on the strength of these local
tests alone. No legal/GDPR compliance claim is made.

## One consolidated owner acceptance

From the repository in PowerShell, run only:

```powershell
node .\scripts\beyuno-safety-acceptance.mjs --local-synthetic-safety acceptance
```

The workflow checks local identity/API/seal, creates only registered fresh cohorts,
tests reports without messages, moderation, holds, appeals, private photo denial,
concurrent races, fake email delivery and isolated headless desktop/mobile UI. It
cleans exact synthetic scopes and checks strict protected equality. It uses its
own ephemeral loopback browser server; no existing developer login is needed.

Expected success includes `owner_acceptance_passed: true`,
`protected_full_rows_equal: true`, `synthetic_cleanup: true`,
`production_enabled: false`, zero failed/skipped/cancelled checks. If it fails,
stop and retain the sanitized result; do not reset, restore timestamps or broadly
clean the database. This command has been provided for the owner and has not been
automatically run during implementation.
