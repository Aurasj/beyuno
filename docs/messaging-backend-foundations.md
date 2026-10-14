# Phase 3.0.1 — Secure messaging backend foundations

## Scope and implementation inventory

This is local, registered-synthetic-only messaging. Production publication remains disabled. No chat UI, Realtime, attachments, notifications, identity progress, photos, Second Chance, scheduler or productive fairness was added.

The additive migration is `supabase/migrations/20261014020000_messaging_foundations.sql`. It was rehearsed in a transaction and rolled back, then applied to the verified local `supabase_db_dating-app` PostgreSQL 17.11 instance. The ledger advanced from 23 to 24 migrations. Previously applied migrations were not edited. There are no changes to Auth, onboarding, matching participation, publication or expiration policies.

Other implementation files:

- `scripts/messaging-acceptance.mjs`: guarded local acceptance, actual authenticated RPC calls, minimal response privacy checks and exact cleanup.
- `scripts/matching-worker-fixtures.mjs`: invokes messaging cleanup before removing the fixture publication registry, in the same teardown transaction.
- `tests/messaging.test.mjs`: command, remote-target rejection, response privacy and SQL quoting unit tests.
- `tests/messaging-db.test.mjs`: real PostgreSQL authorization, content, lifecycle, pagination, cleanup and independent-session race tests.
- `tests/preferences-db.sql`: existing regression now allocates two new rollback-only preference fixture accounts instead of temporarily editing existing accounts.
- `docs/messaging-backend-test-evidence.json`: sanitized test results; no identities or message bodies.

## Private schema

`private.messages` has a server-generated UUID primary key, `conversation_id`, `sender_id`, positive `sequence`, exact text `body`, server-assigned `created_at timestamptz` and UUID `client_request_id`. Conversation and Auth foreign keys use `ON DELETE RESTRICT`. They do not introduce an irreversible erasure cascade or an unapproved retention schedule.

Unique B-tree indexes on `(conversation_id, sequence)` and `(conversation_id, sender_id, client_request_id)` establish per-conversation order and actor-scoped retry uniqueness. These indexes support ascending keyset pagination and nonce lookup. UUID order and timestamp order are not delivery order.

`private.conversation_message_counters` has the conversation UUID primary/foreign key and a nonnegative `last_sequence`. Send locks this subordinate row, increments it and inserts the message in one transaction. Rollback restores both. This is not a global PostgreSQL sequence: concurrent different conversations do not expose a shared traffic counter. Ordering follows serialized admission, not browser time or network arrival order.

A trigger rejects message UPDATE/DELETE, including accidental owner writes, and checks that an inserted sender is one of the canonical conversation members. Table constraints check positive sequence, text bounds and uniqueness. Supported RPCs supply sender, timestamp and sequence; trusted database ownership remains an administrative trust boundary, not protection against a malicious database owner.

## RPC contracts

Only authenticated clients receive EXECUTE on these two public functions:

| Function | Arguments | Response |
| --- | --- | --- |
| `public.send_message` | `p_conversation uuid`, `p_body text`, `p_request_id uuid` | `{id, created_at, sender:"self"}` |
| `public.list_messages` | `p_conversation uuid`, `p_cursor uuid = NULL`, `p_limit integer = 50` | `{messages:[{id, body, created_at, sender:"self"\|"other"}], next_cursor:uuid\|null}` |

Sender identity comes from the existing verified `auth.uid()` path. There are no sender-ID, timestamp, sequence, generation, clock or publication arguments. Page limits must be 1–100; null and out-of-range values are rejected. The cursor is an opaque message UUID scoped to the authorized conversation. Unknown and foreign-conversation cursors produce the same neutral invalid-cursor error. Messages are ordered by the private sequence ascending; `next_cursor` is the last returned UUID only when another row exists. Every page is newly authorized. New appends continue after the cursor without duplicates or gaps; the endpoint does not promise a frozen snapshot across multiple page requests.

Send requires a caller-created UUID retry key. Scope is the **sender and conversation**, so the peer may independently use the same key. Exact same body/key returns the original ID and timestamp without incrementing the counter. Reusing the key with any different body is rejected; text is not silently normalized. Changing the key intentionally creates a distinct message. Transaction rollback leaves no successful receipt. The message itself is the durable successful-send receipt.

**Replay is not an authorization bypass.** Reads, new sends and same-key retries all recheck the current relationship and deadline. After expiration, Block, safety closure or End, even the original sender cannot recover message content or a send receipt through these APIs. A network failure across that boundary may therefore leave the client unable to confirm a previous send; security takes precedence over receipt availability. This differs deliberately from the existing private vote-receipt contract, which remains unchanged.

Invalid content/key/page/cursor/conflicting retry uses neutral SQLSTATE `22023`. Unauthorized, unavailable, unreleased, expired and closed relationships use `42501`. No error includes message content or a peer's safety/vote/profile facts. UUID/type errors remain normal PostgreSQL argument errors; no internal stack trace should be shown by future frontend code.

## Validation and privacy

Text must have 1–4,000 Unicode code points (PostgreSQL `char_length`, rather than browser UTF-16 units or grapheme clusters) and at most 16,000 UTF-8 bytes. Empty and whitespace/invisible-only strings are rejected, including common Unicode spaces, zero-width-only text and BOM-only text. C0/C1 controls are rejected except tab, LF and CR; PostgreSQL text cannot represent NUL. Meaningful multiline text, Unicode and exact leading/trailing whitespace are preserved. Invalid sends do not allocate an ordering slot.

This is plain text storage, not HTML sanitization, censorship or identity detection. Future UIs must render bodies as untrusted text, never inject them as HTML. Users can voluntarily type identifying information; anonymity here means that the API does not disclose hidden profile data. No names, birth dates, emails, city, peer UUID, private votes, vote timestamps, nonce keys, sequence counters, block details or proposal data are returned. Only `self`/`other` is returned for sender attribution.

No message bodies are written to application diagnostics, matching events or acceptance output. The acceptance CLI reports only aggregate checks and sanitized failures. PostgreSQL administrators can access retained plaintext: this is not end-to-end encryption. Production logging/observability configuration, backup access, abuse controls and rate limits require their own review before real-user integration; no new service was enabled here.

## Authorization, gate and clock authority

The exact current `private.lifecycle_authorize` is reused. Its existing privileged older-fixture fallback is insufficient proof of managed whole-round release, so `private.messaging_authorize` additionally requires:

1. A managed `synthetic_publications` row in `activated` state with the assignment's release ID.
2. Both canonical participants in the registered shadow fixture roster.
3. Existing hardened synthetic provenance (new accounts, valid fixture floor and scope).

A legacy bare synthetic release receipt cannot grant messaging, even when another lifecycle endpoint legitimately accepts that fixture. This deliberately blocks messaging for ordinary accounts until a separately approved production integration provides an appropriate release/provenance path. A receipt alone is not a proof of actual physical commit-time availability.

Member calls authenticate, acquire the exclusive transaction gate `(2101,1)`, then reuse managed admission's round/release locks followed by conversation/match locks. Send takes own nonce and message-counter locks afterward. No solver runs or external service is contacted under these locks. A fresh authoritative clock sample occurs **after necessary subordinate locks**. Mandatory Block, safety, finalization and End mutations already use compatible gating. A request arriving before a deadline but acquiring these locks after it is denied.

Admission is permitted at `t >= A`; temporary reads/new sends/replays require `t < E`. A pre-E admitted transaction may commit just after E; the finalizer waits for its gate and sees committed state. The background finalizer's run time never extends the business deadline. Neither frontend time, `now()` nor statement-start time decides admission.

Controlled clocks exist only in the existing trusted registered fixture infrastructure. Browser users cannot set them or invoke clock/cleanup helpers. The migration adds no new clock override.

## Temporary and permanent behavior

New fixed-policy fixtures expire at **20:00 Europe/Bucharest on the next round calendar day**, independent of their delayed activation minute. UTC `timestamptz` instants are authoritative. Across DST, durations can differ from 86,400 seconds; no A+24h deadline is introduced by messaging. Existing immutable legacy deadlines remain untouched.

Pause affects future enrollment, not an already authorized conversation. Block in either direction, missing safety state, suspension, deletion-pending state and safety exclusion deny both members' messaging. Safety closures are terminal; Unblock or trusted clearance cannot resurrect their message history.

Mutual Keep creates the existing permanent Connection on the **same conversation**. Original messages remain in place and per-conversation ordering continues; temporary E then no longer ends access while that Connection is active. Every other vote outcome closes the conversation. Unilateral End closes access for both without implying a Block and without exposing private votes. Neither conversion nor closure copies messages or removes secured historical records.

## Roles, retention and cleanup

| Role/boundary | Permission |
| --- | --- |
| anon / PUBLIC | No message RPC or helper EXECUTE; no direct table access |
| authenticated | Only send/list, with fresh explicit verified identity, membership, release, safety and deadline checks |
| service_role / matching_shadow_worker | No new message RPC/helper or table grants |
| private SECURITY DEFINER implementation | Owner executes schema-qualified SQL with empty fixed `search_path` |
| trusted local postgres fixture owner | Exact registered fixture setup/transactional teardown; no browser-accessible maintenance endpoint |

Both tables have RLS enabled with no client policies and all direct grants revoked. New private helpers explicitly revoke default PUBLIC EXECUTE. No views, Storage objects or Realtime publication were introduced. Private schema Data API exposure remains unchanged.

`private.messaging_cleanup_fixture` is owner-only and verifies the registered provenance and wholly synthetic pair membership. It removes exact fixture messages and counters before registry/lifecycle/Auth teardown in the same transaction. The immutable trigger is temporarily disabled under PostgreSQL's exclusive DDL table lock, restored before commit, and automatically restored on rollback. Clients cannot observe an unguarded committed state. Earlier regression fixtures with no messages are harmless no-ops. No existing-account record is deleted or modified.

Ordinary message editing/deletion APIs do not exist. Closed histories are immediately inaccessible through member APIs but retained internally. Exact retention periods, account erasure, moderation access/auditing and eventual bulk deletion remain unresolved dependencies; this phase makes no automatic deletion policy.

## Verification and preservation

Before migration, the local cluster identity, container mounts/settings, ledger and protected row hashes were captured without reading user rows into application output. Ignored local evidence files are `docs/matching-messaging-baseline.json` and `docs/matching-messaging-preservation.json`. They contain aggregate hashes/inventory only and are not intended for publication.

The focused messaging run passed **36/36 database entries** (35 child cases and their parent), no failures or skips, in 226.715 seconds. Five unit tests also passed. Ten genuinely independent-session races passed: distinct sends, same-key sends, conflicting-key sends, Block-before-send, send-before-Block, End-before-send, send-before-End, safety-before-send, a pre-E arriving retry admitted only after E, and a pre-E admitted message committing after E while finalization waits. No deadlocks or unexpected timeout/serialization failures occurred in the successful run.

An initial diagnostic run had 24 passes and 11 failures (including the parent). Synthetic Block assertions mistakenly used revision 0 after Start had advanced it to 1, and safety mutations mistakenly used real admission time after synthetic future-history setup. These were corrected to the established fixture revision and trusted private history-clock contracts; authorization and deadlines were not relaxed. A failed race-holder setup also revealed a test controller cleanup gap, now closed on setup failure. All fixture rows were removed and protected hashes matched even after that failing diagnostic run. The guarded owner scenario is now also verified by the successful automated suite.

The relevant serial regression run passed **368/372 entries**, zero failures or cancellations, with **four explicit historical production deferrals**, in 646.415 seconds. Combined with the 36 separately executed messaging database entries, the distinct verified inventory is **408 tests: 404 passed, 0 failed, 4 deferred**. There are **41 new entries** (five unit tests plus 36 database entries). Foundation, safety/signup, immutable snapshots/admission, lifecycle's 13 genuine races, worker/oracle/solver, precomputation, publication's nine genuine races, daily expiration/DST, preferences/RLS and frontend/authentication regressions passed. The preference regression was converted to new synthetic accounts before it executed; it no longer temporarily deletes/edits the six development accounts' preferences.

The regression run selected `tests/*.test.mjs` except the already separately verified `messaging-db.test.mjs` and the unrelated Phase 2.4.1 database research experiment, plus the existing isolated-lab guard/readiness unit files. Both local database test environment flags were enabled. The excluded research experiment was **not executed and is not counted**. No destructive laboratory experiment, reset, database restart or large population benchmark was run.

The four counted skips remain: competing strict-D2 real publishers, production crash/restart release-duration confirmation, productive fairness reconciliation, and automatic older real-conversation finalization. They are not successful proofs. This phase adds no skipped messaging test. Original publication and daily-expiration evidence artifacts were restored byte-for-byte after their existing test runners wrote results; the original Phase 2.4.5 artifact still has SHA-256 `637a487d76a267ebec396f76888b9d7a84c6e8a339aae452fbb1924128c2f657`.

`npx tsc -b --pretty false`, `npm run lint` and `npm run build` all passed. Lint retained the existing unused `privateClient` warning in `tests/rpc-security-test.mjs:43`; no new warning. Vite retained the existing large main chunk warning (591.16 kB / 170.06 kB gzip), with build duration 24.42 seconds; no frontend source or dependency changed. Syntax and Git whitespace checks passed apart from Git's normal LF/CRLF notices. A temporary preference fixture EOF blank line was removed.

Final read-only audit confirmed full-row aggregate hashes unchanged for six Auth users, six profiles, two preferences, two legal documents, six legal acceptances, one safety row and zero participation rows. Auth identity and the six input heads, six input versions, history epoch and zero blocks also matched. Original **23 ledger entries and all 77 prior private function definitions** retain their fingerprints. The new applied migration's stored SQL exactly matches its source file. There are now 24 applied migrations and 82 private functions.

All synthetic round, proposal, operation, receipt, conversation, match, vote, Connection and publication tables are empty; **messages = 0 and message counters = 0**. The immutable trigger is enabled. RLS, zero direct browser/service/worker grants, zero private helper grants, and no Realtime membership were verified. The existing two PostgREST DDL reload watchers are enabled and the private schema remains absent from the exposed API schemas. Container identity/mounts/ports/networks, PostgreSQL system identity and UTC/fsync/synchronous-commit/WAL/commit-tracking settings match the baseline. Git remains on `main` at `4f0bbe78254713565d3c4a41c78635033074312b`. No Cloud, Auth settings, environments, commit, push or deployment was touched.

The automated transport checks exercised genuine database roles/RPC permissions, not HTTP/PostgREST JWT signing, a browser or Realtime delivery. Those future integration tests remain out of scope; no claim is made that the messaging UI or production transport is implemented.

The controlled owner acceptance is also exercised by the automated tests. Independent-session tests use separate PostgreSQL backends, assert actual `pg_stat_activity` lock waits, bound waits, and cancel only their exact synthetic controller session. They do not use sequential object mutation as race evidence.

## Future integration boundaries and unchanged blockers

Production publication's physical availability/commit timing and stale-boundary proof obligations remain as documented in Phases 2.4.5/2.4.6. Messaging does not resolve or weaken D2. There is no production matching entry point and no API permitting browsers to fabricate conversations. Global serialization is the approved small-pool correctness strategy, not a measured production messaging throughput guarantee.

UTC wall-clock authority retains the existing lifecycle assumptions. This phase does not introduce monotonic-clock/failover proofs or claim resilience to arbitrary host clock steps. The private fixture clock labels simulated boundary checks accurately; they do not certify physical production availability across failures.

Future frontend or Realtime integration must preserve per-operation authorization and closed-content revocation; adding direct message SELECT policies or a Realtime table publication is not approved. Reveal counters must later derive from trusted message records under an independently reviewed anti-abuse/contribution policy; this phase grants no age/name/photo/clue access and does not increment reveal counters. Any future attachments, notifications, admin/moderation UI or encryption design require separate approval.

## Exactly one owner acceptance command

```powershell
& { Set-Location -LiteralPath 'C:\Users\theli\Desktop\dating-app'; node scripts/messaging-acceptance.mjs --synthetic-messaging acceptance }
```

This requires local Docker/Supabase to be running. Do not run it concurrently with other database fixtures or preservation audits. It refuses remote Docker overrides and arbitrary identity/round/URL arguments before creating fixtures. It creates four new registered synthetic accounts (two pairs, enabling a genuine nonmember check), sends from both participants, checks ordering/pagination and idempotency/conflicts, tests Block on one pair and exact next-day-20:00 expiration on the other, then transactionally removes only its own fixture data. Timing is explicitly labeled **controlled private synthetic clock**, not wall-clock duration or production release proof. Success reports `manual_messaging_passed:true`, `synthetic_cleanup:true`, unchanged six-account fingerprints and `production_release_enabled:false`. It logs no message bodies or pair identities. A failure returns nonzero and a sanitized message; do not reset or delete unrelated data to retry. Forced process termination or database unavailability can interrupt JavaScript's `finally`; surviving registered fixture rows then need trusted, exact-scope recovery, never a reset, wildcard deletion or existing-account cleanup.

Stop after Phase 3.0.1 and await the owner's result. No Phase 3.0.2 implementation, commit, push or deployment is authorized here.
