# Phase 3.0.2 — Secure chat UI and local browser integration

## Implemented scope

The existing React app now has a responsive, anonymous-first chat interface. **Production matching publication remains disabled.** Ordinary accounts receive no invented matches, conversations or messages. The local browser demonstration uses explicitly activated **in-memory mocked transport**, not authenticated synthetic Supabase sessions. Its success is UI evidence, not a proof of live HTTP/JWT messaging or productive matching.

No chat attachments, photos, reveal milestones, Keep/Let go controls, Realtime, notifications, scheduler, productive fairness, Cloud change, commit, push or Phase 3.0.3 was implemented.

## Files and architecture

| File | Purpose |
| --- | --- |
| `src/chat/ChatWindow.tsx` | Shared real/demo presentation: anonymous header, deadline, bubbles, composer, scroll anchoring, refresh and safe states |
| `src/chat/chat.css` | Premium dark design, desktop/mobile layout, wrap, focus states, dynamic viewport and reduced motion |
| `src/chat/chat-contract.ts` | Whitelisted response types/decoders, code-point validation, advisory countdown and authoritative-order merge |
| `src/chat/chat-controller.ts` | In-memory scoped state, bounded pagination, serialized requests, cancellation and stable send intent |
| `src/chat/chat-transport.ts` | Existing authenticated Supabase client adapter; verified user before/after narrow RPC calls |
| `src/chat/demo/ChatDemoPage.tsx` | Explicitly activated local development route and collapsed demonstration controls |
| `src/chat/demo/demo-transport.ts` | Deterministic seeded mock pages, lifecycle scenarios and simulated lost send acknowledgement |
| `src/chat/demo/demo.css` | Development-only control styling, excluded from production |
| `tests/chat.test.mjs` | Frontend contract/controller, auth/route, cancellation, retry, paging and demo-gate tests |
| `tests/chat-pagination-db.test.mjs` | New read overload's actual registered synthetic PostgreSQL permissions and pagination tests |
| `supabase/migrations/20261014030000_messaging_reverse_pagination.sql` | Additive read-only four-argument `list_messages` overload |
| `docs/chat-ui-test-evidence.json` / `docs/chat-ui-browser-evidence.json` | Sanitized results; no bodies, credentials or participant identities |

Modified existing files: `src/pages/ChatPage.tsx`, `src/app/router.tsx`, `src/auth/ProtectedRoute.tsx`, `src/components/AuthLayout.tsx`, `src/pages/PreferencesPage.tsx`, `src/auth/return-path.ts`, `tests/protected-routing.test.mjs`, and `index.html`. The prior Phase 3.0.1 implementation and its pending files remain in the workspace. Its test harness regenerates its own evidence when rerun; that is regression evidence, not a new production-readiness claim.

`ChatWindow` contains no Supabase client or auth impersonation. A transport is supplied by the protected real page or the dev-only mock page. The controller holds messages and drafts only in memory. React subscribes through `useSyncExternalStore`; cleanup aborts requests, invalidates stale work and clears state. Strict Mode cleanup/reconnection is tested. The real transport is replaced on conversation, account or access-token change, so old messages/drafts cannot populate the replacement controller.

## Routes, auth and conversation discovery

- `/app/chat`: protected no-conversation page; linked from Today.
- `/app/chat/:conversationId`: requests authorization for an explicit opaque UUID through the server. A URL is not proof of a match.
- `/app/match/:matchId`: preserved legacy placeholder route. No match-to-conversation lookup exists; the page does not reinterpret a match ID as a conversation ID and displays no conversation.
- `/__dev/chat?demo=1`: separate lazy development route, requiring DEV, a loopback hostname and the exact explicit activation flag.

The real routes use the existing `AuthResolution` through `ProtectedRoute`, including loading, login, server-backed onboarding completion, profile retry and recovery restrictions. A chat layout variant widens the existing shared layout; normal auth/onboarding/profile layouts retain their defaults and centralized Logout behavior. The return-path allowlist accepts `/app/chat` and UUID chat routes only, never arbitrary redirects or the demo route, and never overrides incomplete onboarding.

The inspected backend provides `get_conversation_summary(p_conversation)` but **no authenticated conversation-list/discovery API**. Therefore this phase cannot automatically discover a real account's conversation ID. It makes no public discovery API and assigns no fake match. Future trusted discovery/navigation must be approved separately. A real conversation URL is usable only when the existing lifecycle and stricter messaging authorization both accept it; currently messaging is limited to registered synthetic releases.

## RPC integration and justified additive change

The inspected Phase 3.0.1 RPCs are:

| RPC | Actual arguments | Returned data used by UI |
| --- | --- | --- |
| `get_conversation_summary` | `p_conversation uuid` | Validated conversation UUID, `kind`, actual `expires_at`; Connection ID discarded |
| `send_message` | `p_conversation uuid`, `p_body text`, `p_request_id uuid` | Server message UUID/time and `sender:self` |
| Original `list_messages` | `p_conversation uuid`, `p_cursor uuid`, `p_limit integer` | Ascending messages after a cursor and forward `next_cursor` |
| New overload `list_messages` | Same three arguments **plus required** `p_direction text` | `older`: newest bounded page before cursor, returned oldest-to-newest; cursor is its oldest UUID when further history exists |

The original forward-only API could not fetch a bounded latest page or older history without traversing the entire conversation. The minimal overload adds that missing read operation, retaining the same approved response shape and **leaving the original three-argument function untouched**. `p_direction='newer'` delegates to the original function. No defaults on the new signature: explicit argument names distinguish the overload for PostgREST. Unknown direction, foreign/unknown cursor and limit outside 1–100 fail safely.

The new function reuses the existing gate, `messaging_authorize` and post-lock authoritative admission clock. Authenticated-only EXECUTE, fixed empty search path, membership, managed whole-round release, safety and exclusive E checks all remain mandatory. Anon/service/worker access is denied. No private table grant, new client clock, discovery or publication path was introduced.

The migration was reviewed, rollback-rehearsed, then applied only to verified local Supabase; the ledger advances **24 → 25**. Previously applied files and stored migration SQL remain unchanged. This is an additive read endpoint, not a replacement of the accepted messaging backend.

## Delivery, pagination and retry

Initial load verifies identity, requests the authorized summary, then reads **30 latest messages**. Responses are decoded into a whitelist: body, opaque message ID, server time and `self`/`other`. No peer profile UUID/name/age/location/email/photo, private vote, nonce, sequence counter, proposal or block reason enters the view.

“Load earlier messages” fetches one older page on user action. Every page is server ordered even when timestamps tie; no client timestamp/UUID sorting guesses sequence. IDs deduplicate overlap. Prepending restores the scroll offset using the height delta. Refresh loads one latest page and merges a shared canonical interval; if the new latest page has no overlap, it replaces the window rather than inventing order across a missing gap. At most **300 messages** are held; history loading stops at the cap and Refresh returns to a bounded latest window. Nothing downloads unlimited history automatically.

Refresh is explicit and also runs when an active page regains focus/visibility. There is **no polling and no Realtime**. One controller message operation runs at a time, so focus/manual refresh, send and history do not overlap. Requests have a 15-second abort/race budget: even an uncancellable delayed transport cannot leave the UI permanently busy. PostgREST requests receive the AbortSignal; the SDK's `getUser()` does not accept it and an underlying auth verification may linger, but its aborted result cannot initiate another message RPC or restore content. A background tab has no repeated message fetch. Instant delivery is not claimed; newly received peer messages appear on the next refresh.

The composer is multiline plain text. Enter sends; Shift+Enter inserts a newline; IME/composition and modified key combinations do not accidentally submit. It counts Unicode code points, matching the backend's **4,000 character /16,000 UTF-8 byte** contract, preserves exact body text and rejects empty/invisible-only text and unsupported controls. The counter appears near the limit. There are no media controls.

There are no optimistic delivered bubbles. A successful send clears the draft after the server receipt; canonical rows are then fetched. If that fetch fails, the message was acknowledged but may not be visible until Refresh. Ambiguous send failure keeps its exact body/nonce in memory and locks editing; Retry reuses them. Distinct intentional sends get new UUIDs. A nonce/body conflict does not silently substitute a new key; reopening the conversation is required to start a new intent. Revocation or auth change clears messages, draft and retry state.

## Deadlines and safety states

The header displays the actual server `expires_at` in **Bucharest time**, including its date. The browser never calculates “tomorrow 20:00” or rewrites legacy A+24h deadlines. Permanent Connections have no temporary countdown. A stopped enrollment does not close chat; no frontend participation inference gates messages.

The countdown is advisory. When the displayed deadline passes, sending is conservatively paused and one server refresh checks current authorization. No client clock can grant or extend access. A fresh server response may show conversion to a permanent Connection; a server denial clears the conversation. If the local clock is wrong or the check fails, the UI can remain paused until a manual authorized refresh. Business deadlines remain enforced by PostgreSQL regardless of frontend behavior. The separate mock transport supplies its own next-Bucharest-calendar-day-20:00 metadata, including tested DST transitions; the real UI does not invoke that mock deadline calculation.

The real RPC deliberately gives generic authorization failures: it cannot distinguish scheduled, expired, Block, ended or restricted peer states without leaking information. The real page therefore displays a neutral **“This conversation is unavailable”** and stops refresh/send after confirmed denial. Demo transport may explicitly show scheduled and expired scenarios; that is labeled mock state, not a new real status disclosure API. An actual session error clears content and offers Login. Unknown/malformed summaries fail closed. Local network errors expose only safe copy with retry.

Without Realtime, a newly committed Block cannot asynchronously erase a body already delivered to a browser. Future reads/sends are denied immediately by the server, and the next authorization denial clears memory/UI. This phase does not claim to retract screenshots, previously read content or instant client revocation while no request is running.

## Responsive design and accessibility

The header uses a neutral heart avatar and anonymous label, with explicit status text and a back link. Bubbles align self/other distinctly and expose readable timestamps, never participant identifiers. Bodies render as React text, not HTML. The info control explains anonymity and refresh behavior without exposing peer account reasons or future reveal functionality.

Desktop has a restrained side panel; mobile uses one column. Message text and long unbroken strings wrap, the pane scrolls independently, and history loading preserves position. Refreshed peer content scrolls only when near the bottom; your own confirmed send returns to the latest messages. Focusable controls have visible focus rings and accessible names; message send input has a label and descriptive hint. Error/status announcements avoid turning the whole historical transcript into a live announcement. Reduced motion disables smooth scrolling. Textarea uses a 16px font to avoid mobile focus zoom, safe-area padding and bounded resizing. Dynamic viewport units and `interactive-widget=resizes-content` improve supported mobile keyboard behavior; a real iOS/Android software keyboard has not been physically tested here.

The development controls are collapsed by default so they do not crowd the mobile composer. They are separate from the product UI and stripped from production together with their mocked messages and styling.

## Security and production boundaries

There is no direct browser query of private messages, no privileged key, no sender-ID argument, no Auth impersonation, no arbitrary fixture creation, no public clock override, no durable message-body storage, no body logging and no message notifications. The real adapter uses the existing publishable-key client only. User identity is verified before and after RPC completion, and the server still independently authenticates every operation.

Build inspection must confirm the dev route/module, seed dialogue, interrupt controls and mock-data banner are absent from production assets. The mock import is lazy and guarded by Vite's compile-time DEV constant, not merely hidden with CSS or a URL switch. The demo makes no messaging REST calls and does not touch fairness or real history.

Remaining dependencies: trusted conversation discovery, real authenticated HTTP/browser end-to-end rehearsal, production D2/clock proof, retention/erasure decisions, future abuse/rate controls, and independently reviewed Realtime subscriptions. None is silently resolved by this UI. Backend concurrent authorization tests are separate evidence from mocked UI tests.

## Verification and preservation

Ignored aggregate snapshots are `docs/matching-chat-ui-baseline.json` and `docs/matching-chat-ui-preservation.json`; they contain hashes/inventory, not user records. The original six accounts are never used to send test messages or log in through automation. All database messaging checks use newly registered synthetic fixtures and exact cleanup.

Executed distinct inventory: **312 tests: 308 passed, 0 failed, 4 deferred**. The frontend/solver regression ran 271 entries (267 passed, four existing production placeholders deferred), including all relevant authentication, routing, onboarding/profile/preferences, matching solver and messaging unit tests. Database verification passed **41/41**: the accepted 36-entry messaging suite, including its ten genuine concurrent-session races, plus five new reverse-pagination entries. There are **39 new entries** (34 frontend/controller/transport tests and five SQL pagination entries). The final changed frontend/controller/auth routing subset was rerun at **70/70**, overlapping the distinct inventory. The broader worker/publication database research laboratories were not rerun and are not counted as passing. Existing deferred production release, crash/fairness and real-finalization tests remain deferred.

The standalone Chromium mocked walkthrough passed **15/15 named checks**, with zero page errors, zero messaging REST requests and **zero Auth requests**. It verified initial latest-page anonymity, earlier pages, multiline/Enter send, stable retry with one rendered message, safe refresh recovery, 390px wrapping/no horizontal overflow, expired/unavailable/scheduled states, permanent and empty modes, initial error retry, explicit activation and the logged-out real-route Login redirect. The mock server's fixed daily deadline also has spring/autumn DST unit coverage. Browser screenshots were inspected at 1366×900 and 390×844; this is not a physical device keyboard or cross-browser certification. Ordinary authenticated no-ID routing and incomplete-onboarding behavior are covered by unit/central guard tests; there was no automated login to a protected account.

TypeScript, lint and production build passed. Lint retains only the pre-existing unused `privateClient` warning in `tests/rpc-security-test.mjs:43`. The existing main-chunk-size warning remains: the final bundle is 609.07 kB / 175.67 kB gzip, roughly 18 kB above the prior 591.16 kB. Final build duration was 9.32 seconds, with the existing plugin timing notice. There were no dependency or environment-file changes. Git whitespace checks passed with normal LF/CRLF notices. Final production JS/CSS inspection found no demo route, mock-data banner, control labels, seed dialogue or demo styling.

**Preservation exception — do not claim full Auth-row equality:** the final full-row Auth hash differs from the baseline. The existing identity fingerprint, which excludes **only `updated_at` and `last_sign_in_at`**, remains identical for all six accounts. Profiles, preferences, legal documents/acceptances, safety restrictions, participation, input heads/versions/history epoch and blocks all retain their exact fingerprints. Aggregate local Auth audit data recorded one `token_refreshed` and one associated `token_revoked` event at 12:33 UTC during the run. This is consistent with session maintenance, but the initiating client was not attributed. The mocked browser recorded zero Auth requests. The final full-row Auth preservation check therefore **did not pass**; no timestamps were restored or account records rewritten to make it pass. The owner should review this caveat rather than read “six accounts unchanged” as a blanket byte-for-byte claim.

The local ledger has 25 entries; the original 24 stored migration entries and all 82 original private function definitions retain their fingerprints. The Phase 3.0.1 and new pagination migration source files match their locally applied SQL. Synthetic messages/counters, conversations, daily matches, scopes and release receipts are empty after cleanup. Local PostgreSQL identity/settings and development container mounts/networks/ports are unchanged. Existing migrations, matching solver, production release boundary, Cloud configuration and Git HEAD were not rewritten. No reset, deployment, commit or push occurred.

The in-app browser runtime failed setup with a compatibility error. Browser verification used the **already installed standalone Playwright Chromium**, with a fresh unauthenticated context, loopback-only navigation and no added dependency. The initial sandboxed server listener was unreachable from that browser; the same Vite command was restarted on host loopback. No unrelated user listener was stopped. Mock browser tests initially observed a textarea before send completion and an ambiguous repeated permanent-status label; selectors/waits were corrected rather than weakening assertions. An initial TypeScript pass found parameter-property syntax incompatible with the project's `erasableSyntaxOnly` setting and a status union index; both were fixed. New lint warnings were corrected or narrowly documented for intentional control-character regexes.

## Exactly one owner browser acceptance scenario

1. In PowerShell, open `C:\Users\theli\Desktop\dating-app` and run **`npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`**. If that exact server is already running, use it rather than starting a duplicate.
2. Open **http://127.0.0.1:5173/__dev/chat?demo=1**. Verify the **DEVELOPMENT DEMO · MOCK DATA** banner. This is in-memory mocked messaging; no login, fixture credentials or real Supabase chat is involved.
3. See anonymous self/other bubbles and the actual demo deadline/countdown. Select **Load earlier messages**, noting that older rows prepend without jumping your current view. Write a multiline message using Shift+Enter, then Enter to send. Wait for the Send button to return before continuing.
4. Expand **Demo controls**, select **Interrupt next send**, and send another message. Retry the same message; it should appear once. **Fail next refresh**, then Refresh twice to check safe failure/recovery.
5. Collapse the controls, use browser mobile emulation around **390 × 844**, and check wrapping, scrolling, focus and composer placement. Expand controls again and select **Expired**, **Unavailable**, then **Permanent Connection**: ended states clear messages/disable sending; the permanent demo has no temporary deadline. These switches change only mock transport state, never a database clock.
6. In the same walkthrough, open `/app/chat`. Logged-out visitors go through existing Login; your ordinary signed-in account with completed onboarding sees the no-conversation state. Incomplete onboarding goes through the existing guard. No real account is assigned a demo or fake match. Removing `?demo=1` shows the local preview-off state; a production build has no demo route.

This is one UI acceptance walkthrough, not a separate database or live-message acceptance test. Stop after Phase 3.0.2 and wait for the owner's result.
