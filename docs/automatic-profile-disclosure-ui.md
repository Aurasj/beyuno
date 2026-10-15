# Phase 3.1.3B — Automatic disclosure UI

Historical Phase B report. The current Level 1 interests UI and optional enrollment/withdrawal surface are documented in [Interests and informed disclosure](interests-and-disclosure-onboarding.md).

Frontend integration only. No database operations, migrations, account changes, enrollment onboarding, matching activation, photo sharing or Keep/Let go UI. Existing six developer accounts remain protected and unenrolled. The private backup, Docker configuration, Supabase ports and Cloud were not accessed or changed.

## Changed files

- `src/chat/PeerDisclosurePanel.tsx` (new): compact peer details, anonymous/undisclosed/unavailable states, native expandable biography, explicit photo lock and keyboard-accessible scrolling.
- `src/chat/chat-contract.ts`: exact versioned disclosure type and allowlist decoder.
- `src/chat/chat-transport.ts`: authenticated disclosure RPC using the existing verification/error boundary.
- `src/chat/chat-controller.ts`: request epochs, cancellation/timeouts, lifecycle clearing and shared progress/disclosure refresh scheduling.
- `src/chat/ChatWindow.tsx`: authorized-only panel and accurate conversation-information copy.
- `src/chat/RevealProgressPanel.tsx`: removes the obsolete claim that all personal details remain private at every level.
- `src/chat/chat.css`: restrained warm styling, bounded biography overflow, focus states and mobile sizing.
- `src/chat/demo/demo-transport.ts`, `src/chat/demo/ChatDemoPage.tsx`: fake peer fields, missing/revoked enrollment, detail failures and access-loss controls, inside the existing DEV-only lazy import.
- `tests/chat-disclosure.test.mjs`, `tests/chat-disclosure-browser.test.mjs` (new): focused contract/controller/rendering/transport and browser checks.
- `tests/chat-progress.test.mjs`: updated assertion for the corrected privacy copy.
- This document and `docs/automatic-profile-disclosure-ui-test-evidence.json`: inventory and sanitized verification results.

## Visible behavior

An authorized conversation includes **A little more about them**, below its existing milestone progress. It starts anonymous. Level 1 explains that interests/hobbies are unavailable, because those columns do not exist. When the disclosure RPC supplies them, first name and age appear at Level 2, and a native **About them** expander makes biography available at Levels 3–4. Missing fields are omitted; empty responses never invent an identity. Photos remain locked at every level, including Level 4.

Biography is ordinary escaped React text, with no HTML interpretation, automatic links, image URLs or media fetch. The panel can scroll when expanded; it has keyboard focus and stays outside the message list. Narrow layouts use compact progress, aligned counters and a minimum usable chat height. Very short screens can scroll the page rather than clip the composer. Mobile hides the redundant progress footer note; total and both participant requirements remain visible in the milestone text, counts and accessible progress bars. Existing reduced-motion behavior remains intact.

## Backend authority and refresh

Only `get_conversation_disclosure({ p_conversation: conversationId })` supplies personal fields. Existing transport verifies the current Auth identity before and after the authenticated RPC and sanitizes errors. There is no direct peer-profile query, enrollment write or frontend-selected level.

The decoder requires `authorized: true`, `disclosure_enabled: true`, `policy_version: automatic-profile-disclosure-v1`, Level 0–4 and `photo_access: false`. It creates a new object containing only `first_name`/`age` at Level 2+ and `bio` at Level 3+. Early fields, malformed values, unknown policies and photo permissions fail closed. Other response properties are discarded before entering controller state. Birth dates, IDs, city, contact columns, photos and other hidden backend properties never become HTML, attributes, accessibility labels, logs or analytics through this path. As in the backend, approved free-text fields are not a semantic redaction service for information someone voluntarily types into their name or bio.

Progress and disclosure refresh independently after authorized initial load, successful send, manual Refresh and focus/visibility refresh. A progress level never grants personal fields. There is no optimistic reveal, persistent personal-data cache or extra poll. Earlier-message pagination does not refetch these projections. Retry details fetches only disclosure; Retry progress refreshes both. Every new refresh clears the previous personal result before awaiting the server.

Separate request epochs, abort controllers, bounded timeouts, conversation checks and controller disposal prevent an old response from restoring fields after another request, conversation switch or logout. A late transport that ignores cancellation is still ignored. Existing Auth route/transport replacement clears the view on identity/session changes. Message errors and lifecycle denial clear personal state, and the advisory deadline probe hides it until server authorization confirms continued access (including conversion to a Connection).

### Neutral denial and enrollment

The backend intentionally uses SQLSTATE 42501 for both missing/revoked enrollment and unavailable relationships. The UI immediately clears fields and shows a neutral undisclosed message, without revealing who opted out. It then checks conversation summary **once**, without recursively refreshing disclosure. If chat remains authorized, anonymous messaging and progress continue. If summary also denies access, the existing controller clears the conversation, messages, drafts, retries and both projections. Session/expiry/scheduled errors also take the terminal lifecycle path. Network/server errors hide details and provide a narrow retry.

Remote revocation is observed on the next authenticated operation/focus/refresh; there is no claim of instantaneous remote push into an idle browser. Once observed, cached details are cleared. Information previously delivered cannot be recalled. Real-user informed enrollment still requires the separate future backend/onboarding work described in the Phase 3.1.3A document. This phase does not add that capability or opt in developer accounts.

## Verification

Final selected inventory: **119 passed, 0 failed, 0 skipped/deferred, 0 cancelled**, including browser parent entries, without counting repeated attempts:

- 100 unit/contract/controller/rendering/transport and existing messaging/progress regression entries.
- 10 disclosure browser entries, including its parent.
- 9 existing progress browser entries, including its parent.

Tests cover every level, empty/absent fields, 9+1, backend-only authority, unknown/forbidden fields, missing or revoked enrollment, escaped HTML, offline/server errors, timeouts, stale requests, conversation switching/disposal, sends/retries, manual/focus refresh, deadline/Connection checks, access loss, pagination and mobile geometry. The browser suites use only in-memory DEV demo data, block external/API requests, assert zero Supabase requests and zero page errors, and inspect 1280×1000, 390×844 and 320×640 layouts. They create no accounts or database fixtures. Screenshots contain only clearly synthetic demo information.

Diagnostics: the first 92-unit attempt had one assertion failure because `/hidden/` also matched the harmless `aria-hidden` attribute; the assertion was corrected and the final expanded 100-entry run passed. Initial browser launches hit the sandbox's alternate browser-cache path (2 parent failures), then sandbox loopback denial (2 parent failures). The existing installed Chromium was used without installation, with explicit test-only browser-cache environment and authorized loopback execution outside the sandbox. The first actual browser run had 17 passes and 2 failures (one narrow-layout clipping subtest and its parent); mobile sizing was fixed rather than relaxing the geometry assertions. Subsequent browser runs passed all 19 entries. The in-app browser adapter could not initialize, so existing standalone automated Chromium infrastructure was used for visual QA.

TypeScript, lint, production build and Git whitespace checks pass. Lint retains the existing unused `privateClient` warning in `tests/rpc-security-test.mjs`. Vite retains the existing >500 kB main-bundle warning. Production assets were checked for the fake peer values and new DEV controls. Full database tests and real authenticated browser/database E2E were deliberately not run or counted; the accepted Phase 3.1.3A RPC remains the backend prerequisite.

Focused commands from the repository:

```powershell
node --test tests/chat-disclosure.test.mjs tests/chat-progress.test.mjs tests/chat.test.mjs tests/profile-disclosure.test.mjs tests/reveal-progress.test.mjs tests/messaging.test.mjs
$env:PLAYWRIGHT_BROWSERS_PATH=Join-Path $env:LOCALAPPDATA 'ms-playwright'
$env:RUN_CHAT_DISCLOSURE_BROWSER='1'
$env:RUN_CHAT_PROGRESS_BROWSER='1'
node --test --test-concurrency=1 tests/chat-disclosure-browser.test.mjs tests/chat-progress-browser.test.mjs
```

The browser harness reuses the existing installed Playwright runtime (or `CHAT_E2E_PLAYWRIGHT`) and existing Chromium; it downloads nothing. Running without the explicit browser flags reports skips, not passes.

## One owner manual acceptance

From PowerShell in the repository root:

```powershell
node .\node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5173 --strictPort
```

Open **http://127.0.0.1:5173/__dev/chat?demo=1**. Expand **Demo controls**, select Conversation progress Levels 0–4 and Unequal, and inspect the section below progress: anonymous at 0–1/Unequal, **Demo Alex · 30** at 2+, biography under **About them** at 3+, and photos locked. At Level 4 switch **Disclosure enrollment** to Missing and Revoked: details disappear while anonymous chat stays available. This is one mock-only browser walkthrough; no login or account provisioning is needed. The owner manual test command was not executed automatically; automated tests use their own ephemeral Vite server.

Stopped at Phase 3.1.3B. No photo consent, profile schema, enrollment UI, voting, production publication, Cloud, commit or push.
