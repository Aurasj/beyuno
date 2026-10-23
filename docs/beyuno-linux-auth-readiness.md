# Phase L3.1C: genuine Linux Auth E2E infrastructure

**Historical L3.1C implementation record.** The [L3.1D final safety gates](beyuno-linux-auth-final-gates.md) now implement and statically enroll the Auth observer, physical Storage/global Mailpit evidence, quiescence and separate cleanup adapters. The missing-code/enrollment statements below describe C, not the current source. Immediate live signup remains NO-GO until the new separately authorized read-only enrollment and owner review pass. No live Auth run is authorized by either document.

Baseline: `eb2b7fd14c1260813645bcb72cd2ac2c12ac90f0` plus the preserved, uncommitted L3.1A/B work. Implementation and offline verification only. No genuine signup, confirmation, login, SQL execution, Docker inspection/lifecycle operation, private-policy change, photo service, recovery or live cleanup was performed.

**NO-GO for a live Auth run yet.** The genuine UI driver, independent first-enrollment query/transport, exact Auth cleanup builder/adapter, audit-retention verifier and durable request boundary exist and are tested offline. They are deliberately **not enrolled** in `liveAdapters`. The complete post-enrollment observer, physical/global-mail inventories and authoritative producer-quiescence implementation are still missing. Fakes cannot supply those missing live capabilities. The current executable fails at `LIVE_ADAPTER_NOT_IMPLEMENTED` before contacting Docker, creating a journal or registering an account. Approval flags do not bypass this.

## Implemented behavior

`tests/linux-e2e/auth.e2e.mjs` statically exports the Playwright driver in `auth-driver.mjs`. It has no automatic execution, discovery or arbitrary module/path loading. The pinned `playwright` dependency remains **1.64.1**; no dependency/lockfile changes or browser installation were necessary.

The driver uses two fresh nonpersistent Chromium contexts, each bound to one precommitted registration slot. It does not import cookies, profiles or `storageState`; service workers, downloads and WebSockets are blocked. It uses only `http://localhost:5173` and the fixed Linux API, never the six-account harness. It performs:

1. Empty-form, underage, age-attestation and Terms validation without Auth dispatch.
2. Email registration with the existing four legal/age metadata fields and pinned SDK's implicit-flow null challenge fields.
3. Unconfirmed-login denial, exact local-inbox confirmation and callback navigation.
4. Session persistence after reload, local logout, invalid-password denial and valid password login/logout, independently for both slots.
5. An invalid recovery-page boundary, recovery reload invalidation for one account, and password replacement followed by login/logout for the other.

This does **not** claim forced refresh-token rotation, expiry, recovery-link replay or concurrent-device acceptance. The manifest case now accurately says `session-persistence-reload`. These broader behaviors still need separate cases and live approval.

Passwords and issued access/refresh credentials remain in process/browser memory. No trace, HAR, video, screenshots, key values, headers or response bodies are logged or persisted. Browser-local session identity must match the slot. New credentials must have the expected authenticated subject/audience/role/issuer and nonexpired claims; only credentials issued into that context may authorize password changes/logout/refresh. Claim parsing is a containment check, **not signature verification**; Supabase verifies signatures. The application also performs its existing Auth user verification. No privileged key is obtained or exposed by this implementation.

The API fence accepts only reviewed Auth methods/endpoints and exact own-profile GET projections. It rejects RPCs, profile writes, Storage, private-photo processing, admin endpoints, other origins/ports and unexpected background Auth writes. No onboarding completion or disclosure page is allowed. An unknown request aborts and blocks the driver. Diagnostics contain fixed stage/code values only, never raw errors or request URLs.

Request payloads have exact field allowlists: alternate phone/email changes, extra identity fields, CAPTCHA/PKCE overrides and arbitrary password values are rejected. SDK requests require public/anon API key material; privileged/session keys cannot masquerade as that key. User/profile reads and account mutations additionally require credentials issued in that same context. Token-bearing verification links must exactly match the independently read intended inbox link, not merely an allowed origin/path.

## Request journal and enrollment evidence

The existing owner-only, atomic/fsynced journal and global lock remain authoritative. Before each logical operation, the core persists its exact planned subject. Before each committing Auth request, including confirmation/recovery **GET** verification, it persists:

- `request-intent`: unique request/operation IDs, fixed origin/path/method/kind and SHA-256 of the full target URL. One-time credentials in query/fragment are never recorded; the digest commits to the exact target without disclosing it.
- `request-submitted`, **before forwarding**.
- `request-acknowledged`: HTTP status and returned UUID when present, without credentials or raw payload.
- `enrollment-ack`: returned UUID and the precommitted synthetic email, before the independent post-request observation. That acknowledgement is still not independent ownership proof.

The independent observation must bind exactly one new UUID to the planned email, its in-run server timestamp and its immutable server-created `beta_account_origins.recorded_at`. Existing scope capabilities/certificates still reject foreign users, stale identities, forged handles and changed provenance. Email format alone never establishes ownership. Unknown/lost responses remain pending; recovery cannot adopt the account from its namespace. Request permits are private WeakMap capabilities. Pending requests cannot be called quiescent or retried as a new clean run.

Successful genuine-driver exercise closes its browsers and requires independent quiescence before entering persistent `awaiting_cleanup`. It **does not delete anything**. It retains `operation.lock`, records its certificate and awaits a separate cleanup authorization. Another mutating run is blocked. Failure/interruption retains `failed`/`uncertain` records and locks. No signal/client timeout is treated as server rollback.

## Independent baseline contract

`auth-observer.mjs` builds a fixed serializable **READ ONLY** transaction with statement/lock timeouts. The original `cleanSql()` is reused unchanged. It requires:

- Exact 51-entry migration ledger and verified repository/staged input hashes.
- Zero Auth users, identities, sessions, refresh tokens, audit/MFA records, and zero residual Auth tables other than the migration ledger.
- The existing legal/control singleton baseline, zero other public/private rows, exact private bucket configuration and no other Storage data tables beyond the reviewed bucket/migration infrastructure.
- Beta uninitialized, production disabled, profile RLS enabled, and existing anonymous/authenticated permission denials. The initializer is named only for permission inspection; it is never invoked.
- A schema fingerprint covering relations/ownership/ACL/RLS, columns/defaults, routines/ACL/configuration, policies, triggers, constraints, indexes, views, default grants, enums, roles and memberships. Seed/control/migration fingerprints are separate. A previously owner-reviewed catalog anchor is mandatory; a browser or arbitrary environment value cannot enroll one automatically.

Physical Storage, complete mail inventory and producer-quiescence evidence are separate required capabilities. Each must return the same verified daemon/container/policy identity, fresh observer challenge and read-only provenance. Empty logical `storage.objects`, an empty known mailbox, browser closure, a delay or one `pg_stat_activity` sample cannot replace them. The observer checks runtime identity again after collecting evidence.

`auth-runtime.mjs` implements the fixed database transport using the existing `runningPlatform()`, staged-input verification and migration pins. It permits only the current journal's exact owned operation lock, or an orphaned original lock plus this process's exact recovery lock. It checks owner terminal, runtime overrides, startup/runtime approvals and identity-matching historical smoke receipt. SQL is reconstructed from verified inputs and compared byte-for-byte; callers cannot pass a different query or command. Docker is addressed through the same verified fixed socket/container, with the existing controlled environment. Subprocess output is bounded/private and stderr is not forwarded.

These are **source/fake-verified contracts**, not fresh live database observations. The current smoke receipt remains historical `verified_clean` evidence; it does not prove the present Auth baseline or supply the new catalog anchor.

## Exact-scope cleanup and retained audit evidence

Cleanup requires a separate `cleanup:auth` approval, unchanged reviewed source/runtime, orphaned original process, exclusive recovery ownership, complete request acknowledgments, independent current ownership and producer quiescence. No arbitrary UUID/email/URL/SQL is accepted by the executable entry point. `createAuthCleanup()` reconciles the full journal certificate against independent evidence before dispatching a target.

The fixed Auth-only transaction obtains the existing lifecycle advisory lock and table locks. It rechecks seals, target UUID/email/creation timestamp/server-origin timestamp and that every current user belongs to the recorded cohort. Public/private tables must retain the pristine baseline except the six automatic account tables: profiles, legal acceptances, matching safety state, matching input heads/versions and account origins. Onboarded accounts, disclosure artifacts, beta admissions, unrelated data and any Storage object cause rejection.

Its sole explicit database deletion is `DELETE FROM auth.users` with exact UUID/email/timestamp predicates. Existing cascades must remove the expected application/Auth artifacts, or the SQL raises before commit. It does not disable triggers, add privileges, delete audit records, broaden deletion or repair unsupported cascades. A successful commit acknowledgement still requires a subsequent independent absence proof. A timeout/interruption retains uncertainty regardless of client exit; actual rollback is never asserted from that exit.

Auth audit records are **preserved in the database**. Before cleanup, their exact IDs, owned actor IDs, timestamps and row digests are retained in `audit-preserved`; payloads are not copied. Foreign/unattributable or changing audit records block cleanup. The final Auth-specific verifier requires every other count/inventory to be empty, unchanged catalogs/seals, authoritative quiescence and the exact retained audit set. The recovery core invokes that verifier itself; it does not accept a driver's Boolean. Terminal evidence records the retained-audit digest. This is artifact cleanliness **with audit retention**, not a return to the original all-zero audit baseline.

The original fresh-smoke `assertClean`/SQL and other groups' zero-baseline requirements remain strict. Consequently, retained audit rows will block a subsequent first-enrollment-style group or fresh smoke. A separately reviewed cross-group retained-evidence policy is needed before broader acceptance; this phase neither deletes audits nor relaxes those baselines.

Mail cleanup uses exact mailbox **and** message ID. The resource ID hashes both because Inbucket IDs are unique within a mailbox. The certificate additionally preserves recipient, timestamp and message/link digest. No `latest` alias, mailbox purge, message body persistence or arbitrary endpoint is used. An exact DELETE acknowledgement must be followed by exact-message 404 and independent complete mail/quiescence verification. Protocol shapes were checked against the primary [Inbucket message API](https://github.com/inbucket/inbucket/wiki/REST-GET-message) and [mailbox API](https://github.com/inbucket/inbucket/wiki/REST-GET-mailbox); compatibility with the running image remains unverified.

## UUID/email conflict: bounded solution and blocked scope

Genuine signup cannot preselect its UUID. `private.disclosure_fixture_user()` in unchanged migration `20261015040000_informed_disclosure_enrollment.sql` requires `<auth UUID>@worker-fixture.invalid`, registered shadow scope and creation-floor provenance. Those SQL checks remain intact.

The Auth-only cohort instead binds intent → returned UUID → independently observed origin and never completes onboarding or creates disclosure records. Its exact Auth-only cleanup rejects disclosure rows. This avoids invoking incompatible teardown for this bounded group. It does **not resolve disclosure teardown for genuine users**. Profile/disclosure/later fixture compatibility remains blocked pending a separately reviewed additive capability/schema plan. Email rewriting, legacy impersonation, trigger disabling, broad deletion and migration changes are prohibited workarounds.

## Remaining implementation and live gates

Before any first genuine signup:

1. Implement/review the post-enrollment read-only observer that enumerates the entire Auth/application ownership graph, sessions/residuals and attributable audit records. The implemented first-enrollment SQL intentionally rejects all accounts and cannot serve as that observer.
2. Bind complete physical Storage inventory, global mail inventory and authoritative background-producer/dispatch quiescence to verified runtime sources. Known-mailbox polling is not a global inventory. No unsupported capability is assumed from the metadata-only privileged helper; this phase installs no helper and expands no sudoers policy.
3. Obtain separately authorized read-only live evidence for the catalog anchor, pinned image-specific Auth cascade graph, local inbox shape, all relevant residual tables and producer behavior. Never turn missing evidence into zero counts. Unknown/missing cascades must remain a blocker, not trigger broader SQL deletion.
4. Review/enroll the static Auth adapter and connect the existing cleanup CLI to owned-orphan recovery preflight/adoption and the Auth-specific final verifier. The current default `verifiedRuntime()` correctly rejects pending locks; it must not be reused as if it were the owned recovery preflight. The new read boundary is for the verified owned-lock phase, after acquisition/adoption.
5. Verify owner-controlled Vite source/process at the exact frontend origin, the isolated API/public key, exact Auth callback configuration, local mail, pinned browser/OS libraries and network isolation. Previously wildcard API/DB/mail bindings require explicit owner review; no firewall or service configuration is changed here. The committed Auth configuration currently has confirmations enabled, 1-second email cooldown and 30/hour email limit; live effective values still need verification.
6. Review the complete source diff/current digest and authorize exactly one two-account Auth run. Authorize cleanup separately after reviewing its durable state. Approval for inspection or signup is not cleanup approval. Any uncertainty stops; no automatic retry, recovery or record deletion.

There is currently **no runnable live Auth command ready for approval**. These exact files-only commands are available now:

```sh
npm run linux:e2e:plan
npm run linux:e2e:status
```

After the missing implementations, read-only review and static enrollment, the owner would copy the **current** `reviewed` digest from plan, then separately authorize:

```sh
# Future only; currently rejected before live work. Do not execute in L3.1C.
reviewed_digest='PASTE_CURRENT_REVIEWED_SHA256_FROM_PLAN'
PLAYWRIGHT_BROWSERS_PATH=/tmp/beyuno-playwright npm run linux:e2e:run -- auth --owner-authorize=run:auth --reviewed="$reviewed_digest"
# A different, later owner approval, after browser shutdown and state review:
npm run linux:e2e:cleanup -- auth --owner-authorize=cleanup:auth --reviewed="$reviewed_digest"
```

Future owner-reviewed operational prerequisites, before those live commands (not executed here):

```sh
id -nG
npm run linux:fresh:inspect
git check-ignore --quiet .env.local
test "$(stat -c '%u:%a' .env.local)" = "$(id -u):600"
# Only when an owner-controlled Vite instance is not already serving this source:
npm run dev -- --host localhost --port 5173 --strictPort
```

The inspection command checks infrastructure only; it does not supply the missing Auth database/producer proof. No currently implemented CLI command performs the complete new read-only Auth baseline enrollment. That capability and its explicit observation approval must be reviewed before any signup command can become executable.

Do not substitute the legacy six-account runner, `linux:fresh:check`, `verify-clean`, `supabase db reset` or manual SQL. Production beta activation/publication remains **NO-GO**.

## Exact L3.1C file inventory

Modified relative to the preserved L3.1A/B snapshot (9 paths):

```text
docs/beyuno-linux-acceptance.md
docs/beyuno-linux-portability.md
scripts/linux-acceptance.mjs
scripts/linux-acceptance/manifest.mjs
scripts/linux-acceptance/recovery.mjs
scripts/linux-acceptance/runner.mjs
scripts/linux-acceptance/scope.mjs
scripts/linux-acceptance/state.mjs
scripts/matching-beta-checks.mjs
```

New (11 paths):

```text
docs/beyuno-linux-auth-readiness.md
scripts/linux-acceptance/auth-cleanup.mjs
scripts/linux-acceptance/auth-driver.mjs
scripts/linux-acceptance/auth-evidence.mjs
scripts/linux-acceptance/auth-mail.mjs
scripts/linux-acceptance/auth-observer.mjs
scripts/linux-acceptance/auth-requests.mjs
scripts/linux-acceptance/auth-runtime.mjs
tests/linux-auth-browser.test.mjs
tests/linux-auth-infrastructure.test.mjs
tests/linux-e2e/auth.e2e.mjs
```

All earlier L3.1A/B paths remain uncommitted. No application/Windows code, dependencies, historical SQL, legal seed, Supabase configuration, private policy, approval, receipts, credentials or state files were changed by L3.1C.

## Non-database verification

The new Chromium tests load the actual SPA through a test-owned ephemeral Vite bridge while preserving the browser's fixed frontend origin. All Supabase/mail responses are fake, credentials are invalid/generated test-only values, and a test-only browser proxy blocks unhandled egress. HTTP redirect navigation is simulated so the bridge can intercept every frontend hop. This does not validate real Kong/Auth/SMTP or database behavior.

- **19 new fake-only Auth tests passed**, included in the safe unit inventory. They cover request ordering/uncertainty, public-key and session containment, callback/inbox provenance, replay/staleness, independent baseline rejection, fixed SQL transport/owned-lock gates, forged cleanup, orphan detection, exact mail removal, audit retention and separately authorized cleanup. The combined L3.1B/C focused infrastructure inventory has 49 cases.
- Explicit unit inventory excluding the entire photo-listener file: **561 passes, four historical skips**, 56 named files. All test-enabling `RUN_*`/`PHOTO_*` variables were removed for this run. No database/media inventory was selected.
- Explicit non-listener photo decoding/configuration/proxy/fake-Auth selection: **19 passes**. Distinct unit evidence therefore totals **580 passes, four historical skips**; focused repetitions are not added again.
- Full mocked browser inventory: **44 passes**, including the three new actual-SPA Auth-driver tests (complete flow, remote callback denial, cross-context session denial). The Auth tests were also rerun after request-fence hardening. No live endpoints were used.
- TypeScript/Vite production build passed with deliberately invalid preview key material. The existing bundle-size warning remains. Lint passed, zero errors, with the same historical unused `privateClient` warning in `tests/rpc-security-test.mjs:43`.
- Syntax checks passed for all **29** modified/new JavaScript modules in the accumulated working tree. Changed JSON parsing, tracked diff checks and new-file whitespace checks passed.
- Actual files-only plan/status passed: eight groups, Auth driver present, all live adapters disabled, state `not_started`, database cleanliness explicitly `not_verified`.
- Preservation snapshot: **507 of 516** pre-existing source/private inputs unchanged; the other nine are exactly the declared shared documentation/runner changes. All **114** captured Supabase source/staged/private files are unchanged, including `.env.local`, policy and runtime receipts. All 51 migrations, legal seed and Supabase config independently match the original baseline byte-for-byte.
- The smoke receipt remains `verified_clean`; there is no operation lock, recovery lock or real acceptance journal. `.env.local` remains ignored and `0600`. HEAD remains `eb2b7fd14c1260813645bcb72cd2ac2c12ac90f0`, index empty. Accumulated L3.1A/B/C working inventory: **37 paths (11 modified, 26 new)**, including this phase's 20 paths. Nothing was staged, committed or pushed.

Ready for source/owner review. **NO-GO for live Auth acceptance and production activation** until the explicit missing capabilities and owner gates above are satisfied. The earlier portability/synthetic-smoke GO is preserved as historical evidence.
