# Beyuno launch scope — fast path without weakening safeguards

Status: preparation only. No production registration, matching, Edge dispatch, or
photo processing is activated by this document.

## First release: keep the product promise

Keep the core product path:
- email/password Auth with verified email and adult age declaration;
- completed profile and explicit, separate sensitive-preference consent;
- natural-time daily matching, existing fairness and eligibility rules;
- private chat, progressive disclosure, Keep / Let go and Connections;
- Report, Block, moderator review, notices and appeals;
- account privacy controls and staged deletion with truthful status.

## Defer from the first release

These are optional to the core matching/chat experience and can be re-enabled
later after their own hosted acceptance:
- private photo gallery, photo upload/processing and photo approvals;
- push notifications and device subscriptions;
- operational email automation beyond essential Auth confirmation/recovery;
- automated cleanup schedules and nonessential worker dispatch (retain the
  documented manual bounded review until a verified operator schedule exists).

Do not claim that photo-bearing deletion is supported while photo features are
disabled. Do not leave a live UI entry point that can create photo objects.

## Required before admitting real participants

1. Approve the exact current EN/RO Terms, Privacy and sensitive-preference notice,
   controller/contact details and the actual provider/transfer facts. The active
   database document hashes are not proof of legal review. Resolve the legal basis
   and safeguards for sensitive safety evidence, especially any Article 10 data.
2. Install and verify the reviewed consent/retention/history-erasure release
   candidates at the exact next ledger, then approve their policies separately.
   Establish the real manual retention-review owner and response path. Do not
   promise deletion deadlines the installed workers/providers cannot enforce.
3. Create the first real owner account using the new one-time bootstrap candidate
   while public registration stays closed; confirm email, verify the exact Auth
   identity and account state, then grant exactly one moderator through the
   trusted database-owner path.
4. Install the owner-gated safety RPC candidate only after the sole moderator
   exists. Test member report submission, moderator queue/context/claim/decision,
   appeal submission/review, Block, notices and non-moderator denial.
5. Deploy only ledger-68-compatible, compiled-disabled Edge functions; verify
   handler authentication, read-only connectivity and negative dispatch paths.
   Provision only the exact restricted credentials required; no administrator
   credentials in functions or Netlify.
6. Verify real Auth confirmation and recovery inbox delivery, profile onboarding,
   consent grant/withdrawal, matching eligibility and one controlled date/cohort
   publication. Test chat authorization, expiry, Keep/Let go, Connections and
   account deletion with controlled real accounts.
7. Only then authorize invitation/public admission and a bounded matching round.
   Expand the cohort gradually after observing the first complete cycle.

## Current hard stop

The production project is healthy but currently has zero Auth users, zero active
moderators and public registration disabled. Its latest installed ledger is 68.
The current Auth hook and Auth insertion trigger both reject new accounts while
registration is closed. The owner-bootstrap migration is a pending candidate that
adds a single-use, 30-minute email-digest allowlist for one owner account. It does
not open public signup, create the account, grant moderator, or enroll the owner
in matching. The safety RPC migration is a separate pending candidate and requires
exactly one active eligible moderator.

The exact public EN/RO legal text and policy approvals remain launch dependencies.
The production document hashes and active flags are technical metadata only; they
must not be represented as counsel review. Public signup should remain closed until
the actual final text is approved and the coordinated acceptance passes.

## Verification status

The new owner-bootstrap and safety-RPC contract tests are source-level regression
tests. They do not substitute for PostgreSQL 17 migration execution, real Auth hook
testing, confirmation-email delivery, or a hosted moderation end-to-end run.
No CI pass is claimed until GitHub Actions reports it. No production deployment or
migration has been performed by this candidate.

## Candidate verification update — 17 November 2026

GitHub Actions run 44089255577 passed 13/13 checks: nine source-contract tests
and four PGlite 0.3.16 isolated PostgreSQL tests. The Edge builder is also pinned to
exactly installed ledger 68. The SQL test executed the actual
one-time owner-bootstrap migration, its Before User Created hook function and the
Auth insertion trigger. It verified successful consumption, replay and wrong-email
denial, expired/overlong bootstrap refusal and active-moderator refusal.

This is meaningful migration-level coverage, but the fixture is deliberately
reduced: it is not a complete Supabase Auth/GoTrue project, does not send a real
confirmation email and does not test a real user session or the hosted moderation
journey. Production ledger remains 68; both new migrations remain pending.

The additional SQL acceptance executes the safety-RPC ACL migration in isolated
PostgreSQL. It verifies refusal with zero, multiple or ineligible moderators, then
confirms the seven exact routines become executable by authenticated only after
one eligible moderator exists; anon, service_role and PUBLIC remain denied, and
the SECURITY DEFINER / postgres-owner / empty-search_path properties remain intact.
