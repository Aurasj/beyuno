# Isolated D2 publication laboratory — Phase 2.4.3

Lab prototypes only. **No production matching/publisher/fairness endpoint exists.**
See [the full analysis](../../docs/matching-atomic-publication-lab.md).

Requirements: Docker Desktop/local Supabase already running, Node.js matching the
repository, and the cached `public.ecr.aws/supabase/postgres:17.11.0.003` image.
The runner checks the exact reviewed manifest before creating any resource and uses
an explicit empty environment file, not the project's environment. It uses
`pull_policy: never`; it will not download another image, change
Supabase settings or install dependencies. Use one runner at a time.

## Git checkpoint and local evidence

Raw `environment.json`, `results.json`, `preservation.json` and versioned
`results-*.json` remain local and ignored: they contain machine identities and
aggregate development-data fingerprints. Only the reviewed verification and
interrupted-attempt summaries are committed. Keep accepted originals unchanged.

The historical readiness runner requires the three Phase 2.4.3 artifacts above
and verifies their captured development baseline. That old baseline predates later
migrations; it is not a current-database certificate. A clone contains reproducible
source, not those local inputs. When separately authorized, reproduce in a separate
workspace/artifact set using the guarded Phase 2.4.3 runner, then its preservation
check against that fresh unchanged baseline, before the readiness runner. Never
overwrite accepted originals, bypass a baseline mismatch or reset the development
database to make historical experiments pass. No experiment runs automatically.

## One owner acceptance command

From PowerShell in `C:\Users\theli\Desktop\dating-app`:

```powershell
node research/atomic-publication-lab/run.mjs --isolated-d2-lab run
```

This creates/restarts only `d2_atomic_lab_243_db`, the labeled
`d2_atomic_lab_243_data` volume and `d2_atomic_lab_243_network` internal network.
No host port or existing data directory is mounted. The entrypoint bypasses the
Supabase bootstrap and initializes a fresh PG17.11 cluster/owner credential. It
enables commit tracking only in the lab. Limits: 1 CPU, 512 MiB memory, 96 PIDs,
16 database connections, 32 MiB shared buffers, capped Docker logs and bounded
SQL/helper timeouts. WAL size settings are soft, not a filesystem quota; fixtures
and commands are finite. No cron, restart policy, worker daemon or external service.

Expected output distinguishes atomicity observations, failed timer shortcuts,
conditional future activation, safety vetoes, restart/SIGKILL/retry evidence,
and explicitly blocked tests. A "passed" counterexample means the test detected
the protocol failure; it does **not** mean that protocol passed D2. Final flags:
`existing_environment_unchanged:true`, `production_release_enabled:false`,
`lab_status:"stopped_volume_retained"`. Detailed measurements are in `results.json`;
resource/development preservation inventory is in `environment.json`.

The final observed run reported **25 passed assertions, 0 failed, five blocked**.
A positive restart case whose preactivation readiness condition cannot be met is
explicitly blocked, so timing-dependent blocked totals can differ on another
machine. Six-second/45-second observation frames are experimental conveniences,
not certified production buffers. Test barriers use a 12-second bounded lock
override and verify successful commit before accepting a race result. Clean stop
allows up to 30 seconds; readiness allows up to 45 seconds. Fsync stays enabled.

The arming fault is an actual `SyncRep` wait, confirmed through `pg_stat_activity`,
after local WAL flush. It is **not** an injected local `XLogFlush` delay. Only the
lab container is killed/restarted. Client acknowledgment is deliberately discarded
at the application boundary in one test; no network proxy is claimed.

On rerun, prior synthetic receipts remain for evidence. Interval fixtures use a
fresh disjoint date region; revoked pair state remains terminal. The runner resets
only transient lab fixture restrictions. Existing Supabase inventory is captured
with `BEGIN READ ONLY` before/after and checked for exact equality. No account data
is copied into the lab; only aggregate hashes/configuration identities are recorded.

Wrong mode, extra arguments/URLs, remote Docker overrides, unrelated resource-name
collisions, a shared development volume, host ports or a Supabase container identity
are rejected. Never override these guards to make a failed experiment pass.

## Separate lab-only cleanup (not another acceptance test)

The runner stops the lab automatically while retaining the container/volume and
repository evidence. When those lab resources are no longer needed:

```powershell
node research/atomic-publication-lab/run.mjs --isolated-d2-lab cleanup
```

This first verifies the exact container/volume/network labels and separation, then
runs Compose down with volumes for this one project. It does not use prune/globs or
remove repository JSON evidence. Full removal was not performed during this phase.
If the terminal is forcibly closed, inspect the named lab before cleanup; a normal
runner error stops it in `finally`. Existing Supabase resources are never cleanup
targets. If Docker creation fails before startup, inspect only the fixed lab names;
do not remove any unrelated resource.

`guards.test.mjs` contains three CLI/remote-target/manifest negative tests. Research experiment
assertions live in `run.mjs`; source SQL intentionally models publication rather
than importing migrations or reproducing Auth/chat/solver tables.

## Phase 2.4.4 — versioned readiness and clock experiments

See [the readiness and clock analysis](../../docs/matching-publication-readiness-clock-proof.md).
Production release remains disabled; `d2_proven:false` is the research finding.
Use this **one acceptance command** in PowerShell:

```powershell
& { Set-Location -LiteralPath 'C:\Users\theli\Desktop\dating-app'; node research/atomic-publication-lab/readiness-244.mjs --isolated-d2-readiness run }
```

It reuses only the existing separately owned lab, validates the same exact
manifest/isolation, and adds the versioned `lab244` model. No original model
functions or development migrations are modified. It verifies the accepted
development baseline before running, fingerprints it read-only afterward and
checks that the Phase 2.4.3 evidence files are byte-identical. Each run creates
`results-244-<timestamp>-<UUID>.json` exclusively; no prior artifact is overwritten.
The older `run.mjs run` command overwrites its own Phase 2.4.3 result files;
**do not use it to reproduce Phase 2.4.4**. Only one runner may own this lab at a time.

Scenarios include independent primary observation, positive conditional readiness,
late certification rejection, actual `SyncRep` on arming and on the final
certificate, committed and pending safety vetoes, a pending-writer rollback,
postactivation safety versus Pause, lab-only backend termination, actual restart
crossing activation, UTC/DST and deterministic clock models. The runner restores
lab standby configuration and stops the lab while retaining the volume. It never
changes the host clock, provisions a replica, instruments local WAL flush, deploys
a coordinator or copies private account rows. Browser denial is SQL-role based;
Supabase Realtime/Storage/cache tests remain untested, not passing.

The final summary has passed/failed/blocked/untested counts, clock assumptions,
`existing_environment_unchanged:true`, `production_release_enabled:false`,
`d2_proven:false` and `lab_status:"stopped_volume_retained"`. A passing
counterexample demonstrates why a candidate is unsafe; it does not authorize
publication. Read the unique artifact emitted by that run. Explicitly bounded
experimental waits are not certified production delay bounds. Forced process
termination can bypass JavaScript cleanup, so inspect fixed lab ownership before
any separate lab-only cleanup. Interrupted/failed attempts are retained.

Relevant non-database guard/model tests:

```powershell
node --test research/atomic-publication-lab/guards.test.mjs research/atomic-publication-lab/readiness-244.test.mjs
```

## Phase 2.4.5 — MVP failure analogues

`mvp-245.sql`/`mvp-245.mjs` model the newly approved scheduled A/E contract in the
same isolated lab. They test actual scheduling `SyncRep` waits across A and stale,
and actual lab restarts before, crossing and after activation. They are simplified
protocol analogues, **not the application schema restarted in production**. Local
development Supabase is never a restart/fault target. Configure the injected
standby only around its intended writer, restoring it before authorization writes.

Results use exclusive timestamp/UUID `results-245-*.json` artifacts. Original
Phase 2.4.3/2.4.4 accepted evidence stays. Lab execution audits the entire current
development environment read-only, so run it separately from database fixture
suites; temporary fixtures will rightly fail that audit. The runner stops the lab
and retains its volume. Restart is not physical standby promotion, and native
commit timestamps are only observation instrumentation, never a readiness rule.

The one Phase 2.4.5 owner acceptance command and actual local synthetic lifecycle
tests are documented in [the implementation report](../../docs/matching-safe-mvp-publication.md).
Production publication, unattended matching and strict D2 remain disabled/unproven.

## Phase 2.4.6 admission boundary extension

`admission-246.mjs --isolated-admission-boundary` is a separately guarded, bounded
experiment using the existing 245 analogue. It holds actual admission COMMIT at
SyncRep before/across a shortened stale boundary and contrasts a genuinely fresh
late admission. Versioned `results-246-*.json` preserves earlier evidence. The
analogue retains its old elapsed deadline; these experiments concern admission
visibility, not the new application daily calendar policy. A pre-stale admission
stamp becoming visible after stale is a counterexample, not production proof.
Development Supabase is read-only for aggregate preservation checks. Run serially
with other database fixtures; restore lab settings and stop the isolated container.
