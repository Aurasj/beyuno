# Phase 3.0.3 — Real local chat integration

This phase connects two independent authenticated browser contexts to the existing local Supabase messaging APIs. The shared chat UI and transport are used unchanged, apart from hiding the composer when no authorized conversation is active. There is no Realtime, production publication, discovery API, messaging feature expansion, migration, Cloud operation or deployment.

## Implementation inventory

- `scripts/chat-local-fixture.mjs`: verified local preflight, new registered synthetic identities, ephemeral password preparation, publication through the existing synthetic protocol, protected-cohort checks and exact cleanup.
- `scripts/chat-local-acceptance.mjs`: explicit owner terminal command, loopback Vite server on port 5174, restricted temporary credential file, bounded lifetime and coordinated shutdown.
- `tests/chat-local.test.mjs`: explicit activation, local-only/public-key configuration and Windows credential-file ACL checks.
- `tests/chat-e2e.test.mjs`: actual Supabase password logins, isolated Chromium contexts, browser interaction, real HTTP RPCs and controlled fault injection.
- `src/chat/ChatWindow.tsx`: composer is rendered only for an active authorized conversation.
- `docs/chat-e2e-browser-evidence.json` and `docs/chat-e2e-regression-evidence.json`: sanitized verification evidence; no credentials, bodies or user identifiers.

All prior pending Phase 3.0.1/3.0.2 files remain present. No existing migration was edited or added; the local migration ledger remains at 25.

## Authentication and fixture protocol

The CLI requires exactly `--local-synthetic-chat acceptance`, an interactive terminal, this repository as the working directory, the verified local Docker context/project, the expected migration baseline, no outstanding fixture scope, exactly six protected accounts, and the existing frontend configuration pointing to `http://127.0.0.1:54321`. It checks the local Kong port/project and rejects remote URLs, arbitrary identity/clock parameters and non-publishable frontend keys. Docker PostgreSQL access is used only by trusted terminal tooling. No elevated credential is passed to React.

The normal acceptance creates **exactly two new accounts and one conversation** through existing registered synthetic fixtures. Automated nonmember testing uses a third fresh fixture account; it never borrows a protected account. The existing fixture path invokes account creation's profile/legal/safety triggers, completes synthetic profiles/preferences and enrolls only those fresh identities. This is privileged test setup, **not a test of GoTrue signup/email delivery or an alternative registration path for normal users**.

Existing SQL fixtures lacked password-login fields, including non-null `updated_at`, and initially produced a GoTrue HTTP 500. Only the newly registered roster is given random ephemeral passwords, Auth audience/role/provider fields and compatible token defaults. Each update checks trusted synthetic provenance and exact membership/creation time. Existing metadata, legal records and protected accounts are not rewritten. Passwords are bcrypt-hashed with the installed `extensions.pgcrypto` routines. SQL is passed through stdin, not shell arguments; errors are sanitized. No signing key or admin API key is needed.

Browser login then goes through the **existing Login page and actual GoTrue password grant**. Supabase issues ordinary authenticated user sessions; the central AuthProvider and AuthResolution handle routing. The test does not inject a JWT, modify browser storage to impersonate a user, invent an auth state or provide an anonymous impersonation endpoint. Each browser gets only its own ephemeral credentials. A UUID in `/app/chat/:conversationId` requests server authorization; it is not a permission token.

The CLI starts an ordinary Vite development server bound to `127.0.0.1:5174` with strict port selection. It does not reuse or stop existing Vite servers. No fixture/auth endpoint is installed in Vite. The shared real route uses `get_conversation_summary`, four-argument reverse `list_messages` and `send_message`, with normal JWT authorization and identity verification before and after requests. `/app/chat` continues to show the truthful no-conversation state and now has no disabled composer. The separate `/__dev/chat?demo=1` remains a mock demonstration and is not used by this acceptance.

## Temporary credentials and browser isolation

Credentials exist in process memory and a random temporary directory outside the repository and Vite serving root. Before writing any secret, the Windows directory's inherited ACL is removed, access is granted only to the current user's SID and SYSTEM, and the resulting protected ACL is verified. Failure stops before credentials are written. Child files inherit that restriction. The terminal prints the file path and instructions, never passwords or tokens. No credential is written to tracked files, evidence JSON, terminal history or URLs. Close the file without saving it elsewhere; do not save passwords in the browser.

Use different browser profiles, for example **Edge InPrivate and Chrome Incognito**. Two private windows of the same browser profile can share storage and are not sufficient isolation. Automated tests use separate Playwright browser contexts, normal password login forms and separate storage. No existing browser profile or stored developer session is inspected. Logout in A leaves B's independent session active. Closing both private contexts clears their browser-side fixture sessions; Supabase's normal session persistence is not disabled in product code.

The harness has no frontend imports, and no production route can activate it. The production bundle contains neither harness code/credentials nor the earlier mock controls. There is no wildcard credentialed CORS endpoint or background polling service.

## Clock, publication and cleanup

Preparation uses the existing whole-round synthetic publisher, immutable A/E, registered scope and admission gate. It selects `daily-fixed-expiration-v2`: E remains next Bucharest calendar day at 20:00, not A+86400. Production publication remains disabled. This integration does not resolve strict D2's physical availability proof obligations.

The trusted CLI admits the complete synthetic batch at its A, then advances only its private scoped clock to **E minus 15 minutes**, in elapsed-clock mode. Thus the test is usable immediately and server access expires after approximately 15 real minutes even if the CLI is forcibly killed. The displayed E remains the authoritative stored deadline; because the synthetic clock has an offset from wall time, the browser countdown is not the acceptance lifetime. There is no browser clock control. Explicit expiry/Keep finalization tests advance this private clock; they are not evidence of waiting through real midnight or a DST transition. Existing dedicated DST/database regressions check calendar semantics separately.

The terminal accepts `DONE`, Ctrl+C or the 15-minute timeout as shutdown requests. It checks protected rows every 15 seconds during acceptance and stops on a mismatch. Shutdown closes only its own Vite server, deletes the credential file, checks whether both members actually inserted messages, invokes the existing provenance-checked exact-scope cleanup, and compares full protected fingerprints. An acceptance with no message from each side reports failure rather than success.

Cleanup removes only the registered fixture accounts, conversations, messages, counters, lifecycle/publication data and associated source history. It does not reset the database or delete accounts by email wildcard. Existing Auth accounts, profiles, preferences, legal records, safety state and history are preserved. Auth's own append-only audit entries for synthetic logins can remain; they are not conversation records or credentials, and this phase introduces no audit-retention policy.

Hard process termination or database unavailability can interrupt cleanup. The protected temporary `recovery.json` contains the exact round UUID and pre-run aggregate fingerprints, not passwords. Retain it for trusted recovery through the existing exact `cleanupPublicationFixture(round)` path; never reset or delete unrelated rows. Credentials are removed during normal shutdown even if later database cleanup fails. A forced kill can leave the restricted credential file until owner recovery. No JavaScript `finally` is claimed to survive power loss. A later acceptance refuses outstanding scopes.

## Evidence and limits

The initial two-login probe passed after correcting the synthetic Auth fixture field. Its two earlier failed attempts cleaned up and preserved all six protected full Auth rows. Browser verification passed **18/18 test entries** (17 named checks plus the enclosing test), with zero failures/skips and no browser page errors. These used actual local Auth and PostgREST, not mocked transport.

Verified in the browser: A→B and B→A via Refresh, self/other alignment, canonical order, simultaneous sends, real older-message pagination, accepted-send lost-ack retry with the same nonce and one row, a distinct new send, read-network recovery, no-ID navigation/back, logout with a delayed read, injected auth-verification failure clearing content, mobile wrapping, Pause preserving chat, Block clearing content on refresh, permanent conversion, End Connection, and private-clock expiry. The authenticated nonmember/private-schema/anonymous denials were exercised through actual HTTP clients, not through a third browser UI.

Fault injection is explicit: a browser request interceptor drops an already successful send response, aborts one read, delays a read across Logout, and supplies a 401 for auth verification. The 401 case proves fail-closed UI handling, not natural JWT aging or remote token revocation. The sender/receiver clients, stored messages, normal requests and lifecycle SQL are real. Existing backend multi-session tests separately prove lock/deadline/Block races; simultaneous browser sends alone do not prove every database linearization case.

There is no instant push delivery or promise to retract previously delivered text. Without Realtime, a Block or closure is reflected on the next attempted authorization/read/send. Expired JWTs cannot grant access, but standard Supabase access-token validity is not redesigned by this phase; logout UI clearing and refresh/session handling are tested separately. Browser storage contains normal Supabase session material, but no application message-body cache. Peer profile fields, emails, birthdays, votes and private IDs are absent from the chat response whitelist.

The browser runner reuses the already installed standalone Chromium/Playwright runtime after the in-app browser compatibility failure recorded in Phase 3.0.2. No dependency or browser download is added. The owner command does not require Playwright. Automated tests require the installed runtime (or an explicit local `CHAT_E2E_PLAYWRIGHT` module path), `RUN_LOCAL_CHAT_E2E=1`, and the real local user context for Docker/Windows ACL operations. It is not a physical-device keyboard or cross-browser certification.

Distinct executed inventory: **370 tests: 366 passed, 0 failed, 0 cancelled, 4 deferred**. The serial selected regression ran 351 entries (347 passed, four existing production placeholders deferred) in 489.946 seconds. It includes the 41 messaging/pagination database entries, lifecycle SQL and its 13 independent-session races, daily-fixed-expiration SQL/DST tests and three session races, plus frontend/auth/onboarding/preferences/solver regressions. Messaging's ten independent-session races passed. The final browser rerun passed 18/18 in 124.315 seconds. The final local harness suite passed 3/3; two overlap the regression inventory and its added ACL test contributes one distinct entry. Repeated runs are not double-counted.

The four deferred entries are existing production D2 publisher/commit recovery, productive fairness reconciliation and automatic older-real-match finalization placeholders. They are not passes. Unrelated destructive PostgreSQL laboratories and the full older worker database suite were not rerun or counted. Prior phase evidence files were restored byte-for-byte after the existing runners regenerated them.

The exact interactive owner command was rehearsed separately: two synthetic HTTP clients used its restricted credential file, exchanged and read genuine messages, signed out, then `DONE` returned all four expected success flags and removed the temporary directory. This command rehearsal is separate from the two-browser UI tests, not another counted browser test. Two initial Auth probes failed on the fixture's missing `updated_at` and cleaned up. An initial ACL test failed in the restricted sandbox; the host test then exposed an inherited PowerShell module-path issue. Direct Windows security API verification fixed that dependency; final ACL and command checks passed without loosening permissions.

TypeScript, lint and production build passed. Lint retains only the pre-existing unused `privateClient` warning in `tests/rpc-security-test.mjs:43`. Vite retains the existing main-chunk-size warning: 609.07 kB, 175.66 kB gzip; build 14.33 seconds. Production JS/CSS inspection found no local fixture harness, credential-file instructions, fixture-email markers, mock route/banner or interrupt controls. No dependency or environment file changed. Desktop 1280×900 and mobile 390×844 screenshots of actual synthetic messages were inspected; no horizontal overflow or identity disclosure was observed. Git whitespace checks passed with normal LF/CRLF notices.

## Auth preservation investigation

Phase 3.0.2's **full Auth-row fingerprint discrepancy remains a real exception**. Its stable identity hash excluded only `updated_at` and `last_sign_in_at`; all other protected content matched. Read-only Auth audit inspection confirms a refresh and revocation at approximately 12:33 UTC on October 14, plus later login/session-maintenance events. These events support the activity category, but do not establish which browser/client initiated them. This phase does not retrospectively attribute the earlier change to a developer or restore timestamps.

Phase 3.0.3 captures a fresh full-row baseline and separately compares stable Auth identity, activity metadata, profiles/preferences, legal, safety/participation and matching input history. Only fresh fixture accounts log in during automated tests. Aggregate baseline/preservation files are ignored under `docs/matching-chat-e2e-*.json`; no protected records or credentials are exported. A mismatch stops work and must be reported, not reclassified as a pass.

Final audit: **all six protected full Auth rows and every captured protected fingerprint match the Phase 3.0.3 baseline** (19:40:34 UTC). No Auth audit event during this phase references a protected account. Profiles, preferences, legal documents/acceptances, safety, participation, input heads/versions, history epoch and blocks match. Synthetic messages, counters, scopes, daily matches and publications are zero after cleanup. The 25-entry ledger hash and all 82 private function definitions match the accepted Phase 3.0.2 preservation record. Temporary fixture clock-function substitutions in existing tests were transactionally restored. This successful fresh comparison does not erase the earlier phase's timestamp discrepancy.

## Exactly one owner acceptance walkthrough

With local Docker/Supabase running, close existing developer app tabs to avoid unrelated Auth refresh activity, then run this single command in a normal PowerShell terminal:

```powershell
& { Set-Location -LiteralPath 'C:\Users\theli\Desktop\dating-app'; node scripts/chat-local-acceptance.mjs --local-synthetic-chat acceptance }
```

1. Keep this terminal open. Open its printed owner-restricted credential file in Notepad. Nothing needs to be copied into a command or URL query.
2. Open **Edge InPrivate** for A and **Chrome Incognito** for B (or two explicitly separate profiles). Open the printed chat URL in each, then use that browser's assigned synthetic email/password on the normal Login page. Do not save the passwords. Both should show the same anonymous, initially empty conversation.
3. A sends a short message. B selects **Refresh** and sees it as the other person's message. B replies; A selects **Refresh** and sees the reply. Verify opposite alignment and consistent order. Delivery occurs on refresh, not instant push.
4. Log out in both browsers, close both private contexts and the credential file. Type **DONE** in the original terminal. The workflow closes its server, removes exact fixtures and the credential file, and prints `real_messages_from_both_members:true`, `synthetic_cleanup:true`, `protected_full_rows_unchanged:true`, and `production_release_enabled:false`. If any check fails, retain the recovery descriptor and report the failure; do not reset the database.

The whole acceptance is bounded to 15 minutes. No additional matching setup or cleanup workflow is required during a normal run. Stop after this owner acceptance and await feedback.

## Remaining production boundaries

Trusted ordinary-user conversation discovery is still unimplemented. Real publication, productive fairness, retention/erasure decisions, production rate/abuse controls, media/revelation and independently authorized Realtime integration remain future work. Realtime must preserve the same per-operation authorization and privacy rules; adding broad direct SELECT policies is not an approved shortcut. No Phase 3.1 work is included.
