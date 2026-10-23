# Phase 6 — privacy and account deletion

Status: implemented for offline review; **NO-GO for public Beta or live deletion**. No live SQL, Auth request, Storage deletion, Docker lifecycle action, migration application or account creation was performed. Existing Linux accounts, scenario, photographs, conversations and private records were not used as test fixtures.

The subsequent [migration installation review](beyuno-privacy-migration-review.md) supersedes the original candidate review: it records the corrected candidate hash, additional session/cleanup/time-limit/cache checks, installation NO-GO, exact future owner commands and the 52-entry ledger impact on Dev Mode. Nothing has been applied.

## Existing functionality audited

| Existing behavior | Source / boundary |
| --- | --- |
| Signup, confirmation, password login/recovery, central session state and logout | `src/auth/`, `src/lib/signup.ts`; public frontend key only |
| Own profile, interests and dating-preference editing | `src/profile/`, `src/preferences/`, onboarding RPCs and owner RLS |
| Informed automatic-disclosure enrollment and withdrawal | `src/disclosure/`, migrations `20261015040000_*` and `20261015041000_*` |
| Bilateral photo approval, version fencing and revocation | Chat/photo services and migrations `20261015070000_*`, `20261015090000_*` |
| Private gallery with exact-key Storage cleanup and durable photo operations | `scripts/private-photo/`; private bucket, normalization, authorization and cleanup debt |
| Reports, blocks, sanctions, appeals and immutable moderator evidence | `src/safety/`, final four historical migrations |
| Lifecycle safety closure | `private.lifecycle_revoke()` already closes matches, conversations and Connections when `deleting_at` becomes non-null |
| Matching and moderation history | Immutable snapshots/messages/evidence and restrictive foreign keys; no approved personal-data retention/erasure policy |
| Legal notices | Development placeholders and `dev-0.1` legal seed; not approved public notices |

Previously missing: Settings export/deletion, reauthentication for deletion, durable account-erasure state, coordinated Auth/photo/profile erasure and a truthful post-logout status page. No public-ready controller/contact, retention policy, rights handling or deletion operations were found.

## Changes in this phase (exact inventory)

Added:

- `src/privacy/privacy-service.ts` — own-data export validation, fixed-bearer account binding, reauthentication and deletion/status RPC client.
- `src/privacy/privacy-receipt.ts` — 256-bit status receipt persisted before dispatch; identity-bound, tab-local, never placed in URLs or logs.
- `src/privacy/PrivacyControls.tsx` — Settings controls with password, exact `DELETE` text, separate acknowledgement, export and honest pending/error states.
- `src/pages/AccountPrivacyPage.tsx` — authenticated privacy access independent of onboarding completion; recovery routing remains intact.
- `src/pages/AccountDeletionPage.tsx` — explicit receipt-status checks after logout; no automatic cleanup/recovery.
- `supabase/pending-migrations/20261022010000_account_privacy.sql` — reviewed additive migration candidate; NOT installed or automatically consumed.
- `scripts/account-privacy/database.mjs` — three fixed, backend-only SQL operations; no arbitrary SQL/account-delete interface.
- `scripts/account-privacy/worker.mjs` — idempotent exact-request Auth/Storage erasure coordinator.
- `scripts/account-privacy/physical.mjs` — exact owned-object file metadata verification in the already verified Storage container, unprivileged UID/GID 65534; no file-body reads or host helper.
- `scripts/account-privacy.mjs` — explicitly invoked, owner-terminal, Linux-only worker. Never started by the frontend or photo service.
- `tests/account-privacy.test.mjs` — fake-only services, component interactions, worker failures, object provenance and physical-orphan checks.
- `docs/beyuno-privacy-account-deletion.md` — this inventory, technical/data policy and release gates.

Modified:

- `src/pages/SettingsPage.tsx` — add privacy controls keyed by account identity, preserving existing settings.
- `src/pages/LegalPlaceholderPage.tsx` — replace empty placeholders with factual development practices and explicit unresolved public-release decisions. No controller identity, email or retention period invented.
- `src/app/router.tsx` — `/account-privacy` and `/account-deletion` routes.
- `scripts/private-photo/linux-runtime.mjs` — expose the fixed privacy DB adapter through the existing Linux-only, verified connection. Photo startup/recovery behavior is unchanged.
- `scripts/matching-beta-checks.mjs` — add only the explicit safe unit-test file.
- `tests/preferences-page.test.mjs` — mock the new Settings dependency; retain the existing preferences-link assertion.

All earlier uncommitted Linux/application work is preserved. The above is the Phase 6 inventory, not a replacement for that larger working tree. No dependency, package-lock, `.env.local`, machine policy, runtime approval, receipt, fixture journal, original migration, seed, production seal, Windows harness or Docker configuration change belongs to this phase.

## Additive database change and installation boundary

The candidate migration adds two private RLS-protected tables, a NOLOGIN `account_privacy_backend` role, three authenticated/receipt RPCs, fixed backend functions and additional deletion fences. There is **no account backfill**. Browser/service-role clients get no direct private-table or worker-function privilege. Only the trusted database owner can assume the backend role. The public deletion RPC takes confirmation and a random receipt, never a user UUID or email. Its actor is the signed `auth.uid()`.

The existing Linux startup and approval contract pins exactly 51 original migrations. Adding an unreviewed 52nd CLI startup input or changing those pins would invalidate the reviewed environment. Therefore the candidate is deliberately under `supabase/pending-migrations/`, outside CLI migration discovery and the staged startup allowlist. It is real implementation source, not an applied schema change. Export/deletion RPCs are unavailable on the current live database; the UI reports failure rather than fabricated success. Do not copy it into the existing staged project, reset, rerun startup or change historical pins to force it through. Schema application, independent SQL/RLS validation and any resulting schema/digest approval updates require a separate owner-reviewed operation.

No `beta_initialize_clean()`, matching publication enablement, history-trigger disabling, reset, truncation or broad fixture teardown is introduced. Registered synthetic cohorts and operational-baseline identities are explicitly rejected by the ordinary deletion RPC so their immutable provenance remains intact. The six-account Windows workflows are unchanged. The worker accepts only the approved Linux runtime; it cannot choose the Windows API or a cloud endpoint.

## Deletion state and security contract

1. The user types `DELETE`, acknowledges the consequences and supplies the current password. The browser verifies its current user, reauthenticates the verified email and binds the deletion RPC to that fresh session's exact bearer token. Signed server AMR must prove password authentication within five minutes (security freshness, not a retention period). A recovery session or arbitrary UI flag is insufficient. OAuth/MFA-specific reauthentication is not implemented; unsupported/restricted access needs an assisted rights workflow before public release.
2. Persist the random receipt **before** dispatch. Reuse it only for the same account; damaged storage, another identity or unavailable persistence stops dispatch. A lost response is uncertain, not a cancellation or success. The receipt is a private capability; keep the tab and do not share/log it. Losing it currently requires owner assistance; a public contact and secure lost-receipt process remain blockers.
3. The SQL transaction takes the existing lifecycle admission lock. It refuses unresolved photo operations, registers the immutable owner/object scope, marks `deleting_at`, stops participation, invokes existing lifecycle safety closure, withdraws automatic disclosure and revokes own bilateral approvals. All actions roll back together on a SQL failure. The receipt makes an accepted retry idempotent. Application account/Storage fences and strengthened verified-user checks reject stale-token access and new personal-data/photo writes.
4. The frontend clears only its own current local session after acceptance. This is **not** proof of server-wide Auth revocation. The separately operated worker revokes all server sessions through GoTrue soft deletion. Until that happens, status is `queued`; ordinary application access is already closed. The worker is not automatically launched by a browser, Vite, application build, photo service startup or recovery.
5. The worker obtains the owner/object scope only from the private deletion ledger, uses fixed local Auth admin soft deletion, removes each exact Storage key with the existing adapter, independently inspects physical bytes, records evidence, then asks SQL to independently verify Auth/session/object metadata absence and erase operational profile/photo records. It never accepts arbitrary email/account/object arguments. Retrying rechecks even previously verified objects.
6. SQL verifies deleted Auth state, empty password, user/app metadata and credential-token fields, empty identity data, no one-time tokens/MFA factors, no sessions/refresh tokens and no object metadata. GoTrue v2.197.0 leaves its legacy reauthentication field during soft deletion: the fixed backend function clears only that residual field/timestamp, only for this ledger-owned, already soft-deleted identity. It cannot clear credentials on a live account. Verification failure prevents finishing. The pinned Auth implementation soft-deletes rather than hard-deletes to preserve restrictive history foreign keys. Remaining pseudonymous Auth IDs/hashes and timestamps are retained data, not anonymous data.
7. The final implemented state is **`retention_review`**, with `erasure_complete: false`. There is intentionally no false `completed` state or operator switch that can waive evidence/retention requirements. Photos/profile/Auth operational checks may be verified while historical personal data still needs a lawful retention/redaction decision. This limitation is a release blocker, not an approved indefinite-retention exception.

The physical verifier matches the pinned file backend's actual bucket/tenant/root configuration precedence, rejects multitenancy, symlinks, nested mounts, device changes and unknown layouts, and examines only the deletion ledger's exact UUID `.jpg` paths and their version directory. It never inventories unrelated user objects or reads image bodies. Storage API 404 alone is not physical deletion proof. Alternate flat `-$v-` versions, remote/S3 backends, inaccessible bytes and identity changes fail closed, leaving the request pending. No privileged helper or Docker permission expansion is installed. Normal existing Docker-group access is still host-root-equivalent.

## Data-category behavior

| Category | Implemented behavior after an accepted request / worker |
| --- | --- |
| Matching participation and access | Disabled immediately; existing safety lifecycle closes temporary matches and Connections, revokes peer/disclosure/photo access; deletion state cannot be cleared by reconciliation |
| Profile, birth date, biography, city, gender, interests, dating preferences | Inaccessible after closure; deleted by worker after required external cleanup checks |
| Current and historical gallery photo assets | Exact owned keys journaled first; Storage API removal, physical-byte inspection and SQL metadata checks required; photo metadata removed only afterwards; tombstone keys remain fenced |
| Auth password, metadata, identities, factors, sessions and refresh tokens | Supported GoTrue soft deletion, independently checked; fixed UUID tombstone retained for restrictive foreign keys; no manually registered or fixture account is selected automatically |
| Sent/received messages and conversation structure | Closed and unavailable through ordinary lifecycle authorization; original immutable bodies/history retained pending lawful retention/redaction decision. Not claimed anonymized or erased |
| Matching inputs, snapshots, proposals/results, previous-match exclusions | Retained restricted historical evidence; snapshots may contain birth date/preferences and need a specific minimization/redaction plan. No immutable hashes/publication guarantees are bypassed |
| Disclosure notices/previews, enrollment events, approvals and legal acceptances | Consent withdrawn; restricted evidence retained. Previews can contain personal information. Retention scope and purpose require review |
| Reports, blocks, sanctions, appeals and moderation audit | Existing authorization and immutable evidence preserved. Legal basis, periods, holds, expiry and assistance for restricted/deleted users are unresolved. No automatic destructive evidence deletion |
| Request/object ledger | Private operational evidence and fences retained; receipt stored hashed in DB; no password, bearer token or original image retained in this ledger |
| Auth/service logs, local inbox, backups and third-party copies | Not silently claimed removed. Separate operations/retention/recipient-notification policy required. Already viewed or downloaded copies cannot be recalled |

No defined deadline or legal basis has been invented for retained messages/evidence. Owner/legal decisions and an implementation to execute approved retention/redaction are required before completion of erasure requests or public launch.

## Self-service export and other controls

The export uses only the normal authenticated frontend key and server-side self scope. It includes a fixed allowlist of account identity/email/timestamps, personal profile, interests, preferences, matching participation choices, own legal acceptance/disclosure choice, current photo slot metadata and messages **sent by the requesting user**. A verified identity and pinned bearer are checked around the response; unknown backend columns, another account and secrets/extra fields are rejected before download. Size limits require an assisted request rather than silent truncation.

It excludes other users' profiles/UUIDs, received messages, peer photo data, Storage keys, password hashes, tokens, moderator notes and internal SQL. Conversation references in own sent messages are pseudonymous references, not permission to access another account. Photo binaries are not included; owner files remain separately accessible through the private gallery. Historical matching inferences, restricted records, logs, recipient information and full access responses need individual rights/third-party review. These omissions are disclosed in both the JSON and UI; the export alone is not a complete GDPR access response. No request is actually submitted to an unspecified contact.

Existing profile/preferences editing, disclosure withdrawal, photo approval revocation, password recovery and logout remain unchanged. Privacy controls are also available at `/account-privacy` without requiring completed onboarding. Auth-restricted/unsupported reauthentication cases require assisted handling; this is not yet a complete rights-access solution.

## First live worker failure: source-only diagnosis

The owner reports request `00000000-0000-4000-8000-000000000005` for disposable account `00000000-0000-4000-8000-000000000006` remains queued after `PRIVACY_ERASURE_UNCONFIRMED`. Auth `deleted_at` is NULL, one photo asset and one committed photo operation remain. These are owner observations, not queries executed during this diagnosis. The pending request and its receipt must be preserved. Do not rerun the processing command as a diagnostic.

The original generic catch retained no stage, so an exact historical failure cannot be established from these observations. The source path is: terminal/arguments → Linux runtime/environment/receipts/Storage key → read-only `privacy_job` lookup → job ownership/shape validation → `physical.ready()` service validation → Auth admin soft-delete → exact-key Storage deletion → physical absence → ledger acknowledgment → operational completion. A successful Auth soft-delete was not observed; the leading source-level suspect is the pre-Auth readiness path, particularly its strict acceptance-service validator. Its checks include image/project/namespaces, file-backend configuration, version layout, Auth callback/SMTP, background-mail and hook settings. Actual live configuration values are not available here, so none of these checks was relaxed or declared the confirmed cause. An Auth HTTP rejection or uncertain/partial request is also possible.

`privacy_job` resolves the account and exact object keys from the private deletion ledger, verifies the deletion boundary, and runs as the existing restricted backend role through owner-defined functions. This adapter now explicitly uses `BEGIN READ ONLY` for that one lookup. Only `privacy_object_verified` and `privacy_finish_operational` retain writing transactions. Photo calls retain their prior transaction mode. No role, grant, SQL function or migration was changed.

One committed photo operation is not a blocker: migration 52 rejects only pending/cleanup/aborting work and removes committed metadata only after Auth, Storage and physical verification succeed. The worker never selects objects by `owner_id`. The photo service uploads through its server key; an owner-ID count of zero cannot establish absence. Relevant keys come from `private.account_deletion_objects`, not from email, file naming guesses or Storage ownership inference. Do not clear the committed operation, remove metadata or run photo recovery to bypass this state.

Diagnostics now report fixed `stage`/`failure` values and independent read/Auth/Storage/database-write dispatch indicators. Service validation reports its existing fixed identity/image/configuration stages; no raw exception, environment, HTTP body, object key, account UUID, receipt, token or SQL output is relayed. `mutation_outcome: not_dispatched` applies only to the newly observed invocation before any erasure dispatch. Once Auth, Storage or ledger writing is attempted, failure remains `unconfirmed`, even if a subsequent read shows no soft-delete timestamp. This cannot reconstruct the previous invocation or prove that it made no external changes.

### Exact next owner diagnostic — read-only, not a worker retry

Review this block before execution in the normal Docker-enabled owner terminal. This task did not execute it. It reuses the existing runtime assertions and job/readiness checks, constrains the lookup to the stated request/account, and outputs no job contents. It performs read-only SQL and Docker metadata inspection, including the already installed read-only metadata helper used by runtime inspection. The lookup temporarily holds the existing lifecycle transaction lock. It performs no Auth/Storage HTTP calls, ledger writes, physical-file probes, recovery, cleanup, container lifecycle operations, or local-state writes. The heredoc checks stderr TTY; the actual mutating CLI continues to require stdin TTY. A successful diagnostic does not prove the original invocation met its terminal/environment prerequisites.

```sh
cd /home/developer/Projects/beyuno
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import {ROOT} from './scripts/linux-fresh/policy.mjs'
import {createLinuxPhotoBackend} from './scripts/private-photo/linux-runtime.mjs'
import {inspectDeletion} from './scripts/account-privacy/worker.mjs'
import {createPhysicalVerifier} from './scripts/account-privacy/physical.mjs'
import {deletionProgress} from './scripts/account-privacy.mjs'
const progress=deletionProgress()
try {
  progress.mark('owner_terminal')
  assert.equal(process.platform,'linux');assert.equal(process.getuid(),1000)
  assert.equal(process.cwd(),ROOT);assert.ok(process.stderr.isTTY)
  assert.notEqual(process.env.NODE_ENV,'production')
  progress.mark('runtime_setup')
  const backend=await createLinuxPhotoBackend()
  const db=async(name,...args)=>{
    assert.equal(name,'privacy_job');assert.deepEqual(args,['00000000-0000-4000-8000-000000000005'])
    const job=await backend.privacyDb(name,...args)
    assert.equal(job.user,'00000000-0000-4000-8000-000000000006')
    return job
  }
  const report=await inspectDeletion('00000000-0000-4000-8000-000000000005',{
    db,physical:createPhysicalVerifier({onStage:progress.mark}),onStage:progress.mark,
  })
  console.log(JSON.stringify(report))
} catch(error) {
  console.error(JSON.stringify(progress.failure(error)))
  process.exitCode=1
}
NODE
```

On failure, preserve the sanitized stage report and stop. Examples: `runtime_setup` means runtime/environment/receipt/key setup did not finish; its optional nested `runtime` object retains the existing sanitized runtime failure code, such as `DOCKER_SOCKET_EACCES`. `job_lookup` with `SQL_PERMISSION_REJECTED` identifies the fixed backend-role lookup; `service_storage_configuration`, `storage_layout`, or `service_auth_configuration` locates readiness rejection. Success reports `pre_erasure_checks: passed`, both Auth/Storage dispatches `not_reached`, and `physical_absence: not_checked`. If it passes, the original Auth/admin-HTTP outcome remains unresolved; obtain a separately scoped diagnosis of that boundary before considering any further processing authorization. Do not infer physical deletion, cleanup success or rollback from this probe. A read-only timeout may leave a database session/lock active; `mutation_outcome: not_dispatched` is not session-cleanliness evidence and does not authorize automatic retry.

This correction changes only `scripts/account-privacy.mjs`, `scripts/account-privacy/worker.mjs`, `scripts/account-privacy/database.mjs`, `scripts/account-privacy/physical.mjs`, `scripts/private-photo/linux-runtime.mjs`, `tests/account-privacy.test.mjs`, `tests/linux-application-compatibility.test.mjs`, and this document. It adds no approval records, generic harness, public endpoint or automatic worker/recovery behavior. Existing requests, receipts, scenario records and the approved migration bytes remain unchanged.

Offline verification: **88 focused tests passed** across privacy, Linux application compatibility and existing Auth service-boundary tests. The explicit seven-file inventory including the schema, Dev Mode, disposable-validator and portability tests passed **192 tests**, zero failures/skips. Cases cover pre-Auth vs uncertain external dispatch, narrow read-only lookup, job ownership/shape rejection, service configuration failure stages, secret/getter sanitization, and source-only parsing of the owner probe. All seven changed JavaScript files passed syntax checks; lint passed with only the pre-existing `privateClient` warning; whitespace checks passed. All 51 original migration pins, legal seed/config and the approved migration-52 hash were verified unchanged. No Docker command, SQL, HTTP request, worker retry or private-state mutation was executed during this task.

### Storage configuration follow-up

The owner subsequently ran the read-only probe above and reported `service_storage_configuration / SERVICE_STORAGE_CONFIGURATION_FAILED`, with only database reading attempted and `mutation_outcome: not_dispatched`. This establishes the reach of that diagnostic invocation, not the original processing command. Storage identity and image checks passed; its configuration check failed before Auth inspection, Auth/Storage HTTP, physical-file inspection or ledger writes. Preserve the queued request and receipt.

A source defect was found in the shared readiness validator: it required only `FILE_STORAGE_BACKEND_PATH`. The pinned [Storage v1.82.1 configuration](https://github.com/supabase/storage/blob/v1.82.1/src/config.ts#L484-L487) uses nonempty `STORAGE_FILE_BACKEND_PATH` first, falling back to `FILE_STORAGE_BACKEND_PATH` when absent/empty. The shared check now uses that exact precedence, as the existing physical verifier already did. It still requires backend `file`, effective root `/var/lib/storage`, exactly one expected project volume at that root and no nested mounts. An unsafe preferred path cannot be rescued by a safe legacy value. Unknown/S3 backends remain rejected. No physical-path, symlink, mount, object-scope or absence assertion changed.

This is a confirmed source compatibility defect, **not a confirmed diagnosis of the actual live assertion**. The stage also covers privilege/capabilities, PID/IPC/network namespaces, duplicate/malformed environment entries and loader overrides. The existing Linux photo runtime validates the project/container/network and extracts a server key, but does not run these additional service-configuration checks. Successful gallery operations therefore do not establish that all erasure-readiness assertions pass, nor that the live configuration is unsafe.

To identify any remaining failure, shared configuration assertions now carry fixed identifiers. At `service_storage_configuration` only, privacy diagnostics add an exact allowlisted `condition`: `SERVICE_PRIVILEGE_REJECTED`, `SERVICE_CAPABILITY_REJECTED`, `SERVICE_PID_REJECTED`, `SERVICE_IPC_REJECTED`, `SERVICE_NETWORK_REJECTED`, `SERVICE_ENV_REJECTED`, `SERVICE_LOADER_REJECTED`, `FILE_STORAGE_REQUIRED`, `STORAGE_ROOT_REJECTED`, `STORAGE_MOUNT_COUNT_REJECTED`, `STORAGE_MOUNT_TYPE_REJECTED`, `STORAGE_VOLUME_REJECTED` or `NESTED_STORAGE_MOUNT_REJECTED`. Raw exceptions, actual/expected assertion values and environment contents are never printed. Missing/malformed structures can still yield the broad sanitized stage failure rather than a guessed condition.

**Next owner action:** review and run only this metadata-readiness probe in the normal Docker-enabled owner terminal. Do not retry deletion. It performs the existing runtime/provenance/receipt/source checks and fixed Storage/Auth Docker inspections. Runtime inspection includes the existing constrained metadata helper. It does not construct a database adapter, dispatch SQL, obtain service credentials for use, call Auth/Storage HTTP, execute inside containers, inspect object files, change services or write state. Docker inspect may contain secrets internally; only fixed diagnostic identifiers leave the process. No live probe was executed while preparing this correction.

```sh
cd /home/developer/Projects/beyuno
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import {ROOT} from './scripts/linux-fresh/policy.mjs'
import {inspectFresh} from './scripts/linux-fresh.mjs'
import {createPhysicalVerifier} from './scripts/account-privacy/physical.mjs'
import {deletionProgress} from './scripts/account-privacy.mjs'
const progress=deletionProgress()
try {
  progress.mark('owner_terminal')
  assert.equal(process.platform,'linux');assert.equal(process.getuid(),1000)
  assert.equal(process.cwd(),ROOT);assert.ok(process.stderr.isTTY)
  assert.notEqual(process.env.NODE_ENV,'production')
  progress.mark('runtime_setup')
  await inspectFresh()
  await createPhysicalVerifier({onStage:progress.mark}).ready()
  console.log(JSON.stringify({service_readiness:'passed',sql_dispatch:'not_reached',auth_dispatch:'not_reached',storage_dispatch:'not_reached',physical_absence:'not_checked'}))
} catch(error) {
  console.error(JSON.stringify(progress.failure(error)))
  process.exitCode=1
}
NODE
```

If configuration still fails, preserve the sanitized `condition` and stop; do not change service settings to fit a hypothesis. If it passes, this confirms current service metadata readiness only. Physical removal and absence remain unverified, and processing still requires separate owner authorization. The shared validator is part of the acceptance reviewed-code digest; its change invalidates previous digest-based acceptance approvals. Do not rewrite those approvals, startup/smoke receipts or private policy identities to bypass this change.

Files changed for this correction: `scripts/linux-acceptance/auth-artifacts.mjs`, `scripts/account-privacy.mjs`, `tests/account-privacy.test.mjs`, and this document. No migration, database adapter, physical-file verifier, runtime policy, receipt, photo service or deletion request was changed.

Offline verification: **128 tests passed**, zero failures/skips, using `node --test tests/account-privacy.test.mjs tests/linux-auth-live-gates.test.mjs tests/linux-auth-diagnostics.test.mjs tests/linux-application-compatibility.test.mjs`. These use fakes/source checks only. New cases cover canonical-only and legacy-only roots, empty preferred fallback, conflicting values, rejection of unsafe effective paths and unknown backends, every fixed Storage configuration condition, sanitization and syntax/capability checks of the owner probe. All three changed JavaScript files passed `node --check`; lint passed with the existing `privateClient` warning; whitespace checks passed. The 51 historical migration pins, config/legal seed and approved migration-52 SHA-256 remained unchanged. These results do not validate live settings or prove erasure. No Docker, SQL, Auth/Storage request, private-state change or worker retry was performed.

### Root-path rejection: metadata comparison only

The next owner probe reported `condition: STORAGE_ROOT_REJECTED` with all SQL/Auth/Storage/write dispatches `not_reached`. The exact failed assertion is now known: `(env.STORAGE_FILE_BACKEND_PATH || env.FILE_STORAGE_BACKEND_PATH) === '/var/lib/storage'` in the shared validator. All earlier common configuration checks passed; the expected-volume assertions and the physical verifier's own root/layout/namespace checks were not reached. This does not yet distinguish a spelling difference from an incorrect/unsafe root or mount.

The pinned Storage v1.82.1 [configuration reader](https://github.com/supabase/storage/blob/v1.82.1/src/config.ts#L262-L269) gives the nonempty preferred path precedence, with empty/absent preferred falling back to the legacy variable. Both current validators match that precedence. The owner subsequently ran the original root comparison and reported: preferred absent, legacy present/selected, effective root unequal to `/var/lib/storage`, normalized-root comparison false, `ROOT_DIFFERS_FROM_EXPECTED`. This rules out the previous trailing-separator hypothesis. The previous comparison did not inspect Docker volume metadata or establish whether the effective root matched a different mount destination.

**Source-established cause of the expected-layout mismatch:** CLI `2.121.0`'s legacy [Storage service builder](https://github.com/supabase/cli/blob/v2.121.0/apps/cli/src/commands/start/services/storage.service.ts#L16-L17) fixes `STORAGE_DOCKER_PATH` to `/mnt`, uses it for `FILE_STORAGE_BACKEND_PATH`, and mounts `supabase_storage_<project>` at that same destination. Its [unit tests](https://github.com/supabase/cli/blob/v2.121.0/apps/cli/src/commands/start/services/storage.service.unit.test.ts#L186-L190) assert this layout. The launcher pins that CLI and explicitly selects its legacy backend (`SUPABASE_EXPERIMENTAL_STACK=0`); repository `[storage]` configuration does not override the path. Beyuno's `/var/lib/storage` expectation is therefore incompatible with the pinned CLI. This is a tooling assumption defect, not evidence that the instance needs reconfiguration. The live output is consistent with the pinned layout but does **not** itself prove the actual root is the CLI root or that its mounted source is correct.

**Exact next owner action:** review and execute this updated single block from the normal Docker-enabled owner terminal. It replaces the earlier root-only comparison. Do not run the deletion worker. It reuses metadata-only runtime validation (including the existing constrained volume-provenance helper), then inspects only the fixed project Storage container and named Storage volume. Identity, pinned image and configuration checks before the root assertion must pass. Only known root/mount assertion failures may be caught to permit comparison, never deletion. No container execution, SQL, HTTP, Storage object directory inspection, recovery or local-state writes occur. Exceptions and Docker stderr are suppressed. No environment values, mount sources, hashes, credentials, object keys or user data are output.

```sh
cd /home/developer/Projects/beyuno
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {ROOT,STATE,STAGE,SOCKET,PROJECT,controlledEnvironment} from './scripts/linux-fresh/policy.mjs'
import {inspectFresh} from './scripts/linux-fresh.mjs'
import {validateService} from './scripts/linux-acceptance/auth-artifacts.mjs'
function compareStorageRoot(c,v) {
  const env=Object.fromEntries(c.Config.Env.map(v=>{const i=v.indexOf('=');return [v.slice(0,i),v.slice(i+1)]}))
  const preferred=env.STORAGE_FILE_BACKEND_PATH,legacy=env.FILE_STORAGE_BACKEND_PATH
  const effective=preferred||legacy,cliRoot='/mnt',verifierRoot='/mnt'
  const present=key=>Object.hasOwn(env,key)
  const name='supabase_storage_'+PROJECT,source='/home/docker-data/volumes/'+name+'/_data'
  const mounts=c.Mounts.filter(m=>m.Name===name),m=mounts[0]
  const single=c.Mounts.length===1&&mounts.length===1&&m.Type==='volume'
  const provenance=v.Name===name&&v.Driver==='local'&&v.Scope==='local'
    &&v.Labels?.['com.supabase.cli.project']===PROJECT&&(!v.Options||Object.keys(v.Options).length===0)
    &&v.Mountpoint===source&&single&&m.Source===v.Mountpoint
  const destination=single&&m.Destination===cliRoot
  const rootMatchesMount=single&&typeof effective==='string'&&effective===m.Destination
  let classification='PINNED_CLI_LAYOUT_CONFIRMED'
  if(!single)classification='UNREVIEWED_MOUNT_LAYOUT'
  else if(!provenance)classification='VOLUME_SOURCE_PROVENANCE_REJECTED'
  else if(!destination)classification='MOUNT_DESTINATION_DIFFERS_FROM_PINNED_CLI'
  else if(effective!==cliRoot)classification='CONFIGURED_ROOT_DIFFERS_FROM_PINNED_CLI'
  return {classification,effective_root_matches_pinned_cli:effective===cliRoot,
    effective_root_matches_current_verifier:effective===verifierRoot,
    path_variables:{preferred_present:present('STORAGE_FILE_BACKEND_PATH'),legacy_present:present('FILE_STORAGE_BACKEND_PATH'),
      both_present:present('STORAGE_FILE_BACKEND_PATH')&&present('FILE_STORAGE_BACKEND_PATH'),
      precedence:preferred?'STORAGE_FILE_BACKEND_PATH':legacy?'FILE_STORAGE_BACKEND_PATH':'none'},
    effective_root_matches_mount_destination:rootMatchesMount,mount_destination_matches_pinned_cli:destination,
    volume_source_provenance_matches:provenance,canonical_container_path:'not_verified'}
}
try {
  assert.equal(process.platform,'linux');assert.equal(process.getuid(),1000)
  assert.equal(process.cwd(),ROOT);assert.ok(process.stderr.isTTY)
  assert.notEqual(process.env.NODE_ENV,'production')
  await inspectFresh()
  const values=JSON.parse(execFileSync('/usr/bin/docker',[
    '--config',STATE+'/docker','--host',SOCKET,'inspect','supabase_storage_'+PROJECT,
  ],{cwd:STAGE,env:controlledEnvironment(),encoding:'utf8',timeout:10000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']}))
  assert.equal(values.length,1)
  const c=values[0]
  try {validateService(c,'storage')}
  catch(error) {
    const comparisonFailures=['STORAGE_ROOT_REJECTED','STORAGE_MOUNT_COUNT_REJECTED','STORAGE_MOUNT_TYPE_REJECTED','STORAGE_VOLUME_REJECTED','NESTED_STORAGE_MOUNT_REJECTED']
    if(!comparisonFailures.includes(Object.getOwnPropertyDescriptor(error,'message')?.value))throw Error('metadata_rejected')
  }
  const volumes=JSON.parse(execFileSync('/usr/bin/docker',[
    '--config',STATE+'/docker','--host',SOCKET,'volume','inspect','supabase_storage_'+PROJECT,
  ],{cwd:STAGE,env:controlledEnvironment(),encoding:'utf8',timeout:10000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']}))
  assert.equal(volumes.length,1)
  console.log(JSON.stringify(compareStorageRoot(c,volumes[0])))
} catch {
  console.error(JSON.stringify({reason:'METADATA_PROBE_REJECTED'}))
  process.exitCode=1
}
NODE
```

The owner ran the earlier form of this block and confirmed `PINNED_CLI_LAYOUT_VERIFIER_MISMATCH`: root/CLI, root/mount, mount/CLI and volume-provenance comparisons all true, root/current-verifier false. This established the live compatibility defect. After the correction below, the block compares the corrected verifier root and expects `PINNED_CLI_LAYOUT_CONFIRMED`, with all root/destination/provenance comparisons true. `preferred_present`/`legacy_present` include empty variables; `precedence` identifies the selected nonempty variable without returning its value. Source provenance compares the exact project volume, native local driver/scope/no options, label, host mountpoint and container mount source. The existing runtime helper independently verifies canonical host-volume ancestry and mount identity. No arbitrary source is dereferenced. Container canonical-path/symlink safety and physical absence remain **unverified** by metadata; the diagnostic never grants permission to process the request.

**Implemented correction after owner confirmation:** the CLI container root `/mnt` is now pinned consistently in the shared service validator, `physical.mjs` readiness and owned-object verifier, and the acceptance `storageProbeSource` scanner. Exactly the same named volume and native host source are preserved; arbitrary roots, including the former `/var/lib/storage` root, are rejected. No trusted root is derived from runtime environment values. Directory/canonical-component checks, symlink/device/mount rejection, bounded exact-owned-key traversal, race checks and independent API/metadata/physical absence evidence remain intact. Fake fixture roots and rejection tests were updated together. Shared source-digest changes invalidate previous acceptance approvals; no approval, receipt or machine identity is rewritten. Host helper paths/permissions, database migrations, actual container configuration and stored files remain unchanged.

If source provenance, destination or root comparisons disagree with the pinned layout, preserve the result and stop. Establish the actual service configuration and data location before proposing a separately approved repair or recreation; do not reset, move photos, edit mounts or restart anything to make the check pass. The queued request/receipt stay untouched. The next owner verification is the existing **metadata-only service-readiness block under “Storage configuration follow-up”** above: it calls `inspectFresh()` then `createPhysicalVerifier(...).ready()` and performs no SQL, Auth/Storage HTTP, container execution or state writes. Expected success is `service_readiness: passed`, all dispatches `not_reached`, and `physical_absence: not_checked`. Do not run the earlier job/SQL probe or the acceptance empty-storage scanner against the populated instance. A further readiness rejection must be reviewed at its sanitized stage; success does not establish canonical container paths, physical absence or permission for a deletion retry.

This follow-up changes only this document and `tests/account-privacy.test.mjs`; no runtime validator, physical verifier, service setting or migration is changed. The earlier root-only probe had 101 passing focused tests. The updated inventory `node --test tests/account-privacy.test.mjs tests/linux-auth-live-gates.test.mjs` passed **102 tests**, zero failures/skips. Six tests now exercise the exact updated document block through fake-only runtime/container/volume responses, including source provenance, destination mismatch, extra/bind/foreign mounts, wrong volume driver/scope/options/label/host path, alias precedence, unsafe roots, sanitization and failed inspection before dispatch. Test/probe syntax, lint and whitespace checks passed; lint retains the existing unused `privateClient` warning. All original 51 migration pins, config/legal seed and approved migration-52 hash were verified unchanged. No live probe, Docker/SQL/HTTP call, worker retry, private-state change or data mutation was executed here. Live layout/provenance confirmation remains pending the owner's output.

### Confirmed-layout correction: offline verification

The owner confirmed the pinned CLI layout and exact host-volume provenance. This correction updates **seven files**: `scripts/linux-acceptance/auth-artifacts.mjs`, `scripts/account-privacy/physical.mjs`, `tests/account-privacy.test.mjs`, `tests/linux-auth-live-gates.test.mjs`, `tests/linux-auth-diagnostics.test.mjs`, `docs/beyuno-linux-auth-final-gates.md`, and this document. Shared Storage readiness requires backend `file`, exact effective root/destination `/mnt`, the same project-specific named volume and no nested mounts. Both physical probes now have a fixed `/mnt` literal; neither can select another root from environment/caller input. Native host-volume provenance and its installed helper remain unchanged. No operational `/var/lib/storage` assumptions remain in `scripts/` or `src/`; remaining test references deliberately reject the obsolete root, and earlier documentation records historical diagnosis.

`node --test tests/account-privacy.test.mjs tests/linux-auth-live-gates.test.mjs tests/linux-auth-diagnostics.test.mjs` passed **123 tests**, zero failures/skips. Regressions cover valid canonical/legacy `/mnt` settings, obsolete/unknown roots, unsafe preferred overrides, wrong/foreign/bind/duplicate mounts and destinations, root/descendant symlinks, canonical escapes, device changes, nested mounts, invalid file types, races, exact-owned-key absence versus remaining bytes, serialized owned-object probe execution and acceptance scanner compatibility. All filesystem/runtime/HTTP dependencies in these tests are fake; no real service was contacted. The digest test also proves changing the shared scanner/validator invalidates reviewed-code evidence. All five changed JavaScript files and documented probe blocks passed syntax checks; lint passed with the existing unused `privateClient` warning; whitespace checks passed. Original 51 migration names/hashes, source config/legal seed and approved migration-52 hash are unchanged.

Existing digest-based acceptance approvals are stale after the source change and must not be reused or rewritten. No startup/smoke receipt, private machine policy, runtime identity, pending request or receipt was modified. Live service readiness after this patch, canonical container path checks and physical erasure are not established by the offline results. **Next safe owner check:** run only the existing metadata-only service-readiness heredoc under “Storage configuration follow-up” above; preserve its sanitized result. Do not run the SQL/job probe, empty-baseline acceptance scanner or deletion worker. A passing metadata check still leaves physical absence unverified and does not authorize deletion. No Docker, SQL, Auth/Storage operation, account/data mutation, worker retry, restart, recovery, commit, push or deployment was performed during this correction.

### Auth configuration rejection after Storage correction

The owner reports `service_auth_configuration / SERVICE_AUTH_CONFIGURATION_FAILED` from the metadata-only readiness probe, with every SQL/Auth/Storage/write dispatch `not_reached`. In that invocation, Storage readiness and Auth identity/image validation completed. Auth configuration includes common privilege/namespace/environment checks before its Auth-specific assertions; the stage alone does not identify the precise live assertion.

A concrete source compatibility defect was found: the shared validator expected the bare Linux API origin for Auth's external URL. Pinned CLI 2.121.0's [Auth builder](https://github.com/supabase/cli/blob/v2.121.0/apps/cli/src/commands/start/services/gotrue.service.ts#L311-L323) derives it by appending `/auth/v1`; its [unit test](https://github.com/supabase/cli/blob/v2.121.0/apps/cli/src/commands/start/services/gotrue.service.unit.test.ts#L95-L124) asserts the Auth-scoped URL. Repository `auth.external_url` is unset. The corrected validator requires exactly `http://127.0.0.1:56321/auth/v1`, retaining existing primary/alias selection. Bare-origin, remote, wrong-port/host/path/query and trailing-slash URLs are rejected. No frontend API origin or actual container setting changes.

Source comparison otherwise agrees with the existing local contract: repository site/callback configuration targets localhost:5173; default local Mailpit uses the project inbox host and port 1025; email confirmation is required; the permitted signup hook remains the exact existing age-check function. Background mail, other enabled hooks, nonempty template URLs, enabled notifications, loader overrides, privilege and namespace restrictions remain unchanged. This source finding does not prove the failed live assertion was `AUTH_API_REJECTED`, or rule out another rejection before/after it. No unsafe setting is accepted to produce a pass.

Eight existing Auth identifiers were reused: `AUTH_SITE_REJECTED`, `AUTH_API_REJECTED`, `EXTERNAL_SMTP_REJECTED`, `ASYNC_MAILER_REJECTED`, `CONFIRMATION_REQUIRED`, `UNREVIEWED_AUTH_HOOK`, `REMOTE_MAIL_TEMPLATE_REJECTED`, `UNREVIEWED_NOTIFICATION`. Only the two previously unnamed checks gain identifiers: `AUTH_SMTP_PORT_REJECTED` and `AUTH_SIGNUP_HOOK_REJECTED`. Existing common service codes are also accepted at this stage. Boolean assertions preserve each comparison's semantics while avoiding assertion actual/expected values. Privacy diagnostics emit `condition` only for an exact allowlisted message at `service_auth_configuration`; raw errors, environment contents, hook/template values, SMTP data, tokens and stderr are never returned. Unexpected structures still fail with the broad sanitized stage rather than a guessed condition.

**Exact next safe owner action:** run the same single metadata-only service-readiness heredoc under **“Storage configuration follow-up”** above, after reviewing this patch. No new command, harness or approval mechanism is introduced. It uses the existing runtime checks and fixed Storage/Auth Docker inspections, with no SQL, HTTP, container execution, object inspection or state writes. Expected success is `service_readiness: passed` and `physical_absence: not_checked`. If it fails, preserve the report including `condition`, stop, and review that exact check. Do not run the SQL/job probe or retry the worker. Success is not physical erasure proof or permission for deletion.

This correction changes only `scripts/linux-acceptance/auth-artifacts.mjs`, `scripts/account-privacy.mjs`, `tests/account-privacy.test.mjs`, `tests/linux-auth-live-gates.test.mjs`, `tests/linux-auth-diagnostics.test.mjs`, and this document. The `/mnt` correction, physical-file verifier, migrations, accounts, pending request/receipt, Docker configuration and Windows workflows are untouched. This shared source change invalidates prior digest-based acceptance approvals; no source digest, approval, startup receipt or private state is rewritten. The exact live assertion and post-patch readiness remain unverified until the owner's metadata report.

Offline results: `node --test tests/account-privacy.test.mjs tests/linux-auth-live-gates.test.mjs tests/linux-auth-diagnostics.test.mjs` passed **147 tests**, zero failures/skips. New cases cover the exact pinned URL, primary/alias precedence, bare-origin/remote/wrong-port/host/path/query rejection, every Auth/common configuration condition, unchanged site/SMTP/confirmation/hook/template/notification guards and stage-scoped sanitization. Physical readiness tests permit only fake fixed Storage/Auth `inspect` commands and verify all mutation/SQL dispatches stay `not_reached`. The existing documented owner probe is syntax/capability checked offline. All five changed JavaScript files passed syntax checks; lint passed with the existing unused `privateClient` warning; whitespace checks passed. The original 51 migration pins, config/legal seed and approved migration-52 hash remain unchanged. No Docker, SQL, Auth/Storage operation, worker retry, service change, recovery or state mutation was executed.

## Future disposable-account manual test (separate approval required)

Do **not** use either existing manual Linux account, any of the four scenario accounts, Windows accounts or their photographs. Do not execute the following worker as part of this implementation task.

1. Review and approve the candidate migration and its grants/triggers in a disposable database context; validate actual catalog compatibility and rollback-only authorization cases. Approve its installation separately on the intended instance and update/review affected schema evidence contracts. Keep all original migrations, startup identity and publication seals. No reset/startup workaround is permitted.
2. Approve one new disposable email-confirmed account and its small, uniquely identifiable own photo/messages, plus a separately scoped peer only if needed for conversation checks. Record exact ownership and pre-test evidence of unrelated accounts/resources without publishing private data. Allow only those accounts to be touched.
3. Start the already reviewed frontend/photo infrastructure through its existing documented procedure; inspect photo startup recovery implications first. Open `http://localhost:5173/account-privacy` or Settings as the disposable account. Export JSON; check own fields, own sent messages, explicit omitted categories, no peer content, Storage keys, credentials or moderator evidence. Save photo binaries separately if wanted. Test expired/replaced session and cross-tab account switch rejection before real deletion.
4. Test that incomplete confirmation, wrong password or stale Auth AMR cannot register a request. With owner approval for deletion, use the correct password, exact text and acknowledgement. Keep the receipt tab. Expect access closure and `queued`, never a completed-erasure message. Verify peer chat/photo access and matching eligibility close through approved read-only checks. Never retry blindly after a network timeout.
5. An authorized operator obtains **only this disposable account's request ID** from `private.account_deletions` using separately authorized read-only inspection; no generic SQL endpoint or frontend service key is provided. Review runtime/Storage layout and absence of unresolved photo operations. Preserve the receipt/request if any step is uncertain.
6. From the normal `developer` terminal with existing Docker access, and only after separate authorization of this exact pending request, the operational command is:

   ```sh
   cd /home/developer/Projects/beyuno
   node scripts/account-privacy.mjs --process-linux-deletion <disposable-request-UUID>
   ```

   This **mutates Auth, Storage and account records**; it is not a preflight or read-only command. It uses the existing Linux runtime policy/receipts and fixed daemon/container/56321 target, refuses production mode/root/non-owner/non-terminal execution, and never starts containers or automatically recovers other photo operations. The database migration must already be installed. It accepts a deletion-request ID, not an Auth UUID. Preserve records and investigate any `PRIVACY_ERASURE_UNCONFIRMED`; no reset, force-complete, broad cleanup or automatic retry.
7. Separately authorized read-only verification must check actual Auth credential/session erasure, physical file absence, Storage metadata absence, removed operational profile/photo rows, access/matching/disclosure denial, expected restricted retained evidence, and unchanged unrelated users/scenario/seals. Rechecking an authorized request must be idempotent. Status should become `retention_review`, **not** completed erasure.
8. Exercise interruption, in-flight photo writes and Storage delayed jobs only in separately approved disposable fixtures. Verify that late metadata commits are fenced and no background request can recreate bytes. Fake tests do not establish live quiescence. Any orphan, permission failure, catalog mismatch, remaining session, changed runtime, uncertainty or unrelated difference is an immediate stop. Do not delete evidence or clear a request to force success.

## Release blockers and legal decisions

- The migration has not been applied, SQL/catalog/RLS behavior has not been exercised against a database, and no end-to-end erasure has been run. Source/fake checks are not database proof.
- Live background quiescence, timeout/late-upload races, physical version layout, derived/thumbnail/multipart copies (the existing photo path only uploads normalized JPEG via standard API), Auth schema/version behavior and object-erasure guarantees need disposable-fixture validation. Existing photo service is loopback/development only. No claim of orphan-free live operation is made from fake tests.
- Approved message/history/moderation/legal-record retention, redaction/minimization, exceptions/holds, backup/log/inbox expiry, request ledger expiry and lawful erasure completion remain missing. Current retention review is not a legally justified retention policy.
- Controller identity/contact, rights-request receipt/response procedure (including lost receipts, restricted accounts and manual export portions), hosting/processors, international transfers, lawful bases including potentially sensitive dating data, consent language, age safeguards, automated-matching transparency and applicable legal review are owner decisions. No fictitious contact or company identity is supplied.
- Public production needs a reviewed server worker/queue schedule, monitoring, authenticated operational access, key management and a private photo deployment. The local CLI is not a cloud deployment plan and must not be exposed over HTTP. Existing developer tools remain excluded from frontend bundles. Production matching remains sealed.

The [EDPB rights guide](https://www.edpb.europa.eu/sme/be-compliant/respect-individuals-rights_en) explains that technical rights controls must be backed by effective handling and transparent information. Supported Auth soft deletion/session handling was checked against [GoTrue v2.197.0 admin deletion](https://github.com/supabase/auth/blob/v2.197.0/internal/api/admin.go) and its [user model](https://github.com/supabase/auth/blob/v2.197.0/internal/models/user.go). Physical paths follow the reviewed Storage [locator](https://github.com/supabase/storage/blob/v1.82.1/src/storage/locator.ts), [file backend](https://github.com/supabase/storage/blob/v1.82.1/src/storage/backend/file.ts) and [version separator](https://github.com/supabase/storage/blob/v1.82.1/src/storage/backend/adapter.ts); these source checks are not live service validation.

## Offline verification

Results recorded after final verification below. Only explicit safe inventories, mocked browser previews and source/build checks are authorized here. No database integration, live Auth, SQL execution, real cleanup, scenario command or Docker operation is part of these checks.

Recorded results:

| Check | Result |
| --- | --- |
| `npm run test:unit` | 690 passed, four historical skips; no failures (694 total) |
| `node --test tests/account-privacy.test.mjs` | 31 passed, including component confirmation, cross-account/token binding, receipt preservation, partial failures, idempotency, physical-orphan checks and SQL boundary source assertions |
| Focused privacy + existing preferences page tests | 37 passed |
| `npm run test:browser` | Final complete mock inventory: 44 passed, zero failures; API/network-denying previews, not genuine integration |
| Browser prerequisites | Pinned Playwright browser was missing; `npm run browser:install` installed Chromium/headless shell/FFmpeg in the user's cache only. Arch uses Playwright's Ubuntu fallback build. No system packages or Docker state changed |
| Earlier browser attempts | Missing executable initially; after installation one chat-progress subtest timed out during the concurrent unit/browser run. The unchanged file passed 9/9 in isolation, then the entire inventory passed 44/44 without assertion/timeout changes |
| `npm run build` | TypeScript and Vite passed; existing large-bundle advisory remains |
| `npm run lint` | Passed, zero errors; one pre-existing unused `privateClient` warning in `tests/rpc-security-test.mjs` |
| Syntax | Eight changed/new JavaScript modules checked with `node --check` |
| `git diff --check` | Passed |
| Pinned migration/input source verification | All 51 original migration names and byte hashes, seed and config match the reviewed baseline; no changes to historical SQL/publication seals |
| Frontend build boundary | Operational worker command, its error marker and backend-role SQL are absent from the built frontend |
| Live database/Auth/Storage testing | Not run; no migration applied and no SQL dispatched |

These results establish offline behavior only. The SQL assertions inspect source; they do not prove catalog correctness, RLS/grants, trigger interactions, transaction races or physical erasure on a running backend. The final candidate migration also contains an explicit atomic transaction so default function privileges cannot be exposed before their revocation. Public Beta and live erasure remain **NO-GO** until the release blockers above are resolved. Existing work is left uncommitted; no push or deployment was made.
