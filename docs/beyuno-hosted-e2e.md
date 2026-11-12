Current release dependency: candidate59 now provides inert owner-authorized date/cohort permits. Install only after separate review/approval and ledger58 legal registration; see docs/beyuno-production-release.md. No hosted acceptance has been executed by this continuation.

# Two-user hosted acceptance — one controlled run

Updated 10 November 2026; **not executed or authorized by this file**. Project
`exampleprojectrefabc`, exact HTTPS origin `https://beyuno.example.invalid`, two NEW
disposable users A/B with owner-controlled inboxes. Never use Alex/Mira, personal
photos, existing accounts, direct table inserts or synthetic-identity shortcuts.

Non-mutating commands (no credentials, network, SQL or browser login):

```sh
node scripts/hosted-acceptance.mjs plan
# After authorized real tests, check an owner-private redacted report:
node scripts/hosted-acceptance.mjs verify-evidence /absolute/private/report.json
```

This reuses existing Node tests, Playwright fixtures, RPCs and operational runners.
It is an ordered manual/hosted acceptance suite, not an autonomous Cloud test runner.
The checker verifies completeness and safe report structure, not authenticity of
owner assertions. A green report cannot enable anything. Keep GitHub private.

## Gates before accounts or photo uploads

1. Use the real Edge handoff in `docs/beyuno-real-edge-integration.md`: five
   compiled-disabled real handlers first, then separately approved matching-only
   Supabase secret/read-only acceptance. Netlify receives no private credentials.
   Supabase secrets are project-wide: owner trust-boundary approval is mandatory;
   code allowlists do not provide per-function isolation. No more smoke/canary runs.
2. Choose/approve SMTP sender/provider and domain authentication. Configure Supabase
   Auth confirmation/recovery, exact callback and reset URLs, disable link tracking;
   confirm real inbox delivery before opening controlled account admission. SMTP
   secrets belong only to Supabase, not Vite or app functions. Local validation is
   `validateAuthEmailReadiness`; it performs no configuration or send.
3. Separately approve the pinned migration-57 installer and dedicated push/email/
   privacy LOGINs with exact capability roles and read-only verification. Do not
   borrow the existing four LOGINs. For the free operational provider, separately review candidate58 and its durable
   23-hour attempt/acceptance fence; plain SMTP Message-ID is not deduplication.
   Installed CHECK(NOT production_enabled) also requires a separately reviewed
   scoped forward-only release design before any genuine-user round.
4. Resolve managed Storage erasure evidence BEFORE creating photo-bearing Cloud
   accounts. API deletion/404 and quarantine-key destruction do not satisfy the
   existing physical-erasure contract. Approve a preservation/operator plan; never
   promise automatic deletion after tests. The read-only erasure dossier is not proof.
5. Approve exact account/admission scope, legitimate matching eligibility, production
   release/seal prerequisites, two users, deadlines, workers and provider deliveries.
   Current closed registration, uninitialized beta and publication seals cannot
   exercise live matching without explicitly approved configuration. Never bypass
   them for a test. Isolate the cohort from other eligible users before publication.
   If isolation cannot be established with existing controls, stop for a separate
   test project; do not force pair A/B or publish against unrelated users.

For the first no-photo matching/chat run, keep photos and photo-bearing deletion
explicitly BLOCKED; push/moderation-email require their own missing credentials and
migration approvals. Do not label that partial run a completed full beta. Use the
same inventory and record every skipped gate truthfully.

## Execution sequence and redacted evidence

Every step after the gates is mutating or contacts a provider except observations.
Use existing browser UI and approved operational interfaces, with no raw SQL writes.
Record screenshots without photos/messages/identities and aggregate results only.
Keep detailed receipts outside Git (0700 directory, 0600 files); never store bearer
tokens, credentials, endpoints, object keys or private content in the report.

| Order | Action and expected result | Evidence / stop condition |
|---|---|---|
| 1 | A/B genuine signup, real confirmation, single-use/expired callback, recovery. Unverified sessions stay gated. | Auth outcomes, safe URL after callback; stop for unexpected signup access. |
| 2 | Both complete three onboarding groups, preferences and separate disclosure choice; reload/resume. Enable participation before 19:55 Bucharest. | Read-only eligibility/consent counts; DOB never requested twice. |
| 3 | Authoritative time and release preflight; real solver publication at 20:00 inclusive–22:00 exclusive. | Actual pair/conversation counts and server deadline; no pair assumption or clock change. |
| 4 | Separate browser profiles/devices: normal sends, cursor history, reconnect/offline, focus and idle reconciliation. | Persisted sequence/count vs displayed count, no duplication or leakage. |
| 5 | Deliberate qualifying messages: levels at total 5/10/15/20, each 2/4/6/8. | Server progress and permitted field names only; never browser-count unlocks. |
| 6 | Generated JPEG/PNG; exact 5 MB upload in two <=2,500,000-byte chunks, cancel/interruption/retry. Both explicitly approve; one withdraws. | Revision/idempotency/cleanup-debt aggregates; private preview clears immediately; no content evidence. |
| 7 | Keep privately in both sessions; close Sheets during in-flight decision/photo operations. | Own saved revisions only, uncertain-result retry preserved. |
| 8 | Before the following day's expiry: test real 18:00–18:30 reminder, both subscribed devices, exact-view suppression, 5-minute message grouping, opt-out/re-enable, logout and clicks. | Redacted SQL/provider outcomes; HTTP 202 alone is not delivery proof. Never wait past actual expiry to retry. |
| 9 | Wait until actual following-day 20:00 Bucharest. Separately authorized existing finalizer runs once. | Actual deadline, finalization result, authorized permanent Connection; never force early completion. |
| 10 | Permanent messages/Discover; no daily decisions/expiry or assumed transfer of photo consent. | Authorized Connection/list states and fresh photo permissions. |
| 11 | Confirm End Connection, then use the historical authorized Safety route to Report and Block separately. | Closed chat inaccessible; report receipt and block outcome without reopening. |
| 12 | Separately approved human moderator reviews disposable report; sanctioned user can read notice/appeal; generic operational email. | Restricted role/notice/appeal and provider dedupe outcomes; do not self-grant moderation. |
| 13 | Export, deletion reauthentication and confirmations; prove immediate session/access revocation. | Exact erasure evidence, queued/retention_review receipts, truthful incomplete retention status. No broad cleanup. |
| 14 | Android browser and installed PWA; iPhone Safari and Home Screen app: real keyboard, touch, permissions, reconnect, background delivery. | Device/OS/browser versions and sanitized screenshots; Chromium mobile emulation is not iPhone proof. |

For the report use `project`, `origin`, `aliases:["A","B"]`,
`source:"real-hosted-services"`, and one `{id,status,evidence}` row per ID returned
by `plan`. Status is `passed`, `failed`, `blocked` or `not_run`. Evidence contains only
redacted local filenames (e.g. `chat-redacted.json`), never URLs or contents.

Dependencies override list order: capture reminders/push and mobile observations
while the temporary conversation remains active, before expiry/finalization/End.
Historical Safety authorization is supported by `private.safety_peer`; End does not
restore content. Let-go/non-mutual finalization and temporary Block are alternate
destructive branches covered locally; testing them live needs separately approved
additional pair/round scope. Never claim all branches were exercised by one pair.

On timeout, disagreement, lost acknowledgment or scope mismatch: stop affected work,
preserve fixtures, inspect exact state read-only and seek explicit recovery approval.
No automatic reset/republication/provider replay/cleanup. Final worker activation,
registration and release configuration require separate owner approval after real
hosted acceptance, phone tests and legal/privacy/operational sign-off.
