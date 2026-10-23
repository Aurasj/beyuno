# Phase L3.1A: Linux application compatibility

Baseline: `eb2b7fd14c1260813645bcb72cd2ac2c12ac90f0`. This phase changes application compatibility only. It does not authorize accounts, photo-service startup/recovery, acceptance fixtures, SQL, Docker changes, beta initialization or production activation.

## Changes and Windows compatibility

- Development signup accepts exactly `http://127.0.0.1:55321` and `http://127.0.0.1:56321`, optionally with one trailing slash. The page checks Vite's `DEV` boolean both for button availability and immediately before submission. Production builds, other ports/hosts, credentials in URLs, query/fragment/path additions and remote endpoints remain rejected. Age checks, legal metadata, Auth calls and confirmation routing are unchanged.
- Photo targets are frozen repository objects, selected by an exact CLI flag. The existing `--local-photo-processing` command still selects `dating-app` / `55321`; defaults of the Auth verifier, Storage client and legacy database exports retain that behavior. Linux requires `--fresh-synthetic-linux-photo-processing`, selects `beyuno-linux-fresh` / `56321`, and rejects a mismatched frontend URL. There is no automatic endpoint or platform inference, arbitrary target, proxy URL or port option.
- Both ambient variables and dotenv inputs are checked before backend access. Docker/Supabase/containerd/runtime-loader overrides, HTTP proxy overrides (including Node environment-proxy mode), production mode, photo override variables and additional `VITE_SUPABASE_*` inputs are rejected. Only a publishable key or an anon-role JWT can configure the public Auth client; privileged Storage material stays in server memory.
- The Linux application adapter reuses `inspectFresh()`: enrolled daemon/storage provenance, root-owned metadata helper, Vector capability approval, started receipt, project/input identities, migrations and pending-operation gates. It additionally requires the existing identity-matching `verified_clean` smoke receipt. It retrieves the server Storage key only from the validated Linux Storage container using the same fixed socket and controlled environment. No CLI install, new privileged helper, root Node/npm process, machine-policy change or receipt rewrite is introduced.
- Photo database calls retain the procedure/arity allowlist and `photo_storage_backend` role. Linux commands pin the verified database container ID, socket, workdir and controlled environment; SQL goes through stdin with bounded statement/lock/client timeouts. Fixed authorization/conflict codes are preserved without forwarding stderr. Pending smoke/recovery state and receipt identity are checked before each database call and key access.
- A timed-out, failed, or malformed Linux database response marks that adapter's outcome unconfirmed and blocks further calls. This is an in-process interlock, not a durable photo recovery receipt or rollback proof. Preserve evidence and require owner review before restarting/recovering after such a failure. Durable acceptance-operation tracking and interrupted photo-recovery verification remain future work; the existing durable smoke interlocks are unchanged.
- Vite's exact photo-route proxy remains fixed at `127.0.0.1:55330`; LAN-client rejection and the absence of a preview proxy remain unchanged. Auth and Storage use the selected backend behind that same local photo listener. Origin/Host checks, JWT checks, backend authorization, bilateral consent, private bucket validation, image limits/normalization, no-upsert policy, delivery revalidation and exact deletion verification are preserved.

## Runtime prerequisites — service not started in this phase

1. Run as normal `developer`, with access to the enrolled local Docker socket. Do not run Node, npm or the application as root. The existing metadata helper and its minimal sudoers rule must remain installed and hash/ownership verified by the existing inspector.
2. The existing Linux project must pass `npm run linux:fresh:inspect`. Its started and verified-clean historical smoke receipts must match the enrolled runtime; no operation/recovery lock may exist. Inspection does not establish current SQL cleanliness, and a smoke receipt is historical evidence rather than continuous monitoring.
3. Use the Git-ignored, owner-only `.env.local` containing only the Linux API URL `http://127.0.0.1:56321` and its frontend-safe public key. Do not put a service-role key, signing secret or production credential in frontend configuration. Remove prohibited overrides from the launching shell; this phase does not edit shell/system configuration.
4. Install repository dependencies with the existing lockfile. Node must satisfy the repository minimum `>=22.12.0`; this machine uses Node 26.12.0. Sharp 0.35.5 must load its native dependency. Photo normalization runs in the existing bounded child process as the normal user; its limits are not an OS sandbox.
5. The existing Auth/Kong/Storage/PostgreSQL services must retain their verified Linux identities. The private JPEG bucket and schema/grants must satisfy the unchanged contracts. The photo service checks these when separately started; they were not queried here.
6. `127.0.0.1:55330` must be free. Keep Vite on `http://localhost:5173`. The existing Supabase config already allows exactly that origin's `/auth/callback` and `/reset-password`; the staged Linux config preserves those callbacks and email confirmation/age-hook settings, with local mail on `56324`. `127.0.0.1:5173` remains an allowed photo origin but is not an additional configured Auth callback origin.
7. Review host network isolation before creating synthetic credentials: the prior read-only review observed wildcard API/DB/mail bindings. No firewall, network or Docker setting is changed here.

Read-only prerequisite command, **not executed in this phase**:

```sh
npm run linux:fresh:inspect
```

After **separate owner approval** for photo-service startup and its automatic recovery:

```sh
node scripts/private-photo/service.mjs --fresh-synthetic-linux-photo-processing
```

This command is not read-only. After exclusive bind it checks Storage and calls the existing `management.recover()` before admitting requests; recovery can abort/drain interrupted operations and remove objects. There is no automatic service launch from Vite, npm dev, imports, or the tests added here. Do not run it as a readiness probe or automatically restart it after an uncertain operation.

Frontend command in a separate normal-user shell:

```sh
npm run dev -- --host localhost --port 5173 --strictPort
```

Chromium/Playwright are needed for future browser checks, not the photo runtime itself. The repository pins Playwright 1.64.1. This machine's existing browser cache is `/tmp/beyuno-playwright`; use `PLAYWRIGHT_BROWSERS_PATH=/tmp/beyuno-playwright` for mocked previews. No browser installation was performed here.

## Exact changed-file inventory

Modified:

- `src/lib/signup.ts`
- `src/pages/SignupPage.tsx`
- `scripts/private-photo/database.mjs`
- `scripts/private-photo/service.mjs`
- `scripts/private-photo/storage.mjs`
- `scripts/matching-beta-checks.mjs`
- `tests/signup-flow.test.mjs`
- `tests/signup-validation.test.mjs`
- `docs/beyuno-linux-portability.md`

New:

- `scripts/private-photo/targets.mjs`
- `scripts/private-photo/linux-runtime.mjs`
- `tests/linux-application-compatibility.test.mjs`
- `docs/beyuno-linux-application-compatibility.md`

## Verification

The new compatibility tests use fake Docker, process, Auth and Storage implementations only. They never launch the real service, run the metadata helper, authenticate, create fixtures or dispatch SQL. Production-disabled signup is also exercised by calling the actual page handler through its existing mock harness.

Verification completed:

- Explicit pure inventory excluding `tests/private-photo.test.mjs`: **512 passed, four historical skips**, zero failures, across 54 files. Test-enabling `RUN_*`/`PHOTO_*` environment flags were removed for this run. This includes all 14 new fake compatibility cases and the two added signup-handler cases.
- Explicit non-listener selection from `tests/private-photo.test.mjs`: **19 passed**, zero failures/skips. Total distinct unit evidence for this phase: **531 passes, four historical skips**. Service-listener cases were intentionally not run. The initial focused 31-pass run overlaps this evidence and is not added to the total.
- `PLAYWRIGHT_BROWSERS_PATH=/tmp/beyuno-playwright npm run test:browser`: **41 passed**, zero failures/skips, across the six named mock previews. Backend requests are blocked; this is not live Auth/RPC/Storage evidence.
- TypeScript and production Vite build: passed using explicit invalid preview public-key material rather than embedding the real local key in build output. Vite reports a JavaScript chunk larger than 500 kB; no bundle changes were attempted in this phase.
- Lint: zero errors, the existing unused `privateClient` warning in `tests/rpc-security-test.mjs:43` remains.
- `node --check` passed for all nine changed/new JavaScript modules; diff whitespace checks passed.
- All 51 migrations, legal seed and Supabase config remain byte-identical to the baseline. Private staged inputs, policy, frontend environment and runtime state are checked against the pre-work preservation snapshot; no live daemon/SQL validation is claimed.

The private-photo unit selection used this exact command:

```sh
node --test --test-concurrency=1 --test-name-pattern='^(decodes|real EXIF|original metadata|dimension cap|pixel cap|output dimensions|animated WebP|oversized and empty|unsupported SVG|corrupt and truncated|trailing non-image|last-byte|development proxy|adversarial magic|child timeout|local configuration|Auth verifies)' tests/private-photo.test.mjs
```

No database/media/owner acceptance inventory was enabled, and no wildcard test discovery was used. No actual photo service, recovery, browser login, SQL, Supabase CLI or Docker operation was run.

## Separate future work and remaining gates

Full Linux end-to-end acceptance remains **NO-GO** pending a separately reviewed Linux acceptance runner, synthetic registration/fixture provenance, durable operation tracking, reliable exact cleanup and post-run database/Storage proof. The historical Windows runners retain their six-account checks and original targets; do not retarget or relax them. The test that calls `beta_initialize_clean()` remains excluded from Linux execution.

Future acceptance must distinguish real Auth signup/confirmation/recovery from SQL-provisioned synthetic fixtures, cover browser-to-RPC and Storage integration, and verify interrupted photo operations. Auth audit/session artifacts and Storage bytes need explicit cleanup accounting. Existing fixture clock/trigger changes require their own review; none is adapted here.

The historical Linux portability/smoke GO remains separate from this fake-only compatibility verification. Windows runtime behavior and actual Linux photo startup/recovery remain unverified. Production beta activation remains **NO-GO**. All 51 historical migrations, seed, Supabase configuration, publication seal, Windows credential ACL checks and protected-account mechanisms remain unchanged.
