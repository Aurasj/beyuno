# Phase L3.1E: Auth observation diagnostics and runtime-only inspection

Baseline: milestone HEAD `eb2b7fd14c1260813645bcb72cd2ac2c12ac90f0` plus preserved, uncommitted L3.1A–D work. This phase implements diagnostics and verifies them offline. **The live runtime diagnostic, live Auth observation, SQL, container inspection/exec, helper execution, real Auth, mail/Storage reads or cleanup were not run.** Existing private policies, approvals, receipts and operation records were not edited.

**GO for owner review and a separately authorized runtime/service-metadata-only inspection. Live Auth E2E remains NO-GO.** A passing runtime diagnostic does not verify current database cleanliness, SQL/catalog compatibility, physical Storage absence, Mailpit contents or producer quiescence, and grants no observation, signup or cleanup approval.

## What changed

Observation now reports fixed stages/codes and independent lifecycle facts. The CLI preserves the innermost failed gate rather than flattening it to `ACCEPTANCE_BLOCKED`. Existing Docker/provenance/helper checks feed the same diagnostic context through a bridge; their assertions remain unchanged. Service inspection distinguishes each fixed service's metadata read, container identity, image pin and configuration validation. The six services are `db`, `auth`, `storage`, `kong`, `inbucket` (pinned Mailpit) and `rest`.

`auth-diagnostics.mjs` accepts only its declared stages and fixed errno whitelist. It never serializes or reads exception messages, assertion actual/expected values, stderr, SQL results, credentials, token-bearing links, container environments, cause chains or custom JSON serializers. Hostile getters/proxies cannot supply diagnostic contents. Errors thrown across nested gates preserve the first, deepest failed stage; outer checks are marked failed too. A failed check cannot subsequently be represented as successful.

| Check family | Representative stages/codes |
|---|---|
| Invocation and code identity | `input` / `INPUT_REJECTED`; `reviewed_code` / `REVIEW_CHANGED` |
| Owner/environment | `terminal` / `OWNER_TERMINAL_REQUIRED`; `environment` / `ENVIRONMENT_REJECTED` |
| Runtime/provenance | `runtime_identity`; `runtime_docker_socket` / `DOCKER_SOCKET_EACCES`; prefixed existing daemon/storage/helper/project checks |
| Service validation | `service_auth_inspect`, `service_auth_identity`, `service_auth_image`, `service_auth_configuration` (and the same fixed suffixes for the other five services) |
| Observation interlock | `observation_lock_acquire`; `observation_lock_release` / `LOCK_RELEASE_UNCONFIRMED` |
| Database | `database_inputs`, `database_prepare`, `database_dispatch` / `DATABASE_QUERY_FAILED`, `database_result`, `database_catalog` |
| Independent artifacts/work | `physical_storage`, `mailpit`, `smtp_activity`, `background_quiescence` |
| Completion/output | `final_verification`, `result_reporting` / `RESULT_REPORTING_FAILED` |

Other codes are the fixed upper-case stage plus `REJECTED`, or a whitelist errno suffix (`EACCES`, `EPERM`, `ENOENT`, `ETIMEDOUT`, `EEXIST`). This does not parse arbitrary subprocess stderr to manufacture precise causes. For example, a Docker client/query timeout whose existing process wrapper returns no typed errno remains a fixed stage failure with conservative reach evidence.

Every declared check reports `passed`, `failed` or `not_reached`. Repeated checks stay failed after a failure. A partially completed repeated check can therefore be failed even though an earlier iteration passed. An unforeseen failure outside a named gate reports `unclassified` / `UNCLASSIFIED_FAILURE` while preserving reach facts; it is never mislabeled as an input rejection. SQL/recovery entries inherited from the shared runtime catalog remain `not_reached` in a runtime-only probe; they are not executed.

## Independent reach and interlock facts

| Field | States and meaning |
|---|---|
| `sql_dispatch` | `not_reached`; `possibly_reached` immediately before attempting the fixed SQL transport; `completed_read_only` after that client acknowledges completion. Preparation failure is distinct from attempted dispatch. Response parsing/catalog/runtime failure may follow completed read-only SQL. This is not a claim of database cleanliness or rollback. |
| `observation_lock` | `not_acquired`; `acquisition_unconfirmed` before acquisition can fail/partially persist; `acquired` only after acquisition returns; `released` only after release returns successfully. `acquired` records confirmed acquisition, not proof the file still exists after a failed unlink/fsync sequence. |
| `lock_release` | `not_attempted`, `unconfirmed`, `confirmed`. Release becomes unconfirmed before calling unlink+directory-sync; an exception afterward leaves uncertainty even if the file has disappeared. |

All post-acquisition observation failures still retain records as before; no `finally` clears the lock. After completed release, a result-construction, serialization or output error reports its own stage and retains `sql_dispatch`/confirmed-release facts. Default stdout reporting now performs checked synchronous writes, handles partial writes and catches delivery failures, rather than relying on an asynchronous console write. Result formatting is checked before delivery; the receiver must receive the complete JSON line to rely on a successful report. If both output channels are unavailable or the process is killed, no diagnostic can promise delivery. This phase adds no persistent observation receipt.

The earlier unknown observation cannot be reconstructed retroactively. `not_started` means no acceptance journal, not that no SQL ran. Observation intentionally does not create an acceptance journal; its successful path releases the lock before reporting. Do not infer SQL reach or authorize a retry solely from absent files. New diagnostics make those paths distinguishable when output is delivered.

## Separate runtime-only command

`auth-runtime-inspection.mjs` is dispatched before constructing any live Auth adapter. It exposes no database, browser, observation, cleanup, mail or Storage capability. The existing Auth adapter explicitly rejects its command. Its diagnostic mode also rejects attempts to mark SQL dispatch or lock acquisition. There is no ordinary test/run-group route into this command.

The parser requires exactly:

```text
--fresh-synthetic-linux-e2e inspect-runtime auth
--owner-authorize=inspect-runtime:auth --reviewed=<current 64-hex source digest>
```

Observation/run/cleanup acknowledgments cannot authorize it; other groups, extra flags and arbitrary target/path/module overrides are rejected. The implementation requires the Linux owner terminal as normal **UID 1000**, rejects environment overrides, and validates the reviewed source before and after inspection.

The shared `runtime-readiness.mjs` gate uses existing `inspectFresh()`/`runningPlatform()` checks: fixed local Docker socket, machine/storage provenance, daemon/project/container/network/volume identities, approved Vector exception, the root-owned metadata helper/runtime approval, source/staged inputs, migration pins and identity-matching startup/smoke receipts. Pending operation/recovery locks block it. No state file is created or rewritten; the helper's existing read-only host directory metadata operation remains the only privileged operation.

It then reads and validates the six fixed service container descriptions using controlled Docker `inspect` commands, checks pinned image/configuration/namespace identities, repeats runtime and service inspection, and rejects drift. Output contains only fixed project/API, source/runtime digests, check states and reach facts. It does not dump container descriptions or environments.

Runtime-only inspection does **not**:

- Acquire/release the acceptance lock or read/create/write an acceptance journal.
- Execute SQL or call a database transport, even a read-only one.
- Execute anything inside containers, start/stop/reconfigure Docker resources or change socket permissions.
- Traverse the physical Storage tree, contact Mailpit, consume email links, create users or launch a browser.
- Invoke cleanup/recovery, refresh approval/policy values or modify existing receipts.

The existing helper may read fixed **host volume directory metadata** for provenance. That is distinct from the forbidden in-container physical-object traversal. No new helper, sudoers permission, dependency installation or system change is introduced. Docker-group access remains root-equivalent host authority; the application/npm/Codex remain normal-user processes. Runtime inspection is intentionally not serialized by an acceptance lock; repeated comparisons detect observed drift, not all possible concurrent changes. The owner must keep unrelated operations idle.

## Reviewed-code dependency coverage and capabilities

`review.mjs` follows the complete local import/re-export/literal dynamic-import closure of the explicit roots, relative CommonJS/TypeScript imports, and fixed `new URL(..., import.meta.url)` file resources. It includes the frontend entry/router/Auth closure, photo endpoint/processing dependencies, Docker and Windows credential guards, existing Linux diagnostics, helper source/policy example, all 51 pinned migration files, config/seed, package files and the review implementation itself. Current inventory: **196 files**. Files are hashed without executing their modules. External dependencies remain bound to the package lock; TypeScript's already installed parser is used, with no dependency or lockfile change.

Missing imports, malformed source, nonliteral dynamic module loads, path escapes and noncanonical/symlink files fail closed. Dynamic machine-specific paths are intentionally not imported or hashed as repository code: they remain separately validated against the private policy, binary hashes, root-owned runtime approval and provenance checks. Installed binary/package bytes and the host owner remain trusted under the existing model; the source digest is not a signed attestation against `developer` or root.

The digest now includes `scripts/local-docker.mjs`, `scripts/linux-fresh/diagnostics.mjs` and additional previously omitted transitive files. **Every old source approval is invalidated.** There is no silent refresh, pending-journal migration or reuse of old digests. Any pending operation appearing during implementation requires owner review under its original reviewed source; do not replace its digest to force cleanup.

Internal database capability names are now explicit: `observe:auth` permits only the fixed baseline read-only query; `run:auth` supports the existing run's read-only observations; `cleanup:auth` remains separately gated by recovery mode and its exact ownership checks. Observation cannot borrow run authorization, read a post-enrollment scope or call account deletion. `inspect-runtime:auth` is not an accepted database capability. Browser-run and cleanup approval boundaries remain intact; disclosure teardown and UUID-derived fixture email remain excluded from Auth scope.

## Owner review and exact future commands — not executed

1. Review the 18-path phase inventory below and the complete diff. Confirm the intended owner shell has stdin connected to a terminal and access to the already approved local Docker socket. Do not run npm/Codex as root, bypass terminal/socket gates or change permissions to make a check pass. Pure local checks can include `id -nG`, `test -t 0` and `test -w /run/docker.sock`.
2. Obtain the new source digest using files-only commands; review the new code rather than reusing an earlier printed digest:

   ```sh
   cd /home/developer/Projects/beyuno
   npm run linux:e2e:plan
   reviewed_digest="$(node --input-type=module -e 'import {reviewDigest} from "./scripts/linux-acceptance.mjs"; process.stdout.write(reviewDigest())')"
   ```

3. **Only with separate owner approval for runtime/service metadata inspection**, execute:

   ```sh
   npm run linux:e2e:inspect-runtime -- auth \
     --owner-authorize=inspect-runtime:auth --reviewed="$reviewed_digest"
   ```

   Successful output must identify `mode: auth-runtime-metadata-only`, `result: passed`, `sql_dispatch: not_reached`, `observation_lock: not_acquired`, `lock_release: not_attempted`, `databaseCleanliness: not_verified`, and `liveAuth: not_dispatched`. Adapter/database/physical-Storage/mail/quiescence stages remain `not_reached`. A normal inability to access the socket or terminal is an informative NO-GO; it is not a reason to widen privileges.
4. Review any failed stage/code and stop. Do not rerun observation, clear state, alter images/configuration or launch recovery automatically. A passing metadata diagnostic supports a **separate** decision about a new read-only database observation; it does not supply a catalog anchor or Auth approval. Observe's future command remains `npm run linux:e2e:observe -- auth --owner-authorize=observe:auth --reviewed="$reviewed_digest"`, but is **not authorized by this phase** and may create a retained observation lock if it fails. Its SQL/artifact/quiescence compatibility remains unverified.

## Exact L3.1E inventory

These **18 paths** differ from the preserved phase-start A–D workspace: six new and twelve updated. Earlier uncommitted work remains present.

| Path | Change |
|---|---|
| `scripts/linux-acceptance/auth-diagnostics.mjs` (new) | Fixed stage catalog, sanitization, nested failures and independent SQL/lock lifecycle facts. |
| `scripts/linux-acceptance/auth-runtime-inspection.mjs` (new) | Separate metadata-only command and repeated runtime/service identity checks. |
| `scripts/linux-acceptance/runtime-readiness.mjs` (new) | Shared owner-terminal/environment/runtime gate, no SQL or artifact capability. |
| `scripts/linux-acceptance/review.mjs` (new) | Source/resource dependency closure and updated digest. |
| `scripts/linux-acceptance.mjs` | Diagnostic dispatch, scoped error reporting, checked output and review exports. |
| `scripts/linux-acceptance/manifest.mjs` | Strict independently approved Auth-only `inspect-runtime` command. |
| `scripts/linux-acceptance/live.mjs` | Re-export shared runtime gate; retain Auth-only live adapter registry. |
| `scripts/linux-acceptance/auth-adapter.mjs` | Observation stage/lifecycle tracking and explicit observation capability; reject runtime diagnostic construction. |
| `scripts/linux-acceptance/auth-runtime.mjs` | Capability separation, fixed-query preparation/dispatch/result stages and SQL reach tracking. |
| `scripts/linux-acceptance/auth-artifacts.mjs` | Separate per-service inspect/identity/image/configuration diagnostics; validation rules unchanged. |
| `scripts/linux-acceptance/auth-live-observer.mjs` | Catalog, physical Storage, mail, SMTP, quiescence and final-check diagnostics. |
| `scripts/linux-fresh/diagnostics.mjs` | Export immutable existing stage names for the bridge; existing check semantics unchanged. |
| `scripts/matching-beta-checks.mjs` | Explicit new fake-only unit inventory member. |
| `package.json` | `linux:e2e:inspect-runtime` npm script only. |
| `tests/linux-auth-diagnostics.test.mjs` (new) | Stage/sanitization, capability, runtime-only, lifecycle, closure and reporting regressions. |
| `docs/beyuno-linux-auth-diagnostics.md` (new) | This report, command/approval contract and evidence limits. |
| `docs/beyuno-linux-auth-final-gates.md` | Current diagnostics link; retain historical D implementation/evidence. |
| `docs/beyuno-linux-portability.md` | Link current E scope/status without changing historical milestone evidence. |

## Offline evidence and remaining gates

Final offline verification passed: **625 unit checks, four historical skips** (606 passes from the 58-file explicit pure inventory, excluding the full listener-bearing photo test file, plus 19 explicitly selected non-listener photo cases); **44 mocked browser checks** in the seven-file browser inventory; TypeScript/Vite build, lint, **231 `.mjs` syntax checks**, and tracked/untracked whitespace checks. The new diagnostics file contributes 17 fake-only cases, including a loop over every fixed stage. Lint retains the existing unused `privateClient` warning and build retains the existing >500 kB chunk warning. No dependencies were installed. Browser previews used `PLAYWRIGHT_BROWSERS_PATH=/tmp/beyuno-playwright npm run test:browser`; the build used the fixed Linux URL and deliberately invalid offline public key. No historical database/media/legacy acceptance suite, wildcard execution, real diagnostic or observation was run. New tests fake every external boundary, including Docker subprocesses, SQL transport, terminal identity, artifact adapters and output failure. The metadata-only CLI is exercised through the real validators with fake Docker `inspect` output; no live command is run. Existing browser previews use pinned Chromium and mocked APIs, never the live isolated project.

The unknown earlier failure remains unknown. Current owner-terminal/socket access, actual service configuration and daemon readiness must be established by the separately approved runtime-only command. Database schema/cascade/catalog compatibility, physical Storage, Mailpit shape/contents, producer quiescence, genuine signup/session behavior and actual cleanup remain separate unverified gates. Production beta activation and broader Linux acceptance remain NO-GO.

Preservation verification: all 51 migrations, legal seed and source Supabase config remain byte-identical to `5a07d189096d2b336c2c8af27a5c41fcd49f8bf0`; publication seal, SQL smoke and Windows protected-account/ACL implementations are unchanged. A phase-start hash comparison confirms all **60 existing private/staged files** (including policy, receipts and `.env.local`) are unchanged and no private-state file was added or removed. Existing locks/journal remain untouched. HEAD is still `eb2b7fd14c1260813645bcb72cd2ac2c12ac90f0`; the index is empty. No commit, push or deployment was performed.

**Decision: GO for a separately owner-approved metadata-only runtime inspection from the intended Docker-enabled Linux terminal, after reviewing this implementation and its new digest. NO-GO for live Auth E2E, automatic observation retry, cleanup/recovery or production activation. Stop for owner review.**
