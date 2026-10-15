# Bilateral photos and Connections — local integration

## Photo boundary (Phase 3.1.4B)

`20261015070000_bilateral_photo_reveal.sql` is additive. It creates only
`private.conversation_photo_approvals` and `private.photo_approval_receipts`;
no legacy enrollment, approval, photo or matching record is populated or changed.
Both tables have RLS, restrictive RESTRICT foreign keys and no direct browser,
service-role, matching-worker or photo-backend table grants. Statement triggers
acquire the existing global transaction gate before row locks.

The authenticated operations are
`get_conversation_photo_approval(p_conversation uuid)` and
`set_conversation_photo_approval(p_conversation uuid,p_approve boolean,
p_expected_revision bigint,p_request_id uuid,p_version text)`. Identity comes from the existing
verified Auth helper; neither accepts an owner or peer ID. Reads expose only the
caller's own revision/approval, common eligibility and reciprocal access, never
the peer's approval revision, timestamp or request ID.

Eligibility uses the existing messaging authorizer (including its synthetic-only
release/provenance restriction), current safety and both current disclosure
enrollments. Level 4 is independently derived from immutable qualifying persisted
messages: total >=20 and each >=8. It does not trust browser progress, votes or
upload state. The final authoritative clock is sampled again after the reads.

Each approval binds the conversation, owner gallery revision and BOTH enrollment
revisions. All owner gallery changes conservatively invalidate that owner's old
approval, including reorder/primary changes. Replacing/removing an image cannot
authorize a new immutable asset or keep an obsolete handle alive. Withdrawal and
reenrollment cannot resurrect old photo grants. The peer's independent approval
of their unchanged gallery need not be repeated merely because the other gallery
changed. This is approval to share one's current photos, not permission for an
unknown future gallery.

Choices serialize on the admission gate, then conversation/match rows, then own
approval row. Expected revisions prevent stale writes. Actor-scoped durable
receipts hash the complete action. Replaying a committed request returns its old
acknowledgment without applying another action, including after withdrawal or
closure. A receipt is NEVER a photo access grant; delivery always reauthorizes.
No background expiration job, publisher or new matching admission path is added.

Final review found an additional stale-click race: sampling the current gallery
only at approval admission could bless a replacement committed after the user
loaded the controls. Forward migration
`20261015090000_photo_approval_observation_fence.sql` therefore adds an opaque own
version tag to status and requires the SAME observed tag in approval requests and
receipt hashes. New approval rejects if the gallery or either enrollment changed
since observation. Withdrawal can still narrow access after a gallery edit.
The original four-argument setter is revoked from all API roles, with no fallback.
The migration refuses any existing approval/receipt evidence rather than silently
changing a historical replay contract; both tables were empty at application.
It changes only the getter introduced in this task and adds the fenced overload;
the applied initial migration and all 33 original migrations remain untouched.

The existing loopback Node service at `127.0.0.1:55330` adds exact GET routes
`/api/private-photo/peer-gallery` and `/api/private-photo/peer`. The first accepts
only a conversation UUID header; the second additionally takes an opaque immutable
asset handle. Neither accepts a peer UUID, object key, URL or arbitrary path.
The database derives the counterpart and membership of the current 0–3 gallery.
The backend-only SQL role receives EXECUTE on just two additional functions,
`photo_peer_gallery(uuid,uuid)` and `photo_peer_read(uuid,uuid,uuid)`.

The gallery response contains only a version digest, opaque handles, positions
and primary flags. Every byte request independently verifies Auth and complete
bilateral/lifecycle authorization, checks stored byte length/hash and reauthorizes
after Storage I/O. The HTTP service verifies identity and gallery version again
before responding. Private Storage restrictions, immutable keys, no-upsert,
normalization and resource limits are unchanged. Responses remain no-store,
same-origin and nosniff. No public/signed URL is issued or cached in the client.

Authorization linearizes at the final gate-protected admission, not the time the
network finishes transmitting. A request admitted before withdrawal may already
have delivered bytes; these cannot be recalled. A request admitted after the
withdrawal commit fails. No claim of remote deletion of copied images is made.

Chat only mounts the photo panel after server-reported Level 4, but this UI check
is not authorization. The service still independently checks every condition.
Approval is an explicit unselected action. Images are fetched sequentially into
blobs with a final complete-gallery version check; partially fetched galleries
are never rendered. Object URLs are revoked on refresh, changes, errors,
visibility loss, unmount, conversation/account switch and logout. Epochs and
abort signals prevent stale requests restoring data. A 20-second UI deadline
bounds hung work. Lost acknowledgments retain the same request for retry.

Like messages and profile disclosure, remote revocation is observed on the next
refresh/focus/access check; this phase does not introduce Realtime or continuous
polling. Existing already displayed bytes cannot be erased remotely. A scrollable
revelation region prevents cards pushing the composer off the mobile viewport.

## Preservation and implementation boundaries

Migration execution requires the exact local project, Docker context and existing
PostgreSQL volume. `scripts/private-photo/reveal-migrate.mjs` rehearses with
ROLLBACK, then applies only an explicitly named migration. It compares full
protected records, existing photo/disclosure data, old migration source bytes and
ledger contents, all existing function definitions and Storage privacy policies.
Sanitized hashes are saved in ignored local baseline files; no account IDs or
credentials are printed. No backup, Cloud, Docker configuration or old migration
is modified. Synthetic cleanup proves the exact fixture scope before deleting
only that scope's approval/receipt metadata and using the Storage API for objects.

The dedicated service and proxy are development-only infrastructure. Production
hosting, delivery resource isolation beyond the existing bounded local process,
retention/erasure policy, Realtime invalidation and real-user publication remain
outside this task. Restrictive historical foreign keys are retained.

## Verification

Phase 3.1.4B focused verification and combined results are recorded below when
completed. Owner acceptance is a separate explicit command and is never run
automatically during implementation.

## Decisions and Connections (Phase 3.2)

`20261015080000_connection_ui_contract.sql` adds four authenticated adapters and
no tables: `get_conversation_decision(uuid)`,
`set_conversation_decision(uuid,text,bigint,uuid)`,
`end_conversation_connection(uuid,boolean,uuid)` and
`list_my_connections(uuid,integer)`. PUBLIC/anon/service/worker/photo-role EXECUTE
is explicitly revoked. Fixed empty search paths and fully qualified statements
apply throughout. The migration does not replace ANY existing function.

These adapters derive the immutable match/Connection internally from authorized
conversation membership and delegate to the existing lifecycle functions. Browser
requests never submit participant, match or Connection IDs. Own vote reads project
just choice/revision and relationship kind; no peer vote or timing is returned.
The paged Connection list returns only authorized opaque conversation navigation
IDs, with a bounded page and cursor. It reuses messaging admission rather than
granting a second independent relationship permission.

**Preserved rule:** final private votes may change until expiration. Let go does
not close early. Both Keep does not create permanence early. At or after the
existing authoritative deadline, the existing privileged finalizer creates one
Connection for mutual final Keep, otherwise closes access. Missing is not Keep.
No browser finalizer, new scheduler or automatic finalization is added. If due
finalization has not run, temporary access stops; the UI cannot assume future
permanence. Reopening from Connections after authorized finalization is safe.

The existing same-conversation transition preserves messages, progress and
still-valid bilateral photo approval. It never supplies missing approval or
restores withdrawn enrollment. End Connection requires an explicit second
confirmation and delegates to the existing terminal closure transaction. Ending
is separate from Block. Receipt retries acknowledge the original operation and
cannot reopen a closed conversation. Fresh late/stale actions remain denied.

The chat panel presents only the user's choice, with plain timing/privacy copy.
Its controller retains the exact request on uncertain vote acknowledgment,
disallows overlapping actions and ignores stale responses after unmount/switch.
An uncertain End response hides the conversation immediately; reopening must
reauthorize, since closure could have committed. Server receipts remain durable.
The active Connection list supports refresh, paging and authorized navigation;
no profile identities are inferred from local storage or exposed in list rows.

Existing authenticated two-browser regressions also exposed the focus/Refresh
race: the new narrow authorization check can revoke the conversation before a
button click completes. Tests now explicitly accept the already-cleared terminal
view while still asserting zero private content. Session denial propagates as
the existing sign-in-required state; transient Auth outages remain retryable
network errors, rather than being mistaken for session loss.

The local DEV-only lazy demo adds no-decision, self Keep, self Let go, explicitly
finalized mutual Keep/active Connection and ended states, with separate photo
approval controls. No mock photos or identities enter the production build.
The demo never schedules or changes real matching.

## Changed-file inventory

New source and tools:

- The three migrations named above (70000, 80000 and 90000; 33 → 36 locally).
- `src/chat/peer-photo-service.ts`, `PeerPhotoPanel.tsx`, `relationship-service.ts`,
  `relationship-controller.ts`, `RelationshipPanel.tsx`, `relationship.css`.
- `scripts/private-photo/reveal-migrate.mjs`, `reveal-browser.mjs`,
  `connections-browser.mjs`, `connections-acceptance.mjs`.
- `tests/peer-photo.test.mjs`, `bilateral-photo-local.test.mjs`,
  `relationship.test.mjs`, `connections-local.test.mjs`.
- This document.

Existing files extended:

- `src/chat/ChatWindow.tsx`, `chat-contract.ts`, `chat-controller.ts`,
  `chat-transport.ts`, `PeerDisclosurePanel.tsx`, `demo/ChatDemoPage.tsx`,
  `demo/demo-transport.ts`; `src/pages/ConnectionsPage.tsx`;
  `src/profile/PhotoManager.tsx` (obsolete owner-only copy only).
- `scripts/private-photo/database.mjs`, `management.mjs`, `service.mjs`,
  `fixtures.mjs`; `scripts/chat-local-fixture.mjs`; `vite.config.ts` (exactly two
  additional approved media routes, same fixed target and loopback restriction).
- Existing gallery/storage/processor tests update the exact migration count and
  route allowlist. Missing peer selectors now fail with 400 rather than the old
  absent-route 404; denial remains strict. Existing disclosure browser copy check
  reflects separate photo approval. `tests/matching-lifecycle-db.sql` corrects an
  obsolete expectation of cutoff eligibility without disclosure enrollment.
- `tests/chat-e2e.test.mjs` handles focus-triggered early revocation and continues
  to require the same terminal privacy assertions. Its pre-existing sanitized
  evidence artifact is preserved byte-for-byte during the regression run.
- `tests/chat-progress-browser.test.mjs` waits for the selected fixture and its
  exact total, rather than matching an older ready Level 0 view during transition.
- `docs/private-photo-gallery.md`, `private-profile-photos.md` and
  `private-photo-readiness.md` gain only forward implementation pointers.

No dependency, old migration, Auth workflow, legal record, algorithm, scheduler,
host port, Docker setting, private backup or Git index/history is changed.

## One consolidated owner acceptance (do not run automatically)

From the repository root in PowerShell:

```powershell
node .\scripts\private-photo\connections-acceptance.mjs --local-synthetic-photos-connections acceptance
```

Keep local Supabase running. Close any existing Vite/photo service using 5173 or
55330 first; the harness never kills them or chooses another port. Close existing
protected-account browser tabs to avoid unrelated refresh-token activity during
strict full-row preservation. No protected account is used by the harness.

This ONE bounded command runs the two new integration suites sequentially. It
starts/ends its own loopback service and Vite, uses the existing Chromium runtime,
creates only fresh scoped synthetic users, and exercises two independent browser
contexts at `http://127.0.0.1:5173`. Credentials stay in memory and are never printed.
The browser checks show independent photo approval, denial before mutual approval,
authorized images, withdrawal, private Keep, actual expiration-time finalization,
permanent messaging, Connection-list navigation and explicit End. Additional SQL/
HTTP checks cover Let go/missing votes, blocks/restrictions, closed access, stale
requests and exact cleanup. The clock is controlled only in trusted synthetic
fixtures; this is not a production scheduling or wall-clock publication test.

Success means every test passes, no skips/failures, all exact synthetic database
and private Storage records are removed, the six full protected rows and associated
fingerprints match, and real-user release remains disabled. On failure, stop and
report the fixed stage/category. Do not reset or perform broad cleanup. Existing
strict Auth timestamp comparisons remain active and are not normalized.

## Verification issues found and resolved

- Delayed photo approval after a concurrent gallery edit: fixed by the additive
  observation fence, with an explicit stale-observation rejection test. The old
  API overload is inaccessible, not used as a fallback.
- Enrollment reenrollment: tests prove neither old stored approval nor an old
  successful receipt revives access; both participants must explicitly reapprove.
- Session/network classification and focus-triggered clearing: corrected and
  covered by unit tests and the original real-auth two-browser regression.
- Historical lifecycle SQL expected an unenrolled cutoff user to be eligible.
  The assertion now respects the already-applied Phase 3.1.3D gate and retains
  the timing/pair-history/fairness assertions. No runtime matching rule changed.
- Historical no-peer-route assertions expected 404. The new exact peer route
  rejects missing conversation/handle with 400; denial assertions were updated.
  One such stale assertion caused a dependent browser fixture to remain nonempty
  until teardown; correcting it restored the normal per-test setup and cleanup.
- Two added test-harness errors (ROLLBACK inside a DO/EXECUTE wrapper, and a
  readiness marker hidden inside that wrapper) were fixed in tests only.
- The existing Windows temporary-directory ACL test initially failed cleanup
  under sandbox EPERM. It passed outside the sandbox without weakening the ACL;
  its verified empty leftover directory was removed using its exact resolved path.

These earlier failed attempts are not counted as successful checks. Final totals
below count unique current tests, not repeated executions.

## Final executed verification — 2026-10-15

| Check group | Passed | Failed | Skipped/deferred |
| --- | ---: | ---: | ---: |
| Focused frontend/controller/transport/profile/interests/enrollment/diagnostic unit tests (12 files) | 162 | 0 | 0 |
| Existing local-command configuration and Windows ACL tests | 3 | 0 | 0 |
| Frontend-only disclosure/progress browser regressions | 19 | 0 | 0 |
| Lifecycle SQL, 13 genuine lifecycle races, progress/disclosure/enrollment DB regressions | 78 | 0 | 0 |
| New photo/Connection and existing gallery/Storage/decoder SQL/HTTP/browser suites | 89 | 0 | 0 |
| Original real-auth two-browser chat E2E and reverse-pagination DB regressions | 23 | 0 | 0 |
| **Unique reported test entries** | **374** | **0** | **0** |

Node totals include the reported parent test entries. All opt-in groups listed
above were actually enabled. Earlier exploratory skips were subsequently run;
earlier failures were corrected and the affected suites rerun. No skipped test
is counted as passing. The separate owner acceptance command remains unexecuted.
Phase 3.1.4B passed its focused checks before Phase 3.2 implementation began;
the later observation-fence correction was reverified in combined regression.

TypeScript (`tsc -b`), lint and production build passed. Lint retains the existing
unused `privateClient` warning in `tests/rpc-security-test.mjs`. The existing
large-bundle warning remains (approximately 656 kB minified); no dependency was
added. `git diff --check` passed. The final production bundle scan finds no
development demo identities, backend-only symbols, secret-key values or
service-role JWTs. The SDK's harmless `sb_secret_` prefix recognition literal is
not a credential and was distinguished from actual key values.

Read-only security checks confirmed RLS on both new tables, zero direct table
grants for all client/service/worker/photo roles, fixed secure function search
paths, zero PUBLIC-default EXECUTE grants, no authenticated access to private
peer-byte helpers and denial of the old unfenced setter. The private bucket and
all its original policies/settings are unchanged.

The final comparison against the pre-task baseline confirmed:

- Six full protected Auth rows, including activity timestamps, and stable Auth/
  profile/preferences/legal/safety/participation/history fingerprints unchanged.
- Existing identity, interests, disclosure and photo records unchanged.
- All 33 original migration source files and complete original ledger entries
  unchanged, and all original public/private function definitions unchanged.
- Three new migrations applied locally after rollback rehearsals, with applied
  SQL hashes matching their source files; total **36** ledger entries.
- **Zero** remaining synthetic scopes/users, photo approvals/receipts, daily
  matches, Connections and private Storage objects. Total Auth users remains six.
- Zero non-synthetic releases; original publication/provenance restrictions
  unchanged. No production matching was activated.

Remaining limitations are the existing local-only media infrastructure, refresh/
focus-based remote UI invalidation, inability to recall already viewed/copied
images, and the separately deferred production scheduling/hosting and retention/
erasure work. This task introduces no unresolved product decision and does not
approve or implement those future operations. Stop at Phase 3.2.
