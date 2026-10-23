# Phases 3.1.3C and 3.1.3D — Interests and informed disclosure

> **Photo notice correction, 2026-10-22 (offline, not applied):** The frontend
> now expects `profile-disclosure-notice-v2`. The pending forward-only migration
> `supabase/pending-migrations/20261022020000_disclosure_photo_notice.sql` serves
> that exact text. Historical v1 descriptions below remain implementation history.

## Pending v2 photo wording correction

The corrected photo paragraphs are:

> Your profile photos are private by default. Reaching Level 4 does not share them
> automatically. In an eligible conversation, sharing requires separate approval
> from both of you to share your current photos with each other.
>
> You can withdraw your photo approval in that conversation. This stops future
> authorized photo access, but cannot take back photos someone has already seen
> or saved.

Level 4 now says: “Photo-sharing eligibility only; photos stay private until you
both approve.” Levels 1–3, their milestones, identity fields and the underlying
`automatic-profile-disclosure-v1` authorization policy are unchanged.

A version-only bump would silently disable existing informed v1 enrollments and
their cutoff evidence. The correction therefore explicitly recognizes only v1
and v2 for that unchanged policy in `profile_disclosure_active` and
`disclosure_revision_at`. Revoked enrollment stays revoked; the latest event,
strict cutoff comparison, fixture origin/round and all other checks are retained.
No consent, event, receipt, notice session, timestamp or revision is rewritten.
An existing v1 acceptance is **not** acceptance of v2. No fresh decision or forced
withdrawal/re-enrollment is required from an already enrolled person.

New enrollment, or voluntary re-enrollment after withdrawal, still uses the
existing unchecked choice and affirmative submit with an exact current v2 notice,
preview, self-owned unexpired unused token and expected revision. Old v1 tokens
are rejected after upgrade, including a stale v1 enrollment retry; reload the
notice rather than automatically retrying. Old receipt records remain intact.
The status response's `notice_version` identifies the current served notice,
as before; it does not relabel the version stored on a historical acceptance.
Photo approval/revocation, gallery version fences, matching and publication
controls are unchanged.

The candidate replaces four existing functions atomically, preserves their ACLs,
and rejects an unexpected starting notice version. It contains no account/consent
DML, grant change or publication activation. All 51 historical migrations and
privacy migration 52 remain untouched. It is outside the pinned startup inputs
and **must not be applied automatically**.

Rollout requires separate owner review and authorization. The frontend rejects an
old or mismatched backend notice until the corrected backend is installed; do not
disable that exact-content check as a deployment workaround. The subsequent
installation-preparation change extends Dev Mode to exactly the approved 51, 52
and 53 ledger states without changing scenario records. Isolated PostgreSQL
upgrade execution remains owner-run and pending. See the migration-53 section in
`beyuno-privacy-migration-review.md` for its dedicated disposable-validation flag,
installation gates and uncertainty handling. Do not install before those gates pass.
No existing runtime approvals, receipts or source digests were rewritten.

Offline verification: 89 focused unit/contract tests passed; the existing mocked
disclosure browser suite passed all 9 reported entries (eight checks plus parent),
with external/API requests blocked. TypeScript/build, lint, JavaScript syntax and
diff whitespace checks passed. Lint retains the pre-existing `privateClient`
warning; Vite retains its large-chunk advisory. Original migration/config/seed
pins and migration 52's approved SHA-256 matched. These are source/fake/UI checks,
not PostgreSQL execution or live consent-state preservation evidence.

Local implementation only. No protected account was enrolled, no existing profile was populated, and real-user matching/publication remains disabled. The six existing developer accounts were excluded from all fixtures. The external private backup was not accessed. No Docker, port, environment, Cloud, Git-history or legal-acceptance changes were made in these phases.

## Sequence and migrations

Phase C was implemented and verified **before** Phase D began: 167 passing tests, zero failures/skips/deferred, TypeScript/lint/build successful. Its independent evidence is `interests-phase-c-test-evidence.json`.

Three forward-only local migrations advanced the ledger from 27 to 30:

1. `20261015030000_profile_interests.sql`: private selections and Level 1 interests disclosure.
2. `20261015040000_informed_disclosure_enrollment.sql`: explicit notice/preview enrollment, withdrawal history and matching eligibility fences.
3. `20261015041000_profile_discovery_conflicts.sql`: application conflicts use HTTP 409 (`PT409`), preserving the authorization, locking, comparisons and receipts of the first two migrations.

The applied earlier migrations were not rewritten. Each migration used a fixed local-only runner, rehearsal with rollback, volume/context checks, preservation comparisons and an atomic migration-ledger entry. Existing profile grants/policies and unrelated function definitions were compared before/after application. The three new files match their applied ledger source exactly. No reset, seed, restore or remote migration was used.

## Phase C inventory

| Files | Purpose |
| --- | --- |
| `src/profile/interests.ts` | Versioned 36-item curated catalog, labels, grouping, max-eight decoder |
| `src/profile/interests-service.ts`, `InterestsEditor.tsx`, `interests.css` | Authenticated own selections, revisions, save/edit/remove-all UI, chips and notice styling |
| `src/pages/ProfilePage.tsx` | Separate interests section; unrelated profile fields unchanged |
| `src/chat/chat-contract.ts`, `PeerDisclosurePanel.tsx` | Allowlisted backend-authorized interest IDs and compact peer chips |
| `src/chat/demo/ChatDemoPage.tsx`, `demo-transport.ts` | Fake authorized interests and empty-interest demonstration |
| `src/profile/demo/InterestsDemoPage.tsx`, `src/app/router.tsx` | Explicit development-only editor preview; extended with a fake notice in D |
| `scripts/profile-interests-migration.mjs` | Exact local additive migration runner |
| `tests/interests.test.mjs`, `interests-db.test.mjs`, `interests-browser.test.mjs` | Catalog, validation, own RPCs, disclosure and editor verification |
| Existing chat-disclosure/profile-page tests and disclosure fixture helpers | Updated projections and component import stubs |

`private.profile_interests` has one Auth-owned selection per user, `selected_ids text[]`, catalog version, server revision and update time. Missing storage reads as an empty selection/revision zero without inserting anything. The SQL validator rejects unknown IDs, duplicate/null members, malformed dimensions and more than eight selections. No arbitrary free text or sensitive categories are accepted. Empty selections are valid. IDs are stable; labels are presentation data, not user input.

Authenticated self RPCs are `get_my_profile_interests()` and `set_my_profile_interests(p_ids text[], p_expected_revision bigint)`. Neither accepts a user ID. Selections are sorted canonically; stale conflicting saves fail, and an identical immediately retried save can return its already committed revision. The editor disables duplicate submissions and requires a fresh read after an uncertain save. All new self-service requests use a bounded identity-verified RPC helper; account changes invalidate responses.

The table is in the private schema with RLS enabled and direct privileges revoked from PUBLIC, anon, authenticated, service_role and matching_shadow_worker. No public profile column or peer-readable profile grant was introduced.

### Disclosure contract

The existing authenticated `get_conversation_disclosure(p_conversation uuid)` remains the only peer-data boundary. It still calls the existing conversation authorization/progress functions. The client cannot choose a peer, milestone, field list or enrollment state.

| Backend level | Qualifying total / minimum each | Allowed fields |
| --- | --- | --- |
| 0 | Below first reciprocal milestone | `{}` |
| 1 | 5 / 2 | `interests` (possibly `[]`) |
| 2 | 10 / 4 | Interests, first name, computed age |
| 3 | 15 / 6 | Previous fields plus nonempty biography |
| 4 | 20 / 8 | Same non-photo fields; `photo_access = false` |

Both participants need valid current disclosure enrollment. Enrollment alone cannot bypass message milestones; message counts alone cannot bypass enrollment. The 9+1 example stays at Level 0. Empty interests produce an empty-state message, never invented interests. The frontend decoder allows only catalog IDs actually returned by the disclosure RPC at an appropriate level, never progress-derived fields. No DOB, city, email, user identifier, photograph or image URL is rendered. Existing send/refresh/focus scheduling, request epochs and fail-closed clearing apply to interests too.

## Phase D inventory

| Files | Purpose |
| --- | --- |
| `src/profile/disclosure-notice.ts` | Exact versioned plain-language notice and unselected affirmative choice copy |
| `src/profile/disclosure-enrollment-service.ts` | Strict notice/status decoding; self-scoped load/enroll/revoke RPC calls |
| `src/profile/member-rpc.ts` | Fifteen-second bound including identity verification, request abort and sanitized errors |
| `src/profile/DisclosureEnrollmentPanel.tsx` | Notice, own profile preview, optional choice, skip, status, withdrawal and fresh reenrollment |
| `src/pages/DisclosureEnrollmentPage.tsx`, router and Settings | Protected `/app/disclosure` review surface and Settings link |
| `src/pages/OnboardingPage.tsx` | Just-completed setup continues to optional disclosure review; existing progress stays intact |
| `scripts/informed-disclosure-migration.mjs`, `profile-discovery-conflict-migration.mjs` | Exact local-only migration/preservation checks |
| `scripts/matching-worker-fixtures.mjs`, `chat-local-fixture.mjs` | Explicit new-user test enrollment and exact fixture-only resets/cleanup |
| `tests/disclosure-enrollment.test.mjs`, `disclosure-enrollment-db.test.mjs`, `disclosure-enrollment-browser.test.mjs` | Notice, own preview, choice, races, matching fences, privacy and responsive UI |
| `scripts/profile-discovery-acceptance.mjs`, `tests/profile-discovery-acceptance.test.mjs` | One owner-invoked real Auth/browser/RPC consolidated workflow and safe command parser |
| Existing onboarding-wizard, reveal-progress fixtures and disclosure acceptance helper | Revised destination/assertions; existing unrelated behavior preserved |

### Notice and affirmative choice

The notice version is **`profile-disclosure-notice-v1`**, separate from Terms/Privacy versions and from the existing field policy `automatic-profile-disclosure-v1`. Terms acceptance is never enrollment. The server serves the exact notice and the caller's own allowlisted preview, with the same milestone explanations shown by the UI. The frontend verifies the complete canonical notice, not only a title/version string. Unsupported notice content fails closed.

The notice explains automatic Levels 1–3 without per-milestone confirmations, reciprocal message thresholds, participant-only access, private conversations, biography cautions, limits on recalling already seen information, and separate future per-conversation mutual photo approval. Level 4 never grants actual photo access. Pause is explicitly distinct from withdrawal.

The checkbox starts unchecked, is cleared after focus refresh/reload and does not write anything on its own. The separate submit action is disabled until explicitly checked. Skip leaves the user unenrolled. Just-completed onboarding opens this optional surface; already completed accounts are not forced through setup again. Profile/interests edits are available before choosing. Existing developer users get no inferred consent, rewritten legal acceptance or automatic enrollment.

### Exact backend operations

- `get_my_profile_disclosure_enrollment()` returns only the caller's current active state, revision, current notice version and acceptance/revocation timestamps.
- `get_profile_disclosure_notice()` serves the notice, own preview, eligibility, current enrollment and a server-created ten-minute notice token. An ineligible profile gets no usable token. Tokens are never placed in URLs, DOM attributes, logs or evidence.
- `enroll_profile_disclosure(p_notice_version text, p_notice_token uuid, p_expected_revision bigint, p_request_id uuid, p_confirm boolean)` requires a verified caller, the current notice, literal affirmative confirmation and a self-owned unused grant. The grant binds the exact notice digest, own preview digest and prior enrollment revision. Profile safety/completion, expiry and all evidence are rechecked while holding the existing global gate. A changed preview requires reviewing again.
- Existing `revoke_profile_disclosure_enrollment()` remains the self-scoped withdrawal operation. Its existing function definition was preserved; the enrollment guards/history now support the new origin. Withdrawal stops subsequent peer disclosure responses in both directions, while authorized messages, progress, Pause status and relationship lifecycle remain intact.

Enrollment requires a confirmed nonanonymous adult with a completed profile and an authoritative unrestricted safety row. It never creates matching participation or a match. An incomplete or restricted user cannot enroll even using a previously served grant. There is no cross-user parameter, browser safety override or arbitrary privileged enrollment API.

### Private evidence and authorization

`private.profile_disclosure_enrollments` now distinguishes `informed_self` from the existing `synthetic_fixture` origin. Constraints require consistent provenance: informed enrollment has notice/preview/token evidence and no fixture round; fixture enrollment has registered round provenance and no fabricated real-consent evidence. No enrollment backfill was performed.

New private tables:

| Entity | Key and contents | Important rules |
| --- | --- | --- |
| `disclosure_notice_sessions` | Server UUID; user FK; notice/preview digests; expected revision; created/expiry/used timestamps | Own single-use grant, ten-minute validity, no raw profile copy or IP/UA; indexed by user/creation |
| `disclosure_enrollment_events` | `(user_id, revision)`; active/origin/policy/notice; occurrence and admission instants | Immutable history for cutoff reconstruction; indexed by user/admission/revision |
| `disclosure_enrollment_receipts` | `(user_id, request_id)`; request hash; original outcome/time | Same request returns its original receipt, conflicting reuse rejected; never reapplies enrollment |

RLS is enabled and direct table access revoked for all browser/service/worker roles. Only the narrow authenticated public functions are granted EXECUTE. New private helpers have default EXECUTE revoked. SECURITY DEFINER functions use fixed schema-qualified SQL and an empty search path. Existing private-schema exposure, profile RLS, message authorization and photo denial remain unchanged.

User FKs in the new consent evidence tables use RESTRICT: account erasure must deliberately handle consent evidence through an approved future policy. No retention interval, automatic purge or broad cascade was invented. Only owner-authorized cleanup of proven **new** registered synthetic users is allowed by the fixture cleanup helper.

### Concurrency, retry and matching eligibility

Enrollment uses the existing transaction-scoped global advisory gate `(2101,1)`, then the caller's enrollment and notice grant rows. Revision checks and unique receipt keys serialize competing requests. The real-session test requires two independent authenticated SQL sessions to actually wait for the gate, then observes one committed revision and one HTTP-conflict SQL result, with no deadlock or lock timeout.

An old committed receipt may report an earlier active revision after withdrawal. It is historical evidence only: replay does not change current enrollment. UI writes therefore always reload current state. Ambiguous/time-limited requests clear cached status and require reload. Reenrollment requires a freshly served notice/preview, unchecked choice and new explicit action; no automatic restoration occurs.

Future matching eligibility is gated without rewriting immutable profile/preference input facts:

- `matching_round_participants.disclosure_revision` records the active enrollment revision reconstructed **strictly before cutoff** from the event ledger.
- Unenrolled-at-cutoff participants are marked `disclosure_unenrolled`. Enrolling after cutoff cannot add them to that frozen round.
- Export requires the captured revision to remain active/current. Precompute export also excludes unenrolled users.
- Post-cutoff enrollment changes withdraw unpublished participant inputs, alter worker/private publication evidence and use existing source-boundary/whole-round invalidation triggers. The entire obsolete proposal must be recomputed; no invalid-pair dropping was added.
- Start/Resume still record explicit matching intent through the existing RPCs; they are not live publication. Actual eligibility/export now also requires disclosure enrollment. Neither enrollment nor reenrollment turns matching on. For an already opted-in person, a fresh choice can qualify only for a later permitted cutoff.

Synthetic tests explicitly enroll only newly created fixture users **before** their test snapshot. The chat/disclosure fixture then removes only that new scope's test enrollment after its synthetic batch is admitted, so missing-enrollment behavior can be tested independently. This privileged fixture-only reset is not a normal withdrawal or permission to alter existing accounts. Production publication remains disabled.

## Verification and preservation

Final counts and commands are recorded in `interests-and-disclosure-onboarding-test-evidence.json`. Browser checks use the existing installed Chromium runtime; no package was installed. Mock demo tests block all requests except their ephemeral Vite origin. Database tests use actual local GoTrue JWTs/PostgREST and independent SQL sessions. The consolidated owner workflow below was **not** executed automatically.

Migration checks compared full-row aggregate fingerprints of Auth users, profiles, preferences, legal documents/acceptances, safety and participation, plus input heads/versions, history epoch and blocks. No protected values or identifiers were logged. Each migration and final synthetic fixture run passed its own before/after preservation comparison. However, the last comparison to the original pre-C baseline **did not pass full Auth-row equality**: the `users` aggregate changed while `auth_identity` (all Auth fields except `updated_at` and `last_sign_in_at`) and every other protected section remained identical. Thus a change is confined to those Auth activity timestamps; exact preservation must not be reported as passed.

Read-only Auth log inspection found eight protected-account-related events in a two-hour window, including two token requests. This supports the presence of account activity but does not conclusively attribute the timestamp change to a particular operation. No private identities/log contents were printed and no timestamps were restored. Further database test activity stopped when the original-baseline mismatch was detected. Owner review of this preservation limitation remains necessary.

The original complete 27-entry migration ledger checksum and original migration source SHA-256 still match. The three new source files match their ledger statements. Existing profile grants/policies also remain identical. Unrelated function definitions were compared during application.

After tests: exactly six Auth users and 30 migrations; zero fixture scopes, conversations, daily matches, messages, profile interests, enrollments, notice sessions, enrollment events and enrollment receipts. Thus no protected user received a new interest/enrollment record. No backup was accessed and no production publisher, scheduler or privileged frontend credential was introduced.

### Defects found during verification

- Reenrollment initially used an upsert whose BEFORE INSERT guard rejected the conflict path; corrected before migration application to distinct insert/update paths.
- Exact negative HTTP assertions exposed local API 504 responses after approximately 60 seconds for ordinary application conflicts previously expressed as SQLSTATE `40001`. This was directly observed; an internal gateway retry cause was not proven. Forward migration `20261015041000` uses explicit `PT409` application conflicts and focused tests assert the actual error code/status. True database serialization failures and older matching RPCs were not changed.
- New self-service RPC calls now bound identity checks and network operations to fifteen seconds and never assume a timed-out write rolled back.
- Mock-browser cold navigation exceeded an eight-second action budget once. Navigation uses a separate thirty-second limit; action assertions remain bounded. No feature assertion was removed.
- An added restricted-enrollment test initially attempted a synthetic safety change using the real clock and hit the existing monotonic matching-history guard (`22023`). The fixture was corrected to use the established transaction-scoped synthetic clock helper; its independent rerun passed all 19 enrollment tests. The guard and production clock were not changed.
- Newly introduced lint warnings were fixed; the existing unused `privateClient` warning remains. Vite retains its existing >500 kB chunk warning and callback timing notice.

### Limits and deferred work

The served token demonstrates delivery of a specific notice/preview to the verified account, not human attention or comprehension. This is a product enrollment choice, not a claim that the application's legal basis or GDPR obligations have been reviewed. Historic Terms/Privacy records remain separate and unchanged. Full legal-basis and erasure/retention review remains necessary before public launch.

No push/realtime revocation system was added: remote changes are observed by the existing authorized send/refresh/focus reads, which clear data when denial is observed. Information already viewed cannot reliably be recalled. Biography remains volunteered plain text; no claim of automatic semantic removal of sensitive content is made. Photos, photo consent, actual matching activation, Keep/Let go UI and future roadmap work remain deferred.

## ONE consolidated owner acceptance workflow

Prerequisites: the existing local Docker/Supabase stack is healthy, API is exactly `http://127.0.0.1:55321`, the existing publishable frontend configuration is intact, no other synthetic fixture is active, and the already installed Chromium runtime is available. Do not use an existing developer login for this workflow. It provisions two new scope-proven users, keeps their random credentials in memory, and runs normal authenticated browser pages plus authenticated peer RPCs.

Review the final Auth activity fingerprint limitation above before proceeding. Concurrent use or automatic refresh by an existing developer session can also make this workflow's strict full-row preservation check fail; it must never repair or conceal such a difference.

Run from PowerShell:

```powershell
# Run from the repository root.
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $env:LOCALAPPDATA 'ms-playwright'
node .\scripts\profile-discovery-acceptance.mjs --local-synthetic-profile-discovery acceptance
```

The command opens its own **headless** browser against an ephemeral `http://127.0.0.1:<allocated-port>` Vite server. There is no fixed frontend port to enter or credentials to copy. Its normal routes are `/login`, `/app/profile`, `/app/disclosure` and `/app/chat/<private-synthetic-conversation>`. The only allowed backend origin is `http://127.0.0.1:55321`; no private conversation URL is printed. No separate dev server is required.

It verifies, in one bounded workflow:

1. Fresh-user normal login and browser saving of Hiking/Reading; peer authenticated own selection.
2. No disclosure before enrollment; served notice/preview and an initially unchecked browser choice. The peer explicitly enrolls using its own authenticated notice grant.
3. Persisted reciprocal messages at 0, 3+2, 6+4, 9+6 and 12+8; refresh shows authorized interests, then first name/age, then biography, with photographs absent throughout.
4. Browser withdrawal; subsequent RPCs deny personal disclosure in both directions and the chat view hides previously shared chips/name.
5. Browser/server shutdown, exact-provenance fixture cleanup and before/after full protected-account fingerprint equality.

Success prints only sanitized true/false results, including `consolidated_acceptance_passed`, `synthetic_cleanup`, `protected_accounts_unchanged` and `production_publication_enabled: false`. It never prints IDs, credentials, notice tokens or profile values. If it fails, stop and report its sanitized error; do not reset, restore or broadly clean anything. Cleanup runs in `finally`; an interrupted process/machine can still require the existing exact-scope recovery procedure. No browser signup/email-confirmation path is exercised by this owner harness: fresh synthetic accounts are created through the existing controlled fixture infrastructure, while the UI login, interest saving, enrollment and withdrawal are real authenticated operations.
