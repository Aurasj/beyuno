# Public Open Beta and Google OAuth — local release 64

The owner approved LOCAL implementation. Cloud baseline remains63; no hosted
installation, provider configuration, credential change, deployment or activation
is authorised by this document. Checkpoint `0ba57ccb2b2c22250fe242fe2ab0332bac002344`
and protected Alex–Mira state are preserved. Agent 1 owns matching TLS/capability
work; this change does not qualify matching connectivity or publication.

## Admission contract

Ordinary registration is public, free and18+, without invitation codes, invitation
rows or per-user owner approval. Existing invitation tables/history are preserved
but no longer decide new public admission. SQL policy starts CLOSED. Auth's global
signup switch, Google provider configuration and compiled backend service controls
are independent gates. A public JSON file or UI flag cannot open server admission.

Email/password creation validates the actual declared birth date, age confirmation,
current Terms version/hash/acceptance and separate Privacy version/hash/acknowledgment
in BOTH the Auth hook and insertion trigger. Email confirmation is still required
before application access. Only trusted Auth provider metadata selects the method.

Google authenticates identity; it does not create an admitted dating profile.
A new Google identity enters private pending registration for at most seven days.
It has no profile, beta admission, app table access or automatic matching entry.
Completion verifies the live Auth session, actual verified Google identity/email,
server adult date and exact current legal choices. One locked transaction records
both legal references and creates the profile/admission. Duplicate same-request
completion is idempotent; conflicting payloads, stale legal versions, expired
registrations and revoked/suspended/deleting sessions fail closed. No user metadata
flag counts as completed registration. No Google profile picture is imported.

Onboarding, explicit sensitive-preference consent, disclosure/photo consent and
existing matching safety/fairness/cutoff rules remain independent. The historical
matching round permit and32-person bound remain unchanged: opening registration
alone does not release any round or establish automatic daily publication.

Closing registration can preserve Google authentication for existing accounts.
It prevents new registrations/completions without disabling existing accounts.
The owner-only configure_public_registration procedure controls this distinction;
its arguments and legal version/hash requirements are in the migration candidate.
Do not write its table directly or enable it before the separately approved release.

## Frontend and recovery

The existing client uses PKCE, persistent Supabase sessions and the exact canonical
`https://beyuno.example.invalid/auth/callback`. SDK authorization URLs must target the
pinned Supabase project, exact callback and one S256 challenge. No arbitrary return
URL or provider secret is accepted. SDK initialization consumes the callback before
query/fragment removal. OAuth errors are generic and never reflect provider tokens
or raw error text. Pending identities route to the existing signup screen.

Privacy acknowledgment is separate from Terms acceptance and from sensitive-data
consent. Legal content is reloaded before submission; changed/withdrawn versions
clear both choices. An uncertain Google completion requires a status reload rather
than automatic retry. Authentication cancellation is not successful registration.

Password/email recovery retains its event-based, short-lived reset authorization.
A reset-path PKCE code is only an intent hint; only a valid PASSWORD_RECOVERY event
can grant reset permission. Cross-browser/PWA storage isolation can prevent a PKCE
exchange: do not copy verifiers through URLs or weaken verification to avoid it.
Real Android/iPhone standalone acceptance remains required.

Google-only or genuinely linked Google accounts can explicitly reauthenticate for
account deletion. The five-minute navigation intent contains identifiers/timestamps
only. Returning through the callback never dispatches deletion. A new verified
session/fresh OAuth AMR plus a second DELETE/checkbox action is required; SQL keeps
the existing live-session, ownership and deletion-evidence checks. The old password
path is preserved. Provider-managed deletion remains distinct from physical proof.

## Pending identity cleanup

`private.expire_pending_public_registrations(limit)` is an explicit owner-only
bounded action (maximum25), not an installed schedule. It fences expired records,
revokes sessions and queues the existing account-erasure journal. It does NOT claim
Auth/Storage erasure or remove unknown data. The privacy worker's actual erasure and
retention verification must finish the request. Review pending jobs at least daily
when public admission is open; investigation/escalation is required for uncertainty.
Do not publish a guaranteed seven-day physical/Auth erasure deadline.

## Exact local artifacts and independent checks

- Source/pin: scripts/open-beta/candidate.json; migration20261112223115.
- Installer builder: scripts/open-beta/installation.mjs (local only).
- Prepared installation directory: `.local/beta-readiness/open-beta64-final-candidate-20261113`.
  Manifest SHA-256: `2f7d1f95a94c9766977600f68ad2d5eaa607489d991cca0e9be1eaca2e5b1195`.
  Earlier open-beta64 reviewed/qualified folders are superseded: the final installer
  canonicalizes PostgreSQL argument separators for accurate ACL comparison; it does
  not change source/grants. The final exact-artifact SQL tests passed.
- Fresh activity + preflight, one atomic source-and-ledger install, independent
  read-only verifier and read-only reconciliation are separate artifacts.
- New backend packages require64. Frozen reviewed matching63 packages retain63;
  do not use one after installing64. All installed historical sources remain unchanged.

The disposable PostgreSQL fixture is reduced, not a clone of Supabase Auth/Google.
It executes the exact generated installer and verifier without rewriting their SQL.
Real provider, SMTP, Cloud RLS and device acceptance are not proven by this fixture.

## Minimum separately authorised hosted sequence

1. Complete/reconcile any active matching acceptance session first. Verify current
   exact ledger63/fingerprint, healthy project, accepted compiled-disabled functions,
   closed Auth/application gates, unchanged restricted roles and empty preservation
   counts. Stop on any mismatch, uncertain client activity or lock.
2. Owner approves the pinned migration64 CLOSED installation only. Run prepared
   activity/preflight, installer ONCE, then independent64 verification. No signup,
   beta initialization, legal metadata, provider configuration or matching activation.
   On failure/unknown outcome reconcile the actual63/64 prefix read-only; do not retry,
   repair history or automatically undo a committed migration.
3. Owner approves exact EN/RO Open Beta legal texts in
   docs/legal-drafts/open-beta-20261112 after Article9/10, provider-account/transfer
   and enforceable retention decisions. Prepare a separate legal TRANSITION package:
   append new English metadata, atomically deactivate the old pair, preserve all
   document IDs/acceptances and bind exact new hashes. The old initial ledger58 legal
   installer is not suitable. Publication/configuration remains separate approval.
4. Owner configures Google privately as below, keeps global signup closed, and
   verifies existing Resend SMTP confirmation/recovery delivery in a separately
   authorised coordinated acceptance. Google skips extra email confirmation only
   when Supabase actually confirms the verified provider identity.
5. Review/install no new LOGINs implicitly. Provision only separately approved
   restricted services; qualify actual hosted connections/SET LOCAL ROLE/capabilities.
   Deploy reviewed64 backend/frontend packages disabled. Preserve secret boundaries,
   Free quotas and release seals. No paid service or billing change is required.
6. Separately authorise clean beta initialization, approved legal release publication,
   SQL public registration configuration and Auth signup activation. All matching,
   photo, email/push delivery and cleanup dispatch require their own reviewed controls.
   Run one coordinated consenting-user acceptance, then approve public release.

Emergency closure: separately approved owner closure of SQL registration policy
and Auth signup switch, retaining Google login where safe. Preserve accounts,
consent history, revocation and cleanup debts. Frontend rollback alone cannot undo
or close server registration; do not downgrade the database by deleting migration64.

## Exact Google Dashboard configuration (manual, not performed)

Google Auth Platform: a dedicated Web application client for Beyuno is recommended
in the existing free Google project. Reusing an another application client shares secret rotation
and callback risk; never remove its existing callbacks or change shared branding
without review. A new Web client in that project still shares its consent branding.

- Authorised JavaScript origin: https://beyuno.example.invalid
- Authorised redirect URI: https://exampleprojectrefabc.supabase.co/auth/v1/callback
- Basic identity only: openid/email/profile; no Gmail, Contacts, Photos or offline
  Google access requirement. Do not request Google birthday information.
- External audience. Testing/test users may be used ONLY for controlled acceptance;
  a public launch needs the appropriate Google Production audience/publishing status.
  Check actual Google verification/branding requirements; do not assume approval.
- Supabase Authentication Google provider: enter client ID/secret privately; preserve
  nonce and verified-email protections. No Google secret belongs in VITE variables,
  Netlify, Git, browser storage or logs. This flow needs no frontend Google SDK/key.
- Supabase Site URL: https://beyuno.example.invalid
- Exact application redirects: https://beyuno.example.invalid/auth/callback and existing
  https://beyuno.example.invalid/reset-password. No broad production preview wildcards.
- PWA uses the Web client; Android/iOS native OAuth clients are not needed for this PWA.

## Validation build safety

The local dist build used a synthetic public Supabase key for offline browser tests.
It is NOT a production deployment artifact. Rebuild with the existing verified
production public variables before any separately authorised frontend deployment.
No backend secret or local Supabase/photo endpoint was found in the production JS
scan. Backend disabled code is packaged separately in
`.local/beta-readiness/open-beta64-backend-disabled-20261113`; no credentials or
readiness controls were generated or loaded.

## Acceptance required before claiming readiness

Email signup/confirmation/recovery; Google new and existing/linked accounts;
closed registration/direct API denial; underage/missing/stale legal choices;
pending account RLS/RPC denial; separate sensitive consent; onboarding; actual
matching at19:55/20:00 Bucharest; chat/reconnect/Discover/Keep/Connections;
private-photo approval/revocation and deletion; moderation/push; expiry/cleanup;
real Android/iPhone standalone callback, persistence and installation.
Mocked Chromium and local SQL results must be reported separately from live results.
