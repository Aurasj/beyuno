# Safety RPC release — owner-gated candidate

Status: **not installed, not deployed, not activated**. This is a forward-only
candidate for the existing ledger-68 production project. It deliberately remains
under `supabase/pending-migrations/`.

## Why this exists

The production hold migration withdrew authenticated EXECUTE from seven public
safety RPCs: member report submission and appeals, plus the moderator queue,
context, claim, report-decision and appeal-review operations. The frontend still
calls these RPCs. The existing private safety tables and SECURITY DEFINER routines
remain present; this candidate restores only the invocation grants after an owner
moderator is safely provisioned.

## Preconditions

Before considering installation:

1. Keep public registration closed and matching publication disabled.
2. Create the real owner Auth account through a separately reviewed, controlled
   owner-account path. Do not fabricate an Auth row, profile, matching state or UUID.
3. Confirm the account is email-confirmed, non-anonymous, not deleted/banned, and
   has a valid, active `private.matching_account_state` row.
4. Using the trusted database-owner session, grant exactly that account the
   moderator role with `private.safety_grant_moderator(owner_uuid, false)`.
   Never grant through browser metadata, a client RPC or service_role.
5. Verify there is exactly one active moderator and that it is the eligible owner.
   The candidate migration independently enforces this precondition and aborts
   before changing ACLs if it is not true.

The SQL grant operation is intentionally not included in the migration: account
identity and moderator appointment are distinct owner-controlled actions.

## What the candidate changes

It revokes PUBLIC, anon and service_role from the seven exact RPC signatures, then
grants EXECUTE to authenticated only. It does not grant direct table access or any
private helper. Every moderator RPC still checks the verified Auth identity and
active moderator record inside the SECURITY DEFINER function. Member report/appeal
RPCs derive the caller from verified Auth and validate their own relationship or
sanction. Anonymous access remains denied.

The migration does not create users, reports, moderators, schedules, email jobs,
matching permits, legal approvals or retention policies. It does not open signup,
activate matching, enable photo processing or deploy Edge Functions.

## Acceptance after a separately authorized installation

- Confirm the seven exact ACLs: authenticated=true, anon=false, PUBLIC=false,
  service_role=false.
- Confirm all seven functions remain SECURITY DEFINER, owned by postgres and use
  an empty search_path.
- With a real owner session, load the safety center and moderation queue.
- With a second controlled test account and a real published test relationship,
  submit a report; confirm the owner can claim it, inspect only justified bounded
  context, and make a manual decision.
- Verify a non-moderator cannot read queue/context or claim/decide/review.
- Verify the reporter cannot access private tables or moderation evidence.
- Verify a sanction creates the expected self-only notice and the owner can process
  one appeal without bypassing independent-review rules.
- Verify actual email delivery separately; this migration does not configure or
  send email.

No public/friends beta should be admitted merely because these grants are restored.
The remaining legal, privacy/retention, deletion-evidence, hosted Edge, delivery,
matching-release and device acceptance gates remain independent.

## Current bootstrap blocker (17 November 2026)

Production registration is closed. The configured `private.check_signup_age` hook
returns a 403 while `private.public_registration_open(...)` is false. Supabase's
Admin `inviteUserByEmail` path invokes the Before User Created hook before it
inserts a new invited user; therefore a Dashboard invitation is not a safe bypass
for this project's current registration hold. Do not temporarily open public
registration to create the owner account.

A dedicated, one-time owner-bootstrap path is required. It must bind to one
owner-approved email, be time-limited and single-use, preserve ordinary age/legal
checks or explicitly document a separately reviewed internal-staff acceptance
basis, and create no beta admission or matching participation. This is a separate
forward-only auth change; it is not part of this RPC ACL candidate. Until it exists,
there is no verified safe way to create the first moderator through the normal
signup/invite route. Do not insert directly into `auth.users` or hand-edit account
state.

## Owner bootstrap candidate

The same branch now includes
`supabase/pending-migrations/20261117130000_one_time_owner_bootstrap.sql`.
It provides a separate first-owner path while the public registration policy stays
disabled. A trusted database-owner session can configure one email digest for at
most 30 minutes. The Auth hook and Auth insertion trigger permit only that exact
email, still require the normal adult declaration and the current active Terms /
Privacy versions and hashes, and atomically consume the bootstrap when the Auth
row is created. It stores no plaintext email in the bootstrap table. The owner
account is not auto-admitted to matching because onboarding remains incomplete.
The migration neither creates the Auth user nor grants moderator; those remain
separate verified actions.

This is a candidate, not installed. It needs PostgreSQL 17 migration testing and
a disposable Auth-hook test before production installation. The owner email and
approval UUID are intentionally not embedded in source. The one-time configure
function is callable only by the trusted postgres owner session.
