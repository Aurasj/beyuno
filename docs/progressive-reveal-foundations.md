# Phase 3.1.1 — Progressive reveal backend foundation

Historical Phase 3.1.1 contract below. Phase 3.1.3A replaces only the disclosure-disabled placeholder with enrollment-gated allowlisted disclosure; see [automatic-profile-disclosure.md](automatic-profile-disclosure.md). Message progress and its thresholds remain unchanged. Unenrolled fixtures now expect disclosure denial.

Scope: authorized conversation progress, with **all personal disclosure disabled**. No UI, profile-field assignment, photo handling, consent UI, production publication, daily-policy change or Phase 3.1.2 work.

## Files and migration

- `supabase/migrations/20261015010000_conversation_reveal_progress.sql`: two narrow authenticated RPCs. No new tables, counters, backfill, indexes, profile policies or replacements of existing functions.
- `scripts/reveal-progress-migration.mjs`: fixed local rehearsal/application with full protected-data hashes, old function/ledger comparison and profile privacy checks.
- `scripts/reveal-progress-acceptance.mjs`: owner-invoked synthetic acceptance using actual local GoTrue login and PostgREST.
- `tests/reveal-progress.test.mjs`, `tests/reveal-progress-db.test.mjs`: focused command, SQL/HTTP authorization, milestone and lifecycle tests.
- `scripts/chat-local-fixture.mjs`: recognizes the explicitly named 26th migration as well as the accepted 25-entry baseline; unrelated additional migrations remain rejected.
- `tests/chat-pagination-db.test.mjs`: existing test budget increased from 40 to 180 seconds after a slow local fixture setup exceeded the old limit. Assertions and server deadlines are unchanged.

The additive migration was rehearsed with ROLLBACK, then applied only through the fixed local Docker socket/project/database. The ledger advances 25 → 26. Existing migrations are unchanged. The existing six developer accounts are never fixture participants. Aggregate preservation artifacts use the ignored `docs/matching-reveal-progress-*.json` pattern; no credentials or user records belong in source/evidence.

## Qualifying message policy v1

`persisted-valid-message-v1` counts each distinct immutable persisted message in the authorized conversation when its sender is one of the canonical two members and its body satisfies the existing `private.messaging_text_valid` contract. That contract rejects empty/invisible-whitespace-only content, unsupported controls and oversized text. Valid short replies and emoji count normally. No browser counter, timing claim, message length score or content-quality model is trusted.

Message IDs are unique; `(conversation_id, sender_id, client_request_id)` is unique. Successful nonce replay returns the same message without insertion and adds no progress. Invalid/conflicting sends and rolled-back transactions contribute nothing. Distinct deliberate messages with identical text count separately: deduplicating common short replies would penalize legitimate conversation. Both participation minima must still be met, so one sender cannot unlock a milestone alone.

This is a deterministic, reciprocal policy, not a proof of meaningful conversation or protection against two colluding accounts. It introduces no arbitrary content scoring or rate limits. Future abuse controls require separate approval. Any future qualifying-rule change must explicitly version its historical semantics.

Existing messages are counted on the first read under the same rule. No initialization, rewriting/deletion or bulk backfill occurs. Permanent Connections retain progress because the same conversation and immutable messages persist.

## RPC contracts

Both accept only `p_conversation uuid`, return JSONB and use authenticated EXECUTE, SECURITY DEFINER, an empty fixed search path and schema-qualified SQL. PUBLIC, anon, service_role and matching_shadow_worker receive no EXECUTE. No direct table grants, views, Realtime exposure or profile RLS changes are introduced.

`get_conversation_reveal_progress` returns:

```json
{
  "policy_version": "persisted-valid-message-v1",
  "authorized": true,
  "qualifying_messages": { "total": 5, "self": 3, "other": 2 },
  "unlocked_level": 1,
  "next_level": {
    "level": 2, "total_remaining": 5,
    "self_remaining": 1, "other_remaining": 2
  },
  "milestones": [
    { "level": 1, "total_required": 5, "each_required": 2, "unlocked": true },
    { "level": 2, "total_required": 10, "each_required": 4, "unlocked": false },
    { "level": 3, "total_required": 15, "each_required": 6, "unlocked": false },
    { "level": 4, "total_required": 20, "each_required": 8, "unlocked": false }
  ]
}
```

Counts are relative to the authenticated caller. `next_level` is null at level 4; otherwise each remaining condition is reported independently. Total and both member thresholds must pass. Thus 9+1 remains level 0; 3+2 unlocks 1; 6+4 unlocks 2; 9+6 unlocks 3; 12+8 unlocks 4.

`get_conversation_disclosure` reuses the same authorization/progress function and returns only:

```json
{
  "authorized": true, "unlocked_level": 4,
  "disclosure_enabled": false, "fields": {}, "photo_access": false
}
```

`authorized` means the conversation is currently authorized at the backend's admission point. It does not grant identity access. Unauthorized requests fail with neutral SQLSTATE 42501 and receive **no counts or personal fields**; they do not get a distinguishable reason or a record confirming that a guessed UUID exists. All profile fields, including name, age/birthday, city, biography, gender, clue and photographs, remain absent at every level. The response contains no peer IDs, message bodies, timestamps, votes or nonces.

Future field-to-level mapping requires explicit owner approval, a forward migration and independent server-side field projection. Future photos additionally require bilateral consent and appropriate media access controls. Neither is implied by level 4. Frontend hiding alone is not authorization; existing owner-only profile RLS remains enforced even after a level unlocks.

## Lifecycle and concurrency

Each call verifies the existing server identity, acquires the exclusive transaction gate `(2101,1)` and calls **`private.messaging_authorize`**, including managed synthetic release/provenance, canonical membership, safety, Blocks, conversation state and temporary/permanent lifecycle checks. An ordinary authenticated session or bare legacy fixture receipt is insufficient. Protected existing accounts remain outside the accepted synthetic messaging contract.

The progress aggregation runs while that same gate is held. It then samples `private.messaging_admission_time` **after aggregation and authorization locks**, so a temporary deadline reached during aggregation denies the response. Backend time and the stored E govern access; the browser cannot set counts, unlocks or deadlines. The gate requires READ COMMITTED and serializes sends/finalization/Block/safety changes. An admitted read may commit after E; a later closure cannot retract information already returned.

A reader waiting behind an admitted send sees its committed row, not an uncommitted or partial counter. Concurrent successful sends count once each. Missing/restricted safety, Block, non-Keep closure, expiry or End deny both RPCs. Unblock cannot resurrect closed access. Mutual Keep preserves the same conversation and level while the permanent Connection remains active. Existing daily fixed expiration, legacy deadlines, Keep votes and production release restrictions are unchanged.

Counts are derived with an indexed conversation filter over stored messages. Exact counts validate stored bodies and hold the existing small-pool global gate; this is intentionally simple and has no production throughput proof. Large histories may require an independently reviewed transactional projection later. No cap silently truncates progress.

## Verification

Final selected inventory: **69 tests, 68 passed, 0 failed, 0 cancelled, 1 explicitly deferred**. The final reveal/command suite ran 22 entries: 21 passed and one HTTP test deferred, in 359.900 seconds. The selected unchanged pagination/messaging/local-harness regressions passed 13/13; chat frontend/controller regressions passed 34/34. Overlapping reruns are not double-counted. The full historical test suite, production release labs and browser E2E were not rerun or counted.

Diagnostics are retained in `docs/progressive-reveal-test-evidence.json`: the first attempt ran 34 entries (16 passed, 15 failed, 3 cancelled) after the old 40-second pagination and initial 240-second reveal parent budgets elapsed; subsequent children reported that their parent had finished. Batching authenticated sends, sharing one registered synthetic round across isolated pairs, and larger test-only budgets resolved that problem. The second run had 35 entries (33 passed, 2 failed): the actual HTTP preflight failed, and its parent consequently failed. All SQL assertions passed. The final run reports that unavailable HTTP test as deferred, not successful. Preservation checks passed after each completed attempt; no timestamps or protected records were restored to manufacture equality.

TypeScript, lint and production build passed. Lint retains the existing unused `privateClient` warning in `tests/rpc-security-test.mjs:43`. Vite retains the existing >500 kB chunk warning (609.07 kB main JS, 175.66 kB gzip) and plugin timing notice; build 13.60 seconds. No frontend, dependency or environment file changed. Git whitespace checks passed with normal LF/CRLF notices. No credentials were found by the focused source/artifact check.

The owner command below was **not executed**. SQL role tests exercise actual authenticated ACLs with verified test claims; an additional test is prepared for two genuine local GoTrue sessions and PostgREST. That HTTP test is explicitly **deferred in this environment**: `127.0.0.1:54321` returns ECONNREFUSED. Kong/Auth/REST containers report running and Kong's configured binding is 54321, but its runtime port-binding list is empty. No services or network configuration were restarted/changed to bypass that blocker. A preflight skip is permitted only for the known unavailable local API; unsafe configuration/identity errors remain test failures. The independent-session SQL test observes a real PostgreSQL lock wait. No mocked transport is used as proof of new authenticated HTTP behavior.

The migration runner verified full protected Auth/profile/preference/legal/safety/participation/input-history fingerprints before and after rehearsal/application. The post-test audit again compares the pre-migration baseline, all old public/private function definitions and 25 previous ledger entries, and checks that the new stored migration matches its source exactly. Six original Auth accounts remain. Exact cleanup leaves zero synthetic messages, counters, scopes and daily matches. The existing message immutability guard remains enabled. Only the new migration ledger entry and two function definitions persist. Aggregates are stored in ignored `docs/matching-reveal-progress-baseline.json` / `docs/matching-reveal-progress-preservation.json`; no private user records are exported. Git remains on `main` at the inspected HEAD, with no commit, push or Cloud operation.

## One owner manual acceptance

**Prerequisite:** the local Supabase API must respond at `http://127.0.0.1:55321` before running the owner command. Database-only tests do not establish HTTP readiness. The owner command remains explicitly invoked; it is not run during port recovery. From this repository:

```powershell
# Run from the repository root.
& { node scripts/reveal-progress-acceptance.mjs --local-synthetic-reveal acceptance }
```

The explicit command prepares two new registered synthetic accounts and one managed conversation, logs in each through real local GoTrue, sends messages through the normal `send_message` RPC, and prints the anonymous 0+0 → 3+2 → 6+4 → 9+6 → 12+8 checkpoints. Check levels 0 → 1 → 2 → 3 → 4 and `personal_fields_returned: 0`, `photo_access: false` at every checkpoint. Both authenticated clients independently verify the mirrored counts and deny-by-default disclosure response.

It then signs out, cleans only its exact registered fixtures using the existing guarded cleanup, and verifies full protected-data preservation. Success ends with `manual_reveal_acceptance_passed`, `synthetic_cleanup` and `protected_full_rows_unchanged` true, and `production_release_enabled` false. No emails, passwords, tokens, IDs or bodies are printed. This is a terminal-led backend acceptance; it does not add or demonstrate a reveal UI.

The CLI pins `http://127.0.0.1:55321` and verified local Docker; it refuses remote environment/targets or existing fixture scopes. Its private synthetic clock gives a bounded test period while retaining the canonical stored daily deadline; it does not prove wall-clock/DST availability. Existing dedicated deadline tests remain authoritative for that policy. Do not force-terminate during cleanup. Process/power/database failure can interrupt JavaScript cleanup; any surviving registered scope needs trusted exact-scope recovery through existing fixture tooling, never a reset, wildcard deletion or protected-account cleanup.
