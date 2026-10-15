# Phase 3.1.2 — Conversation milestone progress

Frontend integration only. The existing Phase 3.1.1 SQL, all 26 migrations, local ports, protected accounts and publication restrictions are unchanged. No database fixtures, authenticated developer sessions or owner acceptance commands were run in this phase.

## Files

- `src/chat/RevealProgressPanel.tsx` — new anonymous, accessible progress panel.
- `src/chat/ChatWindow.tsx`, `src/chat/chat.css` — authorized placement, fixed loading/ready/error geometry, mobile layout and existing reduced-motion/focus treatment.
- `src/chat/chat-contract.ts` — versioned response types and strict anonymous projection/validation.
- `src/chat/chat-transport.ts` — authenticated progress RPC through the existing identity-verified transport.
- `src/chat/chat-controller.ts` — progress request lifecycle, cancellation, retries and authorization revocation.
- `src/chat/demo/demo-transport.ts`, `src/chat/demo/ChatDemoPage.tsx` — DEV-only fake server counts and selectable levels, unequal participation, long history and progress failure.
- `tests/chat-progress.test.mjs`, `tests/chat-progress-browser.test.mjs` — contract/controller/rendering tests and opt-in mock-only browser tests.
- This document.

Existing uncommitted backend and port-recovery work was preserved, not included as new work in this phase.

## Backend boundary

The real transport invokes only `get_conversation_reveal_progress({p_conversation: cid})` for progress, using the existing Supabase client, AbortSignal, verified identity before/after each RPC, and neutral error mapping. It does not read private tables or profiles, and does not call the disclosure RPC.

The decoder requires policy `persisted-valid-message-v1`, `authorized: true`, safe nonnegative integer counts, matching totals, four consistent server milestones and matching remaining requirements. It projects only anonymous approved fields. Unlocks come from the returned `unlocked_level`; local checks can reject inconsistent data, never grant an unlock. Extra identity/disclosure fields cannot reach the component.

The levels require totals 5/10/15/20 and contributions of 2/4/6/8 from **each** participant. Three independent native progress bars expose both conditions with accessible labels and value descriptions. For 9+1 the total and self bars reach their limits, the peer bar remains at 1/2, and level 0 stays visible. Level 4 displays “All conversation milestones unlocked.” No identity or photograph is disclosed at any level.

## Refresh, failure and lifecycle

Progress loads after the authorized conversation/messages refresh, and after a successful send acknowledgment (including a durable send retry). Existing focus/visibility handlers and Refresh use that same path. Pagination does not add an unnecessary progress read. Failed sends cannot optimistically change progress.

Progress has its own bounded request, AbortController and generation. A new request clears old counts, cancels its predecessor, and rejects late responses even when a transport ignores abort. Loading and errors never display guessed zeroes or cached unlocks. A failed progress request leaves the composer available and offers a narrow “Retry progress” action. No polling was added.

Authorization/session/expiration failures clear all progress and existing chat content. A progress denial also aborts concurrent chat work so a late message response cannot repopulate a closed view. Transport replacement, account/conversation navigation, unmount and StrictMode reconnect discard the previous progress. The existing advisory deadline probe hides progress while backend availability is checked; an authorized permanent Connection retains its server progress.

Remote Block, safety restriction and End Connection are observed on the next authenticated read/focus/refresh, consistent with the existing refresh-based chat. There is no claim of instantaneous remote revocation in a cached browser view, no Realtime subscription and no new background poll. Server authorization remains authoritative for every request.

## Verification

Final selected inventory: **70 passing, 0 failing, 0 skipped/deferred, 0 cancelled** (61 unit/controller/rendering/chat regressions and 9 browser entries, including the browser parent). Repeated diagnostic runs are not added to this inventory.

The browser suite uses existing local Chromium and an ephemeral loopback Vite server. Non-demo requests are blocked; it asserts zero Supabase requests and zero page errors. It checks every level, 9+1, error/retry geometry, durable-send retry, history scroll, 390×844 and 320×640 layouts, and expired/blocked views. Screenshots contain only fake demo data. No installation or database integration workflow is involved.

Initial browser diagnostics exposed ambiguous select labels and an incorrect test assumption that pagination finished when its click returned. Explicit accessible names, a correct accordion check and a wait for the rendered page fixed these. The first diagnostic run had 1 pass, 6 failures and 2 cancellations after the parent timed out; the next had 7 passes and 2 failures (pagination plus its parent). The final browser run passed all 9 entries without skips.

TypeScript, lint and production build pass. Lint retains the pre-existing unused `privateClient` warning in `tests/rpc-security-test.mjs`. Vite retains the existing >500 kB main-chunk warning. The production output contains no DEV demo controls or fake progress fixtures. Real local authenticated UI/database E2E was not rerun; the accepted Phase 3.1.1 backend and existing synthetic-only messaging contract remain prerequisites.

Commands for focused checks (no database fixtures):

```powershell
node --test --test-reporter=tap tests/chat.test.mjs tests/chat-progress.test.mjs
$env:RUN_CHAT_PROGRESS_BROWSER='1'
node --test --test-reporter=tap tests/chat-progress-browser.test.mjs
Remove-Item Env:RUN_CHAT_PROGRESS_BROWSER
node node_modules/typescript/bin/tsc -b --pretty false
.\node_modules\.bin\oxlint.cmd
node node_modules/vite/bin/vite.js build
```

The browser test uses the existing Codex Playwright runtime path, like the existing chat E2E harness, and does not download a browser. Override `CHAT_E2E_PLAYWRIGHT` with an existing installation if needed. Without the explicit opt-in it is reported as skipped, not passing.

## One owner manual acceptance

Run:

```powershell
# Run from the repository root.
node .\node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5173 --strictPort
```

Open **http://127.0.0.1:5173/__dev/chat?demo=1**. Expand **Demo controls** and select each Conversation progress level, then **Unequal · 9 + 1 (level 0)**. Confirm all five levels, the separate Together/You/Them counts and three requirements, level 0 with Them at 1/2 in the unequal example, and the completed message at level 4. No personal information or photos should appear. This is one mock-only walkthrough and requires no login or database changes. It was not executed as an owner acceptance command.

A genuine authenticated UI rehearsal would require separately invoking the existing explicitly authorized synthetic fixture workflow, with new fixture users and cleanup. This phase does not expand its permissions or allow the six protected accounts to become synthetic participants; it is not required for this manual acceptance.
