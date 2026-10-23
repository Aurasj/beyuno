# Beyuno Phase L1 / L1.1 / L1.2A / L1.2B / L1.2C / L2.1: Linux portability and secure startup

Date: 2026-10-20. Approved source baseline: `5a07d189096d2b336c2c8af27a5c41fcd49f8bf0`.

Phase L3.1E adds [sanitized Auth observation diagnostics and separately gated runtime/service metadata inspection](beyuno-linux-auth-diagnostics.md). Offline implementation is ready for owner review; the live diagnostic was not run. Old reviewed-code digests are invalidated. GO is limited to a separately approved metadata-only inspection; live Auth, SQL observation, artifact checks, cleanup and production activation remain unapproved/NO-GO. Existing portability/synthetic-smoke evidence and private records are preserved.

Phase L3.1D adds the [Auth final safety gates and exact inventory](beyuno-linux-auth-final-gates.md): independent post-enrollment ownership/session proof, physical Storage absence, global pinned-Mailpit evidence, bounded producer quiescence and reviewed Auth-only live/cleanup enrollment. This is offline implementation evidence, not live acceptance. Immediate signup remains NO-GO until separately authorized read-only live enrollment and owner code/catalog/runtime/network review pass. Production beta remains NO-GO. The B/C missing-implementation statements below are historical and superseded only within this Auth-only scope; the accepted portability/synthetic-smoke milestone and its original evidence limits remain intact.

Phase L3.1A application compatibility work is documented separately in [Linux application compatibility](beyuno-linux-application-compatibility.md), based on milestone commit `eb2b7fd14c1260813645bcb72cd2ac2c12ac90f0`. It adds explicit Linux signup/photo targets and fake-only checks; it does not authorize photo-service startup/recovery, account creation, database acceptance or production activation. The prior portability/smoke evidence below retains its original scope.

Phase L3.1B adds [Linux acceptance infrastructure](beyuno-linux-acceptance.md): an explicit eight-group manifest, private lifecycle journal, scoped capabilities and conservative cleanup/recovery primitives tested with fakes. All live groups remain disabled pending reviewed drivers, independent observers and exact cleanup adapters. Existing disclosure teardown's fixture-email restriction is a concrete blocker; no SQL/protection bypass is introduced. This phase grants no account creation or live-test approval.

Phase L3.1C adds the [genuine Auth driver and readiness report](beyuno-linux-auth-readiness.md), fixed read-only baseline query/transport, durable per-request journaling and exact Auth-only cleanup with retained audit evidence. The actual application UI is exercised with pinned Chromium and fully mocked Supabase/mail traffic. No genuine Auth/SQL/Docker operation is performed. Live Auth remains **NO-GO** until post-enrollment ownership observation, complete physical/mail inventories, producer quiescence and static run/cleanup enrollment are implemented/reviewed. Auth avoids disclosure writes; the UUID/email constraint remains a blocker for later groups. The existing portability/synthetic-smoke GO and production beta NO-GO are unchanged. L3.1C's exact 20-path change inventory and final verification are in that report; L3.1A/B work is preserved.

**Current acceptance: GO for the isolated Arch Linux portability and guarded synthetic-smoke milestone. Production beta activation remains NO-GO.** Owner-authorized startup, installation of the reviewed helper/runtime approval, live read-only inspection and one guarded synthetic smoke have completed. Final read-only review found an identity-matching `verified_clean` receipt and no operation/recovery locks. Broader Linux acceptance and Windows runtime revalidation remain pending. No smoke rerun, SQL, recovery, container changes or commit is authorized by this checkpoint preparation.

Earlier blocker, NO-GO, not-installed and not-yet-run statements below describe their named implementation phases. They are retained as history, not current cleanup/startup instructions. The current evidence and its limitations are recorded immediately below; [helper instructions](beyuno-linux-metadata-helper.md) remain a reference for separately approved installation/rollback, not a request to reinstall the existing helper.

## Accepted live milestone and evidence limits

- The existing `beyuno-linux-fresh` instance has ten running project containers and healthy PostgreSQL, as verified during the preceding live read-only review. Native daemon/storage identity, the started receipt, separate root-owned runtime approval, pinned Vector identity and root-installed metadata verifier passed inspection. Application/npm/Codex processes remain unprivileged; the helper has only its fixed metadata operation.
- The owner reported the completed smoke's `initial_auth_accounts: 0`, `rollback: verified`, `beta_initialized: false`, `production_enabled: false`, and checks `clean-baseline`, `synthetic-provisioning`, `authorization-boundaries`, `sealed-beta-and-publication`.
- Final acceptance directly inspected the owner-only `0600` `smoke.json`: status `verified_clean`, well-formed operation/application-name pairing, matching live daemon/container/policy identity. `operation.lock` and `recovery.lock` were absent; no unexpected top-level state entries were present. A repeat read-only inspection passed without changing records or dispatching SQL.
- The launcher accepts smoke success only after client completion, explicit rollback, a second read-only baseline check and the exact rollback sentinel. The receipt records the accepted outcome, not raw SQL output or a cryptographic SQL transcript; the recovery path can also record `verified_clean` after its separate proof. The owner's completed-run report and matching receipt support this milestone. No fresh SQL cleanliness check was performed during final acceptance/checkpoint review. This is proof of the modeled baseline at completion, not continuous monitoring, a byte-for-byte database snapshot, or protection against later privileged changes.
- Recorded non-database verification remains **525 unit passes, four historical skips** (529 tests across 54 named safe files), including 20 L2.1 fake-only cases; **41 earlier browser-preview passes**; TypeScript/build, lint and syntax checks passed. Lint has one existing unused-variable warning. Mock tests, browser previews, actual live inspection and actual guarded smoke are distinct evidence; no broader database acceptance is inferred.
- All 51 historical migrations, legal seed and source Supabase config remain baseline-identical. No `src/` changes exist. Windows six-account gates and owner/SYSTEM ACL logic are preserved in source; protected Windows accounts, partitions and backups were not accessed or revalidated.

Before full local acceptance, separately approved isolated Linux database/API/browser workflows still need to exercise authentication, matching, photos, chat, moderation, privacy, concurrency and failure/recovery behavior. The three grant assertions in this smoke do not cover those complete workflows. Production operations, backup/restore, deployment configuration, network exposure and activation remain outside this milestone. The production publication seal remains intact; there is no approval to initialize beta or enable publication.

## L1/L1.1 implementation history

L1 work remains present and uncommitted. All 51 migrations, the legal seed, original Supabase config, frontend/application authorization source, six-account Windows model and production SQL seal remain unchanged. L1.1 changed terminal tooling and tests only. During L1/L1.1 implementation, no Supabase/Docker resource mutation, database integration/acceptance test, account login, Windows partition/backup access, reset, migration application, deployment, commit or push was performed. Only the two known Linux system configuration files were read to record their current content hashes; no system settings were changed. No actual daemon preflight was run during L1/L1.1 implementation.

## L1.2A: diagnostic-only follow-up

L1.2A adds sanitized diagnostics to the existing fail-closed Linux preflight and launcher. The owner reports that the CLI and private policy are now installed/populated, but a preflight attempt failed. This follow-up does not enroll or change those identities, resolve Docker permissions, install a helper, or authorize startup. No live preflight, Docker/Supabase resource command or database operation was executed during L1.2A.

The complete L1.2A file inventory is:

| File | L1.2A change |
| --- | --- |
| `scripts/linux-fresh/diagnostics.mjs` | New fixed phase/stage catalog, check statuses and sanitized failure formatter. |
| `scripts/linux-fresh/startup.mjs` | Label existing gates, add a filesystem-only socket write-access check, and report failures through the formatter. Preserve repeated preflight, operation locks, receipts, command/environment pinning and startup uncertainty. |
| `tests/linux-startup.test.mjs` | Add ten fake-only tests for reporting, sanitization, early stopping, audit failures, startup revalidation and retained uncertainty records. Existing tests and security assertions remain. |
| `docs/beyuno-linux-portability.md` | Record diagnostic contract, verification, inventory and unresolved permission blockers. |

Failure output starts with one JSON record containing only `result`, `phase`, `stage`, `code` and `checks`. Each check is `passed`, `failed` or `not_reached`. A failure stops execution immediately; later checks are not marked failed or assumed passed. Statuses describe only the current phase/pass. Startup identifies its initial preflight and its locked revalidation separately (`startup_preflight` and `startup_revalidation`); the innermost failed gate is retained. Startup-control failures use phase `startup`.

For example, an abbreviated socket-denial record is:

```json
{"result":"no_go","phase":"preflight","stage":"docker_socket","code":"DOCKER_SOCKET_EACCES","checks":{"operation_state":"passed","docker_socket":"failed","docker_api":"not_reached","daemon_identity":"not_reached","storage_provenance":"not_reached","project_inventory":"not_reached","cli_validation":"not_reached"}}
```

The actual record includes the complete check catalog for that phase. Preflight stages, in execution order, are `invocation`, `environment`, `machine_policy`, `startup_inputs`, `operation_state`, `storage_paths`, `runtime_permissions`, `docker_context`, `runtime_inputs`, `docker_socket`, `system_inputs`, `service_metadata`, `port_availability`, `docker_api`, `daemon_identity`, `storage_provenance`, `daemon_version`, `project_inventory`, `cli_validation`, and `audit_write`. The daemon ID is also reasserted after platform inspection. The machine-policy gate includes the existing native/canonical checks protecting access to that file.

Codes use the fixed uppercase stage plus `_REJECTED`, or an allowlisted native error suffix: `_EACCES`, `_EPERM`, `_ENOENT`, `_ETIMEDOUT`. Thus `DOCKER_SOCKET_EACCES`, `DAEMON_IDENTITY_REJECTED`, `STORAGE_PROVENANCE_REJECTED`, `PROJECT_INVENTORY_REJECTED` and `CLI_VALIDATION_REJECTED` are distinct. Unknown/uninstrumented exceptions produce only `UNCLASSIFIED_FAILURE` at the command stage. Invalid command arguments produce `COMMAND_REJECTED` without echoing the arguments.

The socket check uses `accessSync('/run/docker.sock', W_OK)` after the existing native/canonical/root-owned socket checks. It neither opens the Docker API nor changes permissions. A successful filesystem access check is not daemon attestation and does not replace subsequent API, identity, provenance or resource checks. API failures after this point are reported at `docker_api`; Docker stderr is never parsed to infer EACCES.

Raw exception messages, stack traces, assertion actual/expected values, subprocess stdout/stderr, causes, paths, configuration contents and arbitrary error-code values are not serialized. Error getters and `toJSON` are not called. The existing fixed no-reset/no-automatic-retry reminder remains. Failure diagnostics add no evidence files or cleanup/retry behavior; the successful standalone preflight audit remains unchanged. A startup failure can leave an operation lock or `startup_unconfirmed` receipt exactly as before. Diagnostics never certify SQL rollback or release an interlock.

At the conclusion of L1.2A, permission blockers remained unresolved: the owner reported no socket access for UID 1000, and the preceding read-only review established that Docker's root-owned storage parent prevented volume-path traversal required by smoke/recovery. Group membership alone did not resolve that second restriction. L1.2A changed no system permissions, Docker/containerd configuration, machine-policy values, credential handling, SQL transport/fixtures or Windows workflows. The subsequent L1.2B status is below.

## L1.2B: native root-mount coverage

The owner reported `SYSTEM_INPUTS_REJECTED` after socket validation passed. A read-only reproduction used only `/proc/self/mountinfo` and the existing parser/validators. It did not traverse any Windows partition, protected volume or database directory, and did not contact Docker or Supabase.

The relevant native layout has one ext4 mount at `/` from `/dev/sda5`, a separate ext4 mount at `/home` from `/dev/sda6`, and tmpfs at `/run`. There is exactly one root mount and no duplicate-device/root alias for that root filesystem. The three mounts have ordinary `shared:*` propagation fields; these are not duplicate mountpoints or evidence of a bind. Mountpoint, filesystem-root and optional propagation fields are distinct in the [kernel mountinfo format](https://www.kernel.org/doc/html/v6.8/filesystems/proc.html#proc-pid-mountinfo-information-about-mounts).

The defect was in the shared containment predicate: `p.startsWith(base + '/')` becomes `p.startsWith('//')` for `base === '/'`. Normal absolute paths under `/etc` and `/usr` were therefore excluded from their only covering mount. The same `ambiguous_mount_identity` assertion handles both zero candidates and duplicate most-specific candidates; here it meant **zero**, not stacked or ambiguous mounts. `/run/docker.sock` passed because its non-root `/run` mount matched separately; `/home` paths matched their separate mount as well.

The sole production-code change special-cases root containment:

```js
const under=(p,base)=>p===base||p.startsWith(base==='/'?'/':base+'/')
```

Root now covers absolute descendants while non-root mountpoints retain slash-delimited component boundaries. The parser, longest-prefix selection, tie rejection, native-filesystem allowlist, bind/alias/submount rejection, canonical/symlink checks and complete policy identity comparison are unchanged. Root ancestors are now included in validation above `/run` and `/home`, so an unsafe root filesystem is rejected even when a deeper mount is native. No device whitelist, row-order preference, highest-mount-ID heuristic or automatic policy refresh was introduced.

Ordinary nested mounts at distinct mountpoints are distinguishable by the most-specific covering path. Actual same-target mount stacking can occur on Linux, but was not present in this failure and remains unsupported/fail-closed. Duplicate most-specific candidates and duplicate-device/root aliases are still rejected; this patch does not assume an alias or overmount is safe merely because its filesystem is native.

Targeted real mount-metadata evidence:

| Path | Before L1.2B | After L1.2B | Selected mount |
| --- | --- | --- | --- |
| `/run/docker.sock` | Passed | Passed | `/run`, tmpfs |
| `/etc/docker/daemon.json` | Zero candidates; rejected | Passed | `/`, ext4 |
| `/etc/containerd/config.toml` | Zero candidates; rejected | Passed | `/`, ext4 |
| `/usr/bin/docker` | Zero candidates; rejected | Passed | `/`, ext4 |
| `/usr/bin/systemctl` | Zero candidates; rejected | Passed | `/`, ext4 |
| Repository, Docker root, containerd root | Separate `/home` candidate | Passed | `/home`, ext4 |

These checks called `coveringMount()` and `validateMount()` against the observed covering record, including repository-submount rejection. They establish the corrected lookup and native-mount validation only: they do not attest enrolled policy values, system-file permissions, daemon identity, resource inventories, volume-directory access or complete startup readiness. The owner machine policy and every enrolled identity remain unchanged.

The complete L1.2B file inventory is three existing files: `scripts/linux-fresh/provenance.mjs` (one predicate correction plus explanatory comment), `tests/linux-startup.test.mjs` (seven fake-only regressions), and this document. Regressions cover the observed layout, input order, path component boundaries, absent coverage, competing root/home/run mounts, unsupported root filesystems, bind roots/flags/file mounts, duplicate aliases, every pinned mount field, nested storage mounts and symlink escapes. No existing assertion was removed or relaxed.

## L1.2C: prevent CLI version-check cache writes

Pinned CLI `2.121.0` installs an upgrade-notice post-success hook in [cli/main.ts](https://github.com/supabase/cli/blob/v2.121.0/apps/cli/src/cli/main.ts). [run.ts](https://github.com/supabase/cli/blob/v2.121.0/apps/cli/src/shared/cli/run.ts) invokes that hook for successful built-ins as well as commands. The [upgrade-notice implementation](https://github.com/supabase/cli/blob/v2.121.0/apps/cli/src/command-internal/upgrade-notice.ts) explains the observed sequence:

1. `--version` prints the running CLI version, then the success hook runs.
2. For this built-in, cache selection uses the process working directory, ignoring `--workdir` and the normal ancestor search. The wrapper's working directory is the stage, which contains a real `supabase/` directory.
3. When its cache is absent/stale, the notifier queries GitHub's latest release and creates `.temp/cli-latest`. The directory/file creation modes are `0755`/`0644`; the file contains a release tag, or an empty offline-backoff value if fetching fails. The cache TTL is ten hours.
4. The first preflight checked the inventory before running `--version`, so it could pass and leave a new disallowed file behind. The next preflight correctly rejected that file before any startup operation lock or receipt was created.

The cache records the latest-release tag, not an authenticated statement of the installed binary version. It is never used as version authority. `SUPABASE_NO_UPDATE_NOTIFIER=1` is a supported early return before notifier project/cache access or fetching. L1.2C adds that fixed value to `controlledEnvironment()` for both version probes and actual future startup. Ambient `SUPABASE_*` overrides remain forbidden: do not export this flag externally to bypass the wrapper. Binary SHA-256, ownership and exact `--version` validation remain required.

No input-allowlist exception was added. `project.mjs` is unchanged: pristine preflight rejects `.temp/` itself, and runtime verification permits only an empty `.temp/`. `cli-latest` is rejected in both modes regardless of matching contents; all other `.temp` entries, including service-version/migration overrides, remain rejected. This prevents future writes instead of admitting mutable generated metadata.

The complete L1.2C file inventory is four existing files:

| File | L1.2C change |
| --- | --- |
| `scripts/linux-fresh/policy.mjs` | Add the fixed notifier opt-out to the controlled child environment; no private machine-policy/schema/identity change. |
| `scripts/linux-fresh/startup.mjs` | Expose the existing fixed version probe through `readCliVersion()` with an injected executor for fake tests; production executable, arguments, working directory, bounds and output suppression are preserved. |
| `tests/linux-startup.test.mjs` | Six fake-only regressions for fixed opt-out, consecutive preflights, standalone plus double startup preflight, existing/mismatched cache rejection, other `.temp` inputs and mismatched CLI output. |
| `docs/beyuno-linux-portability.md` | Record pinned-source mechanism, unchanged allowlist, evidence, reuse decision, scope and results. |

Read-only existing-stage/state evidence collected during L1.2C:

- All 53 staged inputs (derived config, legal seed, 51 migrations) match their reviewed source bytes. The only additional entries are `supabase/.temp/` and `supabase/.temp/cli-latest`.
- The directory is UID 1000, mode `0755`; the file is a regular non-symlink single-link UID-1000 file, mode `0644`, exactly eight bytes containing `v2.121.0` without a newline.
- `startup.json`, `operation.lock`, `smoke.json` and `recovery.lock` are absent. Private HOME/Docker/tmp directories are empty and retain owner-only modes. The existing owner-only preflight audit matches the current project/version/policy digest; private audit contents were not printed.
- The owner reports no Docker containers. L1.2C did not independently query Docker containers, volumes or networks and does not infer complete resource emptiness from that report.

**Reuse decision:** the stage's reviewed inputs can be reused; no reconstruction or reset is indicated. It cannot pass the current pristine allowlist while the cache exists. Separate owner approval is needed before removing exactly `supabase/.temp/cli-latest` and then its directory only if empty. Recheck the expected type/owner/mode/content, absence of pending operation records and absence of additional entries immediately beforehand; stop on any discrepancy. No broad cleanup, receipt/lock editing, audit deletion or database cleanup is part of that procedure. Nothing in the existing stage/state was removed or edited during L1.2C. After approved cleanup, run a new complete preflight; actual Supabase startup remains a separate owner operation.

The safe real CLI experiment used the hash-verified installed binary with only `--version`, a disposable native temporary project and separate disposable HOME/config/cache/tmp/Docker-config paths. Three consecutive probes with the opt-out returned exactly `2.121.0` and left that temporary tree's file contents and permissions unchanged, without a notifier cache. Only experiment-created temporary files were cleaned up. The real stage/state were never used as the experiment's working or runtime directories. This is real version-probe evidence, not a real preflight/startup or database verification; automated regression tests remain fake-only.

## L2.1 implementation history: existing-instance smoke compatibility

This section records the implementation-time decision and prerequisites. The later owner-approved live outcome is in the accepted-evidence section above. Its historical NO-GO and not-installed statements are not current blockers.

The owner reports successful isolated startup, ten running project containers and healthy PostgreSQL. Smoke stopped before creating its operation lock/receipt or dispatching SQL. Read-only diagnosis identified two ordered blockers: Vector's Docker socket bind is outside the general stage/state bind roots; later canonical access to Docker volume directories is denied to UID 1000. Separate runtime-input verification passed. None of this establishes database cleanliness.

L2.1 adds an **inactive-by-default, root-owned capability approval** separate from the unchanged enrolled policy and started receipt. Retaining the exact existing Vector avoids reconciling containers or touching the database. Excluding Vector/Logflare would reduce daemon capability exposure but needs a different, owner-approved lifecycle plan. A read-only socket bind still exposes Docker API control; see [Docker daemon security](https://docs.docker.com/engine/security/#docker-daemon-attack-surface). Retaining it requires explicit owner acceptance; this validator does not harden Vector or make that API read-only.

The approval pins the existing daemon/policy digest, immutable Vector container/image IDs, current socket device/inode and installed native verifier SHA-256. Vector also requires the exact name/label/network, running state, observed reference `public.ecr.aws/supabase/vector:0.58.0-alpine`, restricted host configuration and exactly one `ro,rprivate` bind of root-owned `0660` `/run/docker.sock` to `/var/run/docker.sock`. `assertSafeBind()` and every other service's bind checks are unchanged. Missing/stale approval or another service attempting the socket exception fails closed. New identities require renewed review, not automatic enrollment.

The native verifier accepts no arguments/input and opens no application data files. It performs metadata-only, no-follow O_PATH walks of the two fixed fresh database/storage volume paths and their ancestors. It has no Docker/network/SQL/command operations and no filesystem listing/write/chmod operations. It checks ext-family filesystems, canonical descriptor paths, statx mount IDs, namespace consistency and two-pass inode/device/owner/mode identity. The client verifies the root-installed ELF/hash/parents, fixed response schema, same mount namespace, unchanged mount table, complete enrolled mount records and all accessible components. DAC-denied components are verified by the trusted helper rather than skipped. Docker's reported mountpoint strings do not replace canonical proof. The two exact local volumes, options, labels and locations remain checked.

No privileged mechanism is installed by repository scripts. [Installation and rollback](beyuno-linux-metadata-helper.md) specify an unprivileged build/private proposal review, an immutable root-owned native executable, a separate root-owned approval, and a no-argument/no-setenv sudoers rule. Root executes only the subsequently reviewed/root-owned installed binary, never repository JavaScript, a compiler or a user-writable build. Examples contain invalid placeholders. There is no automatic installation, cleanup, permission change or identity refresh.

**Receipt compatibility:** existing `started` status and daemon/policy digest remain mandatory; the new approval separately binds that same digest. No existing identity/receipt bytes need to change. The observed instance requires no reconciliation if the owner grants this approval and real metadata inspection succeeds. If checks fail, stop for a new owner plan; do not recreate containers or edit receipts to force success. Trusted root/Docker actors can still change resources after validation; the metadata proof is a snapshot.

The exact next non-database command, **after separate owner approval and installation**, is:

```sh
npm run linux:fresh:inspect
```

Run it in an existing Docker-enabled UID-1000 shell. It validates live platform/receipt/approval, Vector, privileged volume metadata, network, staged runtime hashes, migrations and local operation eligibility. It cannot call smoke/recovery/SQL builders or SQL transport and creates no lock, receipt or audit file. It reports `sql_dispatch: not_reached` and `database_cleanliness: not_verified`. The original fresh-start preflight/start commands intentionally reject this already-started instance and are not the next verification step. Do not use `sudo npm`.

Diagnostics add fixed `fresh_inspect`, `fresh_smoke` and `fresh_recovery` phases with passed/failed/not-reached statuses. Stages separate receipt/approval, project mounts, services, volume identity, helper identity, volume metadata, network, inputs, operation eligibility, lock/receipt persistence, SQL preparation/execution and proof/finalization. Example codes: `RUNTIME_APPROVAL_ENOENT`, `PROJECT_MOUNTS_REJECTED`, `METADATA_HELPER_ENOENT`, `VOLUME_METADATA_REJECTED`, `PROJECT_INPUTS_REJECTED`. Error messages, assertion payloads, subprocess streams, IDs, credentials and private evidence remain suppressed.

The launcher tracks client dispatch attempts. A pre-dispatch error reports SQL not reached **in this invocation**, while preserving any existing records. Once dispatch is attempted, failures conservatively report cleanup unconfirmed. Lock and pending receipt are still fsynced before SQL preparation/execution; exact rollback proof remains mandatory and the receipt remains after success. Recovery is separately invoked and retains its orphaned-lock/pending-status/identity checks. Diagnostics never clear records or launch recovery. Marker absence cannot exclude direct SQL, different state paths or concurrent/external operators; startup already executed its authorized initialization SQL.

L2.1 changes seven existing files and adds seven:

| File | Change |
| --- | --- |
| `package.json` | Add explicit read-only inspect command; dependencies/lock unchanged. |
| `scripts/matching-beta-checks.mjs` | Add one named fake-only test to the explicit unit inventory. |
| `scripts/linux-fresh.mjs` | Read-only inspect path, staged diagnostics and dispatch tracking. |
| `scripts/linux-fresh/startup.mjs` | Separate runtime approval, Vector validator and native metadata integration; initial-start gates unchanged. |
| `scripts/linux-fresh/diagnostics.mjs` | Fixed inspect/smoke/recovery phases/stages. |
| `scripts/linux-fresh/state.mjs` | Label existing operations/proofs; preserve persistent lock/receipt/recovery semantics. |
| `docs/beyuno-linux-portability.md` | Current contract, complete scope, evidence, limitations and recommendation. |
| `scripts/linux-fresh/runtime-compatibility.mjs` | New root-approval, Vector, trusted helper and metadata-protocol validation. |
| `scripts/linux-fresh/runtime-approval.example.json` | New deliberately incomplete, inactive approval template. |
| `scripts/linux-fresh/volume-metadata.c` | New fixed-purpose native verifier source, not installed/executed as root. |
| `scripts/linux-fresh/volume-metadata.sudoers.example` | New inactive exact-command/no-arguments/no-setenv privilege template. |
| `tests/linux-smoke-compatibility.test.mjs` | New 20 fake-only adversarial compatibility, diagnostic and interlock tests. |
| `tests/linux-volume-metadata-fake.c` | New fake syscall harness; refuses actual UID 0, never installed. |
| `docs/beyuno-linux-metadata-helper.md` | New reviewed build/proposal/install/verification/rollback instructions; privileged steps not executed. |

Remaining owner operations are source/capability review, unprivileged build/private proposal review, privileged installation of three new host files and real read-only inspection. **Current NO-GO** remains until those succeed. An inspect pass gives only conditional readiness for an eventually separately approved synthetic smoke run; zero Auth users, database cleanliness and SQL rollback remain guarded SQL preconditions when/if smoke is authorized. Original beta/publication/transaction protections are preserved.

## P1/P2 corrections

| Review finding | L1.1 correction |
| --- | --- |
| P1: startup bypassed target validation and inherited overrides | Dedicated `startup.mjs` gate precedes CLI execution, runs twice around an exclusive local operation lock, uses absolute executables, and validates the final command. It rejects ambient Docker/Supabase/containerd/backend/image/loader overrides. |
| P1: daemon and filesystem provenance were unproven | Explicit rootful native Engine policy, root-owned Unix socket, local root service processes, configuration hashes, Docker/containerd identities, canonical paths and complete backing-mount identities. Missing evidence stops the run. |
| P1: additional CLI-consumed files could execute before later checks | Entire staging tree allowlist before startup, baseline Git identities and SHA-256 hashes for config/seed/all migrations, isolated HOME/Docker configuration, and rejection of additional startup inputs. |
| P2: temporary credentials could enter a Git repository | Credential directory must be outside this repository and any worktree/bare Git repository. Ambient Git location/config overrides are excluded from that check. Defensive secret-name and generated-directory ignores were added. Original Linux modes and Windows ACL checks remain. |
| P2: a Docker client timeout did not prove rollback | Fsynced pending records are written before execution. Timeout, abort, failure, output overflow, interruption or missing postcondition retains an unconfirmed record and blocks more mutations. Separately approved read-only verification checks session termination and the complete zero-data baseline before releasing the local interlock. |

## Fixed identities and preserved Windows behavior

The committed source project is **`dating-app`**. Its exact config hash is pinned against the baseline commit. The only allowed fresh derivative is **`beyuno-linux-fresh`**; startup cannot select the original project. Config transformations are limited to that ID, ports 55320/21/22/23/24/27/29 → 56320/21/22/23/24/27/29, and Edge inspector 8083 → 8183. Historical migrations and seed are copied byte-for-byte.

| Item | Original Windows-compatible workflows | New machine-specific Linux workflow |
| --- | --- | --- |
| Project / database container and volume | `dating-app` / `supabase_db_dating-app` | `beyuno-linux-fresh` / `supabase_db_beyuno-linux-fresh` |
| Initial Auth users | Exactly six protected accounts | Exactly zero |
| Docker endpoint | Existing L1 local-socket / Windows engine-pipe validation | Exactly `unix:///run/docker.sock`, root-owned, native default context |
| Docker data / containerd roots | Existing Windows setup unchanged | `/home/docker-data` / `/home/containerd-data` |
| Repository | Existing checkout | Exactly `/home/developer/Projects/beyuno` |
| Backend / CLI | Existing Windows installation unchanged | Legacy Docker backend, exactly Supabase CLI `2.121.0` plus reviewed binary SHA-256 |
| Startup services | Existing behavior retained | Studio and Edge Runtime excluded to avoid unnecessary host inputs; Auth, Storage, Kong and database remain available |

The original six-account runners keep their existing exact counts, full preservation comparisons, fixture provenance and cleanup rules. The fresh runner cannot invoke them or retarget their transport. Original Windows pipe support and the SID/`icacls`/PowerShell owner-and-SYSTEM ACL verification remain. The new Linux launcher deliberately accepts only this machine's rootful native setup; it does not broaden the old Windows transport's acceptance rules.

## Startup safety preflight contract

`npm run linux:fresh:prepare` is a files-only operation. It exclusively creates the staged Supabase project and private runtime directories. It neither starts Docker/Supabase nor overwrites an existing stage/state directory. Preparation is intentionally non-idempotent; an existing stage requires review rather than an automatic cleanup/retry.

Before invoking even the pinned CLI's version command, preflight must verify:

1. Linux, exact repository working directory, original `dating-app` config identity, and the baseline Git commit plus SHA-256 of all 53 source inputs (51 migrations, config, seed). Both additional and missing migration files fail.
2. No ambient `DOCKER_*`, `SUPABASE_*`, `CONTAINERD_*`, `BUN_*`, `DENO_*`, Node loader or dynamic-loader overrides; no inherited OpenAI/S3 configuration. Values are never printed. Unexpected settings are rejected rather than silently trusted.
3. An owner-owned `0600` policy at `.local/linux-fresh-policy.json`, with exact schema and complete owner-reviewed values. `policy.example.json` is intentionally incomplete and cannot pass validation. There is no automatic enrollment from a freshly observed daemon ID or filesystem.
4. Native backing filesystem identities for repository, stage, private state/tooling, Docker root and containerd root. Mount identity includes ID, parent, device major/minor, filesystem root, mountpoint, type, source and options. Paths must be canonical with no symlink components. NTFS/NTFS3/FUSE/9p/network filesystems, bind roots/aliases, nested mounts under the repository/stage/state/tooling, changed devices and ambiguous covering mounts fail. Explicitly recorded Btrfs subvolumes are supported when mount metadata proves the subvolume. Metadata classification precedes filesystem access to the protected paths.
5. Root-owned, non-writable system files/tools; root-owned `/run/docker.sock`; running root `docker.service` and `containerd.service` process metadata with fixed executables and an argument allowlist. Alternative endpoints/config paths/roots fail. Both exact configuration-file hashes must match policy. The reviewed Docker config contains only `data-root = /home/docker-data`; containerd contains version 2 and root `/home/containerd-data`. Any setup change requires review rather than silent acceptance.
6. The daemon ID equals the independently reviewed policy ID; server OS is Linux and not Desktop/WSL/Windows; reported data root equals `/home/docker-data`; Engine/containerd components are present and Engine versions agree. Docker commands explicitly use the same socket and an empty private Docker config directory. The owner's actual `/home/developer/.docker/config.json` must select the native default context; its credentials are neither logged nor copied.
7. No running or stopped container, volume or network has a name/label belonging to either `dating-app` or `beyuno-linux-fresh`. Unverifiable inventories stop the run. Fresh TCP ports must be unused in kernel listener tables and unrelated container bindings. Resource inspection reads metadata only, never queries a database or traverses a protected volume.
8. No earlier startup attempt, smoke state or unconfirmed operation exists. A persistent startup receipt prevents treating this database as new on a later invocation, even when a prior CLI failed or its resources disappeared.
9. The CLI binary at `.local/linux-tooling/supabase-2.121.0` is owner-controlled, canonical, not group/world-writable, matches the reviewed release SHA-256, and reports exactly `2.121.0`. There is no PATH lookup, `npx` download or automatic installation.

After a successful standalone preflight, private `0600` `preflight-audit.json` records the checked mount/service identities and digests. Successful terminal output contains fixed project/version, the policy digest and audit-file location; failures use the L1.2A stage/code/status record above. Raw CLI output, credentials, config contents and private evidence are never forwarded to terminal logs. Actual startup repeats the entire gate under its operation lock and validates the final command before executing it.

The child environment is built from an allowlist: fixed `/usr/bin:/bin` PATH, a private HOME/XDG/cache/temp tree, fixed socket and private Docker config, explicit fresh project, `SUPABASE_EXPERIMENTAL_STACK=0`, disabled keyring access, `SUPABASE_NO_UPDATE_NOTIFIER=1` and telemetry opt-out. Ambient arbitrary variables, proxy settings, provider credentials, cloud tokens and user-profile credentials are not inherited. Source `.env` files in the repository are intentional frontend inputs and are not copied into staging or used as the CLI working directory.

## Complete startup input allowlist

Only these inputs may exist in a pristine stage:

- `supabase/config.toml`: the narrowly derived configuration from the exact committed source hash.
- `supabase/seed.sql`: exact committed development legal seed.
- `supabase/migrations/`: exactly the pinned 51 filenames and committed byte contents.

The stage root and the two required directories are also checked. Every other file/directory is rejected, including `roles.sql`, `config.json`, dotenv variants at either level, function directories/config, certificates/signing keys/templates, alternate seeds/schema inputs, service-version pins, `.temp`, branch overrides and arbitrary hidden files. Symlinks, hard-linked files, unexpected ownership and group/world write permissions fail. No repository tree is copied wholesale.

After successful startup, smoke verification additionally permits only the pinned CLI's `supabase/.branches/_current_branch` containing `main` and empty `.temp` directory. Unknown runtime outputs remain a blocker. Studio and Edge Runtime are excluded, so their function/snippet/host-secret directories are not admitted into this allowlist.

The pinned CLI automatically initializes service schemas, applies migrations and the legal seed, and can execute optional `roles.sql` or consume dotenv/backend/version inputs if present. Those inputs are rejected before it is invoked. It does not automatically execute this repository's historical Node tests or acceptance scripts. See [CLI 2.121.0 startup side effects](https://github.com/supabase/cli/blob/v2.121.0/apps/cli/src/commands/start/SIDE_EFFECTS.md). Docker's containerd store can reside separately from Docker's data directory, which is why both roots are verified: [Docker storage documentation](https://docs.docker.com/engine/storage/containerd/).

## Zero-account smoke and uncertain rollback

The existing fixed SQL smoke inventory remains: clean baseline, synthetic provisioning, authorization boundaries, sealed beta/publication. Before inserting one random SQL fixture it checks all ledger names/versions, zero Auth users/identities/sessions/refresh tokens/audit/MFA, zero Storage objects, the expected private bucket, zero application/fixture rows except the exact legal seed and four singleton configuration rows, beta uninitialized and publication disabled. It takes the lifecycle advisory lock and table locks; transactional guards deny beta/publication-boundary writes. It never calls `beta_initialize_clean()`, publishes matching, logs in protected accounts or runs historical acceptance.

A successful run requires explicit ROLLBACK plus the existing post-rollback read-only cleanliness check. Each run has an application name tied to its private operation record. The Linux transport requires the startup receipt, same policy/daemon/container identities, local volume provenance and safe project mounts; it never defaults to the original Windows project.

`smoke.json` is atomically updated and fsynced before SQL is sent. The operation lock also survives process death. A Docker client exit/kill is **not** evidence that its container-side psql session ended. Any missing success proof leaves `rollback_unconfirmed`, retains the lock and blocks additional mutations. No automatic retry, reset, SQL cancellation, volume removal or database deletion is implemented.

With separate owner approval, `linux:fresh:verify-clean` performs only a read-only database transaction. It verifies an orphaned host operation, the same daemon/container/policy, absence of the recorded fixture session and other postgres owner sessions, an available lifecycle advisory lock and the full clean baseline. Only the exact success sentinel updates the local record to `verified_clean` and releases the local interlock. Failure leaves the block in place. The command never terminates sessions or repairs data. Concurrent recovery is locally locked.

A live host process, PID reuse, changed policy/mount/daemon/container identity, nonempty data, surviving session, partial startup, or an orphaned recovery lock requires owner investigation. Never edit/delete markers to assert cleanup succeeded. A failed startup's `startup_unconfirmed` record has no automatic retry/recovery path. The pinned CLI itself may clean up newly created fresh resources on failed initialization; this is distinct from the smoke workflow and must be reviewed before approving startup. Neither path is allowed to reuse an existing protected project.

## Credentials, browser tooling and Node

Credential directories are rejected inside this checkout or any other Git worktree/bare repository before credentials are written. Linux retains UID-owned `0700` directories and exclusive verified `0600` regular files, with no links/overwrites. Windows retains the original owner/SYSTEM ACL verifier. Defensive ignores cover `dating-chat-*`, `credentials.txt`, `recovery.json`, private startup policy/state and local CLI artifacts.

Playwright/core remain pinned at `1.64.1`; Chromium/headless revision `1248` and FFmpeg `1013` remain the reviewed pair. Package imports replace Codex-private/Windows browser paths; `PLAYWRIGHT_BROWSERS_PATH` is supported. Arch uses Playwright's Ubuntu fallback and owner-supplied native libraries, so upstream support and Windows runtime verification remain limited. [Browser setup](https://playwright.dev/docs/browsers), [supported platforms](https://playwright.dev/docs/intro#system-requirements).

Node floor remains `22.12.0`; this work used Node `26.12.0` and npm `12.2.1`. Keep optional dependencies enabled (`npm ci --include=optional`). Supabase is not installed by the repository scripts: owner installation must use official `2.121.0` release artifacts and verify the matching published checksum. The private policy pins the actual installed executable's digest as well as its reported version. [Official CLI release](https://github.com/supabase/cli/releases/tag/v2.121.0).

L2.1's native-verifier build and Linux fake syscall test require `/usr/bin/cc` with current Linux headers; the runtime verifier requires kernel `statx` mount-ID support and the enrolled ext4 layout. Reviewed installation additionally requires the system `sudo`, `visudo` and `install` tools. These tools were already available for non-database verification; no package or privileged helper was installed. Unsupported platforms skip only the native fake harness, not the JavaScript security tests or production fail-closed checks.

## Verification results

L1 history: 462 unit passes, four existing skips; 41 browser preview passes; build/lint passed; all 51 migrations matched baseline. The following are retained L1.1 results; L1.2A results are recorded separately below.

- `npm run test:unit`: **482 passed, zero failed, four existing skips** (486 total; 53 explicit files). Retained run: 44.552 seconds.
- Focused startup/portability/credential verification after final hardening: **29 passed, zero failed/skipped**. The new startup file contains 20 focused cases.
- `PLAYWRIGHT_BROWSERS_PATH=/tmp/beyuno-playwright npm run test:browser`: **41 passed, zero failed/skipped**, across the six explicit preview files; zero Supabase requests (62.447 seconds).
- `npm run build`: TypeScript and Vite passed; final build completed in 1.58 seconds. Asset hashes match the L1 application build; no application source changed.
- `npm run lint`: zero errors; the sole warning is the pre-existing unused variable at `tests/rpc-security-test.mjs:43`. That historical test was never executed.
- `node --check`: all **48** changed/new JavaScript modules passed. `git diff --check` passed.
- Baseline byte comparison: **51/51 migrations, original config and legal seed unchanged**; no differences under `src/` or `supabase/`. Sorted migration-body SHA-256 remains `4944aaa4f3f646d6d5e7bcd9fddf020d67addc637e7e3d74a1b41c929715cb50`.
- `git check-ignore` confirmed private policy/state/tooling and generated credential/recovery names are excluded.
- A newly added listener test initially used an incorrect hexadecimal port fixture; the fixture was corrected to 56321. No security assertion was removed or weakened.

All startup/daemon/storage orchestration and rejection tests use fakes or temporary local files. No real Docker/Supabase startup or resource mutation, live daemon preflight, SQL smoke or read-only SQL recovery was executed. The only system-config evidence collected is that the two existing Linux config files specify the requested roots and their hashes were recorded in the policy example. That observation is not daemon/storage attestation.

L1.2A non-database verification:

- `npm run test:unit`: **492 passed, zero failed, four historical skips** (496 total; same 53-file explicit safe inventory; 40.000 seconds).
- `node --test tests/linux-startup.test.mjs`: **30 passed**, including ten new fake-only diagnostic cases; no failures or skips.
- `npm run build`: TypeScript and Vite passed; Vite completed in **782 ms**, with unchanged application asset hashes.
- `npm run lint`: zero errors; the same pre-existing `tests/rpc-security-test.mjs:43` unused-variable warning. That historical database test was not executed.
- `node --check` passed for all three changed/new JavaScript modules. Whitespace checks passed for tracked changes and all four L1.2A files.
- Byte comparison against baseline: **51/51 migrations, original config and legal seed unchanged**. A before/after content inventory confirmed every pre-existing repository file outside the four-file L1.2A scope, plus the enrolled private machine policy, remained unchanged.
- Browser previews were not rerun: no frontend or browser tooling changed. The prior 41 browser passes remain historical evidence, not a new L1.2A run.

L1.2A used no real preflight, privileged helper, Docker resource/API command, Supabase startup, database test or migration application. Its new startup, permission, transport and failure-output tests are mocked; they do not establish live machine readiness.

L1.2B non-database verification:

- `npm run test:unit`: **499 passed, zero failed, four historical skips** (503 total; unchanged 53-file explicit safe inventory; 37.855 seconds).
- `node --test tests/linux-startup.test.mjs`: **37 passed**, including seven new fake-only native-root/malicious-mount regressions; no failures or skips.
- `npm run build`: TypeScript and Vite passed; Vite completed in **585 ms**, with unchanged application asset hashes.
- `npm run lint`: zero errors; the same pre-existing unused-variable warning at `tests/rpc-security-test.mjs:43`. That historical database test was not executed.
- `node --check` passed for both changed JavaScript modules. Whitespace checks passed for tracked changes and all three L1.2B files.
- Real read-only mount-metadata reproduction: all eight targeted paths in the L1.2B evidence table passed. No full preflight or Docker API command was run; no system-file/database contents or protected directories were traversed for this reproduction.
- Baseline byte comparison: **51/51 migrations, original config and legal seed unchanged**. Before/after content comparison confirmed every pre-existing repository file outside the three-file L1.2B scope, plus the private enrolled machine policy, remained unchanged. SQL publication seal, Windows workflows, diagnostics and startup/rollback gates are preserved.
- Browser previews were not rerun because application/browser tooling did not change. No mounts, permissions, Docker/containerd configuration or policy values were changed; no Supabase startup, database test, migration application, commit, push or deployment occurred.

L1.2C non-database verification:

- `npm run test:unit`: **505 passed, zero failed, four historical skips** (509 total; same 53-file explicit safe inventory; 39.370 seconds).
- `node --test tests/linux-startup.test.mjs`: **43 passed**, including six new fake-only notifier/repeated-preflight cases; no failures or skips. Startup in these tests is a fake executor writing only disposable host test records, never a real Supabase process.
- Real, hash-verified CLI: three consecutive `--version` probes with notifier disabled in a disposable native project returned exactly `2.121.0` and preserved that tree's file contents and permissions. No real startup or Docker/database command was executed.
- `npm run build`: TypeScript and Vite passed; Vite completed in **551 ms**, with unchanged application asset hashes.
- `npm run lint`: zero errors; the same existing warning at `tests/rpc-security-test.mjs:43`. That historical database test was not executed.
- `node --check` passed for all three changed JavaScript modules. Whitespace checks passed for tracked changes and all four L1.2C files.
- Baseline comparison: **51/51 migrations, original config and legal seed unchanged**. Before/after content inventory confirmed every pre-existing repository file outside the four-file scope, the enrolled private policy, all existing staged files (including the cache) and existing runtime-state/audit files remained unchanged. No new startup/operation/smoke/recovery record was created in the real state directory.
- The read-only stage review separately verified all 53 staged startup inputs and the exact additional cache entries, with no cleanup. `project.mjs`, publication seal, SQL zero-account/rollback gates and Windows protection workflows are unchanged.
- Browser previews were not rerun because no application/browser tooling changed. No system permissions/configuration, owner policy identities, Docker resources, databases, commits, pushes or deployments were changed. Existing stage reuse requires the separate approval described in the L1.2C section.

## L2.1 recorded non-database verification

These are the retained implementation-run results. Subsequent installation, live inspection and completed smoke are recorded in the accepted-evidence section; this checkpoint does not rerun those tests or SQL.

- `npm run test:unit`: **525 passed, zero failed, four historical skips** (529 total; 54 explicitly named safe test files; 41.423 seconds).
- `node --test tests/linux-smoke-compatibility.test.mjs`: **20 passed**, zero failures/skips. These use fake Docker/platform/metadata executors and disposable test records. The native harness runs as UID 1000 with fake filesystem syscalls and refuses actual UID 0; it never opens real privileged volume directories.
- `npm run build`: TypeScript and Vite passed; Vite completed in **853 ms**, with unchanged application asset hashes.
- `npm run lint`: zero errors; the same existing unused-variable warning at `tests/rpc-security-test.mjs:43`. That historical database test was not executed.
- JavaScript syntax checks, strict production-C syntax and hardened ELF compilation, inactive sudoers syntax and whitespace checks passed. The production helper was compiled unprivileged and **never executed or installed**; only the fake harness was executed.
- All **51/51 migrations, original config and legal seed** match the approved baseline bytes, preserving the production publication seal. The before/after inventory also verifies every pre-existing file outside the seven-file L2.1 edit scope, the private machine policy, staged files and real runtime-state files remain unchanged. No real operation/smoke/recovery record was created.
- Existing-instance read-only Docker inspection confirmed Vector's pinned image reference, default user, restricted host configuration and sole `ro,rprivate` socket bind. This was unprivileged metadata inspection, not SQL or resource modification. Live helper/approval validation has **not** occurred; fake tests and successful compilation do not establish real runtime readiness.
- Browser previews were not rerun because no frontend/browser implementation changed. Windows six-account/credential/ACL tooling, SQL fixtures/zero-account gates/rollback checks and `assertSafeBind()` remain unchanged. No system configuration, private policy/receipt, Docker resource, database, commit, push or deployment was changed.

## Historical owner procedure: first clean startup only

**The current instance is already started. Do not execute steps 1–4 against it.** Its next read-only step is the L2.1 `linux:fresh:inspect` command after the separately approved helper/approval installation described above. The following original first-start procedure is retained for historical context and a genuinely new, separately reviewed environment; no stage, policy or receipt should be recreated to satisfy it. None of these commands was executed during L2.1.

1. Review source and this contract. Independently establish the native daemon ID, mount identities and storage/service metadata using owner-authorized read-only inspection. Do not access Windows mounts or protected volumes to obtain them. Install the official checksum-verified CLI `2.121.0` at the fixed private tooling path, with owner execute permission. Do not change Docker/containerd configuration or reuse any project resources.
2. Prepare verified files and empty private runtime directories, then create a private incomplete policy copy for owner review:

```sh
cd /home/developer/Projects/beyuno
npm run linux:fresh:prepare
umask 077
cp --no-clobber scripts/linux-fresh/policy.example.json .local/linux-fresh-policy.json
```

Fill the policy's daemon ID, installed CLI SHA-256 and three complete mount identities from independently reviewed evidence; confirm the two configuration hashes still match the owner's setup. Do not paste credentials or tokens into the policy. The example's placeholders deliberately prevent startup. No tool automatically trusts or records a new machine identity.

3. With read-only daemon inspection authorized, run:

```sh
npm run linux:fresh:preflight
```

A passing preflight reports a policy digest and private audit location. A missing policy/binary, unreadable metadata, wrong context, changed mount/config/service, occupied port or existing resource yields NO-GO with the sanitized L1.2A stage/code/status record. No automatic permission escalation, setting changes or cleanup occurs. Required socket and metadata permissions must be resolved by the owner without weakening checks.

4. Only after reviewing that result and granting separate explicit startup/migration approval, use the dedicated launcher:

```sh
npm run linux:fresh:start
```

This invokes the fixed CLI with `--workdir /home/developer/Projects/beyuno/.local/linux-fresh start --exclude studio,edge-runtime`, using the controlled environment and repeated preflight. Never replace it with an unwrapped `supabase start`, use `db reset`, enable beta/publication, or run the original six-account workflows against this database. A previous attempt, even an unsuccessful one, is not treated as fresh.

5. Before any future smoke, complete the separate L2.1 capability/helper review and installation and obtain a passing `npm run linux:fresh:inspect`. Only after reviewing that result and granting separate approval for the fixed database-writing smoke, run:

```sh
npm run linux:fresh:check
```

6. On any failure, preserve records. A pre-dispatch diagnostic establishes only that this invocation did not dispatch SQL; it does not erase earlier uncertainty. An attempted dispatch followed by timeout/interruption/failure or missing proof leaves rollback/cleanup unconfirmed and blocks further mutations. Only after separate approval for SQL read-only verification/recovery:

```sh
npm run linux:fresh:verify-clean
```

If read-only verification cannot prove cleanliness, keep NO-GO and investigate the exact recorded operation. Do not reset/delete the database or bypass the state interlock.

## Residual risks and recommendation

- **GO for the isolated Linux portability/smoke milestone:** installation and inspection blockers were resolved through owner-authorized operations, the guarded smoke completed, and final read-only receipt/identity/lock review passed. Do not repeat startup, clear state or rerun smoke as checkpoint preparation. Earlier NO-GO statements are historical.
- **NO-GO for production beta activation; broader Linux acceptance is pending.** The smoke's modeled clean baseline and seal checks passed at completion. Current read-only inspection does not requery SQL state, and the receipt is not an independently replayable SQL transcript. Unexpected runtime differences must still fail closed and be reviewed.
- The owner/root, pinned tools and native OS are trusted. Local locks coordinate these launchers, not an arbitrary privileged external actor; a privileged operator can change resources after inspection. The private policy records mount IDs, so reboot/remount/config/daemon changes require renewed review; no automatic policy refresh occurs.
- The launcher accepts only this machine's simple reviewed rootful configuration. Unsupported rootless/Desktop/WSL, custom daemon flags/config, missing proc/systemd metadata or metadata permission failures yield NO-GO. Existing Windows workflows remain separate and were not run here.
- CLI bindings may still be wildcard bindings as in L1. A local Docker socket proves target locality, not network isolation of every service; the owner must review host access controls before approving startup. No Docker/network system configuration was changed.
- Current-state emptiness and ledger names are not proof of never-used storage. The pre-start non-reuse gate, persistent receipts, committed input hashes and trusted native storage policy provide the additional boundary. The production `CHECK (NOT production_enabled)` seal remains unchanged.
- The historical unsafe tests remain excluded from named safe inventories. Never discover database tests with wildcards or execute the legacy developer-account scripts (`rls-test`, `rpc-security-test`, `onboarding-test`, `age-test`, `protected-fields-test`, `preferences-db`, `matching-snapshots-db`) as portability verification.

## Full change inventory

63 files differ from the approved Git baseline (39 modified, 24 new); no files are deleted. L1.1 updated eight existing L1 files and added eight files. L1.2A updated three of those files and added the diagnostics module. L1.2B updated three existing files; L1.2C updated four existing files and added none. L2.1 updates seven existing files and adds seven. Each follow-up's complete inventory is above; other pre-existing file contents are preserved.

| File | Against baseline | L1.1 | Change |
| --- | --- | --- | --- |
| [`.gitignore`](../.gitignore) | Modified | Updated | Ignore private policy/state/tooling, copied receipt/approval/lock/credential names and known compiled helper artifacts. |
| [`docs/beyuno-linux-portability.md`](beyuno-linux-portability.md) | New | Updated | Combined L1–L2.1 contract/history, accepted Arch evidence and limits, complete inventory, checkpoint review/staging plan and production NO-GO. |
| [`docs/beyuno-linux-metadata-helper.md`](beyuno-linux-metadata-helper.md) | New | L2.1 addition | Runtime capability decision and separately approved helper build/install/identity verification/rollback instructions. |
| [`package-lock.json`](../package-lock.json) | Modified | L1 preserved | Lock Playwright/core and Node engine metadata; preserve existing dependency versions. |
| [`package.json`](../package.json) | Modified | Updated | Preserve L1 scripts/dependencies; add explicit preflight, guarded startup, read-only inspect and recovery commands. |
| [`scripts/chat-local-acceptance.mjs`](../scripts/chat-local-acceptance.mjs) | Modified | L1 preserved | Use restricted credential/recovery writer and platform-neutral editor guidance. |
| [`scripts/chat-local-fixture.mjs`](../scripts/chat-local-fixture.mjs) | Modified | L1 preserved | Validate gateway through the socket-pinned shared transport; retain six-account checks. |
| [`scripts/informed-disclosure-migration.mjs`](../scripts/informed-disclosure-migration.mjs) | Modified | L1 preserved | Replace context-name/unpinned inspection with validated database resource inspection. |
| [`scripts/linux-fresh.mjs`](../scripts/linux-fresh.mjs) | New | Updated | Native provenance/interlocks/bounded children; L2.1 adds read-only inspect, staged diagnostics and conservative SQL-dispatch tracking. |
| [`scripts/linux-fresh/checks.mjs`](../scripts/linux-fresh/checks.mjs) | New | Updated | Preserve zero-account SQL/activation guards/rollback; add read-only exact-session and clean-baseline verification. |
| [`scripts/linux-fresh/diagnostics.mjs`](../scripts/linux-fresh/diagnostics.mjs) | New | L1.2A addition | Fixed phase/stage identifiers, statuses and sanitization; L2.1 adds inspect/smoke/recovery stages. |
| [`scripts/linux-fresh/inputs.json`](../scripts/linux-fresh/inputs.json) | New | New | Baseline Git identity and SHA-256 pins for unchanged source config and legal seed. |
| [`scripts/linux-fresh/migrations.json`](../scripts/linux-fresh/migrations.json) | New | L1 preserved | Pinned filenames and SHA-256 hashes for all 51 baseline migrations. |
| [`scripts/linux-fresh/policy.example.json`](../scripts/linux-fresh/policy.example.json) | New | New | Intentionally incomplete owner policy; current config hashes and required daemon/binary/mount attestation fields. |
| [`scripts/linux-fresh/policy.mjs`](../scripts/linux-fresh/policy.mjs) | New | New | Fixed machine/project/socket/CLI identities, override rejection and exact controlled command/environment; L1.2C disables the upgrade notifier. |
| [`scripts/linux-fresh/process.mjs`](../scripts/linux-fresh/process.mjs) | New | New | Bounded child runner with sanitized output and explicit uncertainty on timeout/interruption/failure. |
| [`scripts/linux-fresh/project.mjs`](../scripts/linux-fresh/project.mjs) | New | Updated | Pin source config/seed/migrations against baseline Git; whitelist the whole stage; prepare only explicit inputs and private runtime directories. |
| [`scripts/linux-fresh/provenance.mjs`](../scripts/linux-fresh/provenance.mjs) | New | New | Canonical native filesystem/mount checks, root service argument checks and Docker/containerd configuration/identity validation; L1.2B corrects root containment without relaxing rejection rules. |
| [`scripts/linux-fresh/startup.mjs`](../scripts/linux-fresh/startup.mjs) | New | New | Pre-start gates/non-reuse/pins/guarded start/audit; L1.2A diagnostics, L1.2C fixed version probe; L2.1 integrates separate running-instance capability and volume verification. |
| [`scripts/linux-fresh/state.mjs`](../scripts/linux-fresh/state.mjs) | New | New | Fsynced exclusive records, mutation blocking and separately verified read-only recovery; L2.1 labels existing operations without changing interlocks. |
| [`scripts/linux-fresh/runtime-compatibility.mjs`](../scripts/linux-fresh/runtime-compatibility.mjs) | New | L2.1 addition | Root approval, pinned Vector exception, trusted helper identity and strict fixed metadata protocol. |
| [`scripts/linux-fresh/runtime-approval.example.json`](../scripts/linux-fresh/runtime-approval.example.json) | New | L2.1 addition | Inactive, intentionally incomplete separate capability approval. |
| [`scripts/linux-fresh/volume-metadata.c`](../scripts/linux-fresh/volume-metadata.c) | New | L2.1 addition | No-argument native metadata verifier; no data-file reads, commands, API access or SQL. |
| [`scripts/linux-fresh/volume-metadata.sudoers.example`](../scripts/linux-fresh/volume-metadata.sudoers.example) | New | L2.1 addition | Inactive fixed native-command/no-argument/no-setenv privilege rule. |
| [`scripts/local-credentials.mjs`](../scripts/local-credentials.mjs) | New | Updated | Preserve Linux modes and Windows ACL checks; reject repository/Git-contained locations using controlled Git environment. |
| [`scripts/local-docker.mjs`](../scripts/local-docker.mjs) | New | L1 preserved | Shared fail-closed local socket/daemon/container/resource validation. |
| [`scripts/matching-beta-checks.mjs`](../scripts/matching-beta-checks.mjs) | Modified | Updated | Preserve explicit safe groups; add mocked startup and L2.1 smoke compatibility security tests to the unit inventory. |
| [`scripts/matching-beta-migrate.mjs`](../scripts/matching-beta-migrate.mjs) | Modified | L1 preserved | Replace context-name/unpinned inspection with validated database resource inspection. |
| [`scripts/matching-operational-acceptance.mjs`](../scripts/matching-operational-acceptance.mjs) | Modified | L1 preserved | Require six protected accounts and disabled publication before child tests. |
| [`scripts/matching-operational-migrate.mjs`](../scripts/matching-operational-migrate.mjs) | Modified | L1 preserved | Replace context-name/unpinned inspection with validated database resource inspection. |
| [`scripts/matching-worker-local-db.mjs`](../scripts/matching-worker-local-db.mjs) | Modified | L1 preserved | Validated SQL transport, immutable container IDs and six-account/seal launcher precondition. |
| [`scripts/private-photo/acceptance.mjs`](../scripts/private-photo/acceptance.mjs) | Modified | L1 preserved | Keep platform browser cache; add six-account/seal preflight before child tests. |
| [`scripts/private-photo/connections-acceptance.mjs`](../scripts/private-photo/connections-acceptance.mjs) | Modified | L1 preserved | Keep platform browser cache; add six-account/seal preflight before child tests. |
| [`scripts/private-photo/connections-browser.mjs`](../scripts/private-photo/connections-browser.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`scripts/private-photo/database.mjs`](../scripts/private-photo/database.mjs) | Modified | L1 preserved | Read local Storage material only from a verified container on the validated socket. |
| [`scripts/private-photo/gallery-acceptance.mjs`](../scripts/private-photo/gallery-acceptance.mjs) | Modified | L1 preserved | Keep platform browser cache; add six-account/seal preflight before child tests. |
| [`scripts/private-photo/gallery-migrate.mjs`](../scripts/private-photo/gallery-migrate.mjs) | Modified | L1 preserved | Replace context-name/unpinned inspection with validated database resource inspection. |
| [`scripts/private-photo/migrate.mjs`](../scripts/private-photo/migrate.mjs) | Modified | L1 preserved | Replace context-name/unpinned inspection with validated database resource inspection. |
| [`scripts/private-photo/reveal-browser.mjs`](../scripts/private-photo/reveal-browser.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`scripts/private-photo/reveal-migrate.mjs`](../scripts/private-photo/reveal-migrate.mjs) | Modified | L1 preserved | Replace context-name/unpinned inspection with validated database resource inspection. |
| [`scripts/profile-discovery-acceptance.mjs`](../scripts/profile-discovery-acceptance.mjs) | Modified | L1 preserved | Resolve repository Playwright; remove private runtime path. |
| [`scripts/profile-discovery-conflict-migration.mjs`](../scripts/profile-discovery-conflict-migration.mjs) | Modified | L1 preserved | Replace context-name/unpinned inspection with validated database resource inspection. |
| [`scripts/profile-interests-migration.mjs`](../scripts/profile-interests-migration.mjs) | Modified | L1 preserved | Replace context-name/unpinned inspection with validated database resource inspection. |
| [`scripts/safety-migrate.mjs`](../scripts/safety-migrate.mjs) | Modified | L1 preserved | Replace context-name/unpinned inspection with validated database resource inspection. |
| [`tests/chat-disclosure-browser.test.mjs`](../tests/chat-disclosure-browser.test.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`tests/chat-e2e.test.mjs`](../tests/chat-e2e.test.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`tests/chat-local.test.mjs`](../tests/chat-local.test.mjs) | Modified | L1 preserved | Exercise the portable restricted credential writer. |
| [`tests/chat-progress-browser.test.mjs`](../tests/chat-progress-browser.test.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`tests/daily-browser.test.mjs`](../tests/daily-browser.test.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`tests/disclosure-enrollment-browser.test.mjs`](../tests/disclosure-enrollment-browser.test.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`tests/interests-browser.test.mjs`](../tests/interests-browser.test.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`tests/linux-portability.test.mjs`](../tests/linux-portability.test.mjs) | New | L1 preserved | Non-database socket/resource/remote-rejection, migration, command and Linux permissions checks. |
| [`tests/linux-startup.test.mjs`](../tests/linux-startup.test.mjs) | New | New | 20 original startup security tests, ten L1.2A diagnostic cases, seven L1.2B mount cases and six L1.2C fake-only notifier/repeated-preflight regressions. |
| [`tests/linux-smoke-compatibility.test.mjs`](../tests/linux-smoke-compatibility.test.mjs) | New | L2.1 addition | Twenty fake-only Vector/metadata/diagnostic/interlock/native-harness regressions. |
| [`tests/linux-volume-metadata-fake.c`](../tests/linux-volume-metadata-fake.c) | New | L2.1 addition | Unprivileged native harness faking all filesystem syscalls; refuses actual UID 0. |
| [`tests/matching-admission-races.test.mjs`](../tests/matching-admission-races.test.mjs) | Modified | L1 preserved | Route explicit SQL/race sessions through verified local socket and container ID; not executed in L1. |
| [`tests/matching-foundations-db.test.mjs`](../tests/matching-foundations-db.test.mjs) | Modified | L1 preserved | Route explicit SQL/race sessions through verified local socket and container ID; not executed in L1. |
| [`tests/matching-lifecycle-db.test.mjs`](../tests/matching-lifecycle-db.test.mjs) | Modified | L1 preserved | Route explicit SQL/race sessions through verified local socket and container ID; not executed in L1. |
| [`tests/matching-lifecycle-races.test.mjs`](../tests/matching-lifecycle-races.test.mjs) | Modified | L1 preserved | Route explicit SQL/race sessions through verified local socket and container ID; not executed in L1. |
| [`tests/matching-safety-db.test.mjs`](../tests/matching-safety-db.test.mjs) | Modified | L1 preserved | Route explicit SQL/race sessions through verified local socket and container ID; not executed in L1. |
| [`tests/private-photo-gallery.test.mjs`](../tests/private-photo-gallery.test.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`tests/private-photo-storage.test.mjs`](../tests/private-photo-storage.test.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |
| [`tests/safety-browser.test.mjs`](../tests/safety-browser.test.mjs) | Modified | L1 preserved | Resolve repository Playwright and remove private runtime/browser-path imports; retain existing assertions. |

## Git checkpoint preparation (2026-10-20)

The complete inventory above remains **39 modified and 24 new files**. Checkpoint preparation changes only `.gitignore` and these two portability documents; implementation, tests, SQL, enrolled policy, installed host files and runtime records remain unchanged. No new acceptance run, package installation, browser launch, Docker resource operation, SQL, recovery, staging or commit is part of this preparation.

Review found no application/source-SQL changes or removed test assertions. Legacy migration/test transport changes replace context-name assumptions with validated local project resources and immutable container IDs. Windows pipe support, protected-account preservation and owner/SYSTEM ACL verification remain in source; this is source review, not a new Windows runtime test. The Linux zero-account SQL model, pending-operation interlocks, transactional activation guards and sealed production boundary remain intact. The separate owner-approved Vector capability exception and fixed metadata-only native verifier remain explicit trust boundaries.

The 63 candidates are regular text files. High-confidence private-key/token/JWT/password-URL scans and comparisons with locally enrolled daemon/container/policy/operation/helper identifiers found no matches. No actual runtime policy, approval, receipt, credentials, compiled binary or local state is tracked or included. Committed policy/approval files are deliberately incomplete examples; C and sudoers files are reviewed source/templates, not an installation. Configuration-root hashes in the policy example describe the reviewed fixed configuration, not private enrolled daemon/mount identities or credentials.

Private directories remain ignored; defensive exclusions now also cover copied Linux policy/approval/receipt/lock filenames and the known compiled helper/harness names. Actual/probe path checks cover 26 ignored paths without creating them and confirm source/templates remain eligible. Ignore rules and this reviewed manifest protect ordinary staging; forced additions, renamed secrets or later edits require renewed review. Raw local evidence is deliberately not committed.

Non-mutating checkpoint checks passed: syntax for **51 JavaScript modules**, changed JSON parsing, both C sources with strict syntax-only compiler flags, inactive sudoers parsing, and TypeScript for both app/Node projects with `--noEmit --incremental false`. Lint has zero errors and the same historical `privateClient` warning. Tracked/new-file whitespace checks, baseline migration/config/seed comparisons and exact inventory checks pass. These are new source checks; **525 recorded unit passes and four historical skips** and the earlier 41 preview passes remain prior execution evidence. Unit/browser/build/smoke/recovery runs were not repeated.

Proposed commit message:

```text
Make local tooling portable on Linux with isolated smoke safety gates

Preserve Windows six-account and ACL checks and all 51 migrations.
Pin repository Playwright and validate local Docker project identities.
Add controlled Linux startup, metadata verification and rollback interlocks.
Record accepted Arch smoke evidence and pending broader acceptance.
Keep production beta activation sealed and unapproved.
```

Exact staging plan, **for owner approval only; not executed**: reconfirm the working-tree inventory and empty index, then stage only the following 63 paths. If any path/content differs, stop and review again. Do not use `git add .`, `git add -A`, directory globs or `-f`. Private `.local/` state and installed `/etc`/`/usr/local` files are not inputs.

```sh
git add -- \
  .gitignore \
  docs/beyuno-linux-metadata-helper.md \
  docs/beyuno-linux-portability.md \
  package-lock.json \
  package.json \
  scripts/chat-local-acceptance.mjs \
  scripts/chat-local-fixture.mjs \
  scripts/informed-disclosure-migration.mjs \
  scripts/linux-fresh.mjs \
  scripts/linux-fresh/checks.mjs \
  scripts/linux-fresh/diagnostics.mjs \
  scripts/linux-fresh/inputs.json \
  scripts/linux-fresh/migrations.json \
  scripts/linux-fresh/policy.example.json \
  scripts/linux-fresh/policy.mjs \
  scripts/linux-fresh/process.mjs \
  scripts/linux-fresh/project.mjs \
  scripts/linux-fresh/provenance.mjs \
  scripts/linux-fresh/runtime-approval.example.json \
  scripts/linux-fresh/runtime-compatibility.mjs \
  scripts/linux-fresh/startup.mjs \
  scripts/linux-fresh/state.mjs \
  scripts/linux-fresh/volume-metadata.c \
  scripts/linux-fresh/volume-metadata.sudoers.example \
  scripts/local-credentials.mjs \
  scripts/local-docker.mjs \
  scripts/matching-beta-checks.mjs \
  scripts/matching-beta-migrate.mjs \
  scripts/matching-operational-acceptance.mjs \
  scripts/matching-operational-migrate.mjs \
  scripts/matching-worker-local-db.mjs \
  scripts/private-photo/acceptance.mjs \
  scripts/private-photo/connections-acceptance.mjs \
  scripts/private-photo/connections-browser.mjs \
  scripts/private-photo/database.mjs \
  scripts/private-photo/gallery-acceptance.mjs \
  scripts/private-photo/gallery-migrate.mjs \
  scripts/private-photo/migrate.mjs \
  scripts/private-photo/reveal-browser.mjs \
  scripts/private-photo/reveal-migrate.mjs \
  scripts/profile-discovery-acceptance.mjs \
  scripts/profile-discovery-conflict-migration.mjs \
  scripts/profile-interests-migration.mjs \
  scripts/safety-migrate.mjs \
  tests/chat-disclosure-browser.test.mjs \
  tests/chat-e2e.test.mjs \
  tests/chat-local.test.mjs \
  tests/chat-progress-browser.test.mjs \
  tests/daily-browser.test.mjs \
  tests/disclosure-enrollment-browser.test.mjs \
  tests/interests-browser.test.mjs \
  tests/linux-portability.test.mjs \
  tests/linux-smoke-compatibility.test.mjs \
  tests/linux-startup.test.mjs \
  tests/linux-volume-metadata-fake.c \
  tests/matching-admission-races.test.mjs \
  tests/matching-foundations-db.test.mjs \
  tests/matching-lifecycle-db.test.mjs \
  tests/matching-lifecycle-races.test.mjs \
  tests/matching-safety-db.test.mjs \
  tests/private-photo-gallery.test.mjs \
  tests/private-photo-storage.test.mjs \
  tests/safety-browser.test.mjs
git diff --cached --check
git diff --cached --stat
git diff --cached --name-only
```

Review the staged diff and verify it still contains exactly this manifest and no private artifacts before any separately authorized commit. The source checkpoint is ready for owner review; production beta activation remains NO-GO. No implementation blocker was found within the accepted portability scope; broader Linux acceptance, Windows runtime verification and production readiness remain outside this checkpoint.

Stop for owner review. No new startup, SQL, smoke, recovery or commit is authorized by this checkpoint preparation.

## Local developer matching scenario (implementation only)

The compact `npm run linux:dev -- <command>` workflow is documented in
[beyuno-linux-developer-scenario.md](beyuno-linux-developer-scenario.md). It reuses
the existing runtime inspection, fresh worker-fixture provenance, operational
contract-test solver/publication and cohort clock. Four new fictional identities
are distinct from the two manually registered Linux users. No new migration,
beta initialization, production publication control or developer HTTP API is added.
Fixture creation, rounds and cleanup have **not** been executed. Photo artifacts,
moderation evidence and unresolved SQL dispatch block cleanup; second-chance
rematching and exact cutoff races remain follow-up work. The historical Linux
smoke evidence does not establish that this new workflow passes live acceptance.

### Web Push / PWA foundation (pending migration 55, offline only)

The optional notification/PWA implementation and exact file inventory are documented in
[Web Push and PWA foundations](beyuno-web-push-pwa.md). Migration 55 remains unapplied;
configuration defaults disabled. The existing 51–54 source pins, local scenario,
private receipts and production publication protections are preserved. Dev Mode adds
only an explicit exact-hash 55 ledger state. No live service validation or push delivery
was performed; disposable SQL and separate owner installation approval remain gates.
