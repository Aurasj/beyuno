# Local Linux matching playground

This terminal tool prepares **four new fictional fixtures** on the already enrolled
`beyuno-linux-fresh` runtime. It never enrolls, authenticates, changes or deletes
the two manually registered Linux accounts. It is separate from the historical
Windows six-account acceptance harness. No new migration, developer HTTP endpoint,
UI control, general SQL command or production capability is installed.

Implementation/offline verification only: no scenario has been created or run by
Codex. **Live execution requires owner review first.** This is not evidence that
the new SQL compositions have passed a live database test.

## Prerequisites

- Run as normal UID 1000 (`developer`) from `/home/developer/Projects/beyuno` in an
  interactive local terminal, with Docker access. Never use `sudo npm`.
- The existing started runtime, machine policy, metadata helper, Vector exception,
  runtime approval and historical `verified_clean` smoke receipt must still match.
  All existing startup/provenance/input checks are reused. Pending operation,
  recovery or acceptance state blocks execution; this tool never clears it.
- The frontend must already use `http://127.0.0.1:56321` and an anon/publishable
  key, and run at `http://localhost:5173`. The CLI rejects ambient Docker,
  Supabase, PostgreSQL, Vite-Supabase and historical live-test overrides.
- Firefox must be available at `/usr/bin/firefox`, with a working graphical
  session. It is optional until `open`. No Playwright dependency is needed for
  manual testing.
- All 51 pinned migration source files must match. SQL execution accepts exactly
  their 51 version/name ledger entries, or those entries plus the explicitly
  supported privacy migration `20261022010000 / account_privacy`, whose stored
  single-element source must hash to
  `0f649c0411dbffe457b973e7c3dfa2d1172e8588fe924b3402b89eae4bb81c56`.
  Unknown, missing, duplicate, renamed or differently hashed migrations fail.
  The disabled production seal and **uninitialized** beta are checked at execution.
  Do not call the beta initializer or change the seal to unblock this tool.

This ledger compatibility does not install migration 52. The existing live
instance is still reported to have 51 entries; both states are covered by offline
tests, not a live Dev Mode run under 52. Scenario IDs, users, runtime identity,
journals and receipts are unchanged. Do not recreate the Alex/Mira/Sorin/Dana
scenario or run a mutating command to probe schema compatibility. The dedicated
[privacy catalog inspection](beyuno-privacy-migration-review.md#live-read-only-catalog-inspection)
collects pre-install metadata without reading scenario credentials or changing state.

## Commands

All commands use `npm run linux:dev -- <command>`; there are no user-ID, URL,
database, SQL, password or arbitrary test-file arguments.

| Command | Purpose / effects |
| --- | --- |
| `plan` | Offline fictional profiles/preferences; no runtime access. |
| `create [--disclosure=all\|pair\|none]` | Commit four new confirmed fixture identities, profiles, preferences, interests, participation, consent and a registered contract-test scope. Default: all four enroll in automatic disclosure. |
| `show` | Show fixture emails, initial preferences and paths to private login files; never passwords. No SQL. |
| `open alex` (also `mira`, `sorin`, `dana`) | Start a dedicated Firefox profile at the real login page. No automatic login or account impersonation. |
| `prepare` | Optional: advance this scope to cutoff and freeze actual inputs. No solver/publication yet. |
| `inspect` | Read-only SQL: frozen inputs, compatibility exclusions, actual proposal/result, outcomes, conversation IDs and lifecycle state. Before prepare, inputs may be empty. |
| `round` | Explicit authorization to solve, validate, store and publish **this registered synthetic round**. Advances only its clock to publication time. |
| `finalize` | Explicitly advance only this scope beyond its deadline and invoke supported expiry finalization for its current round. |
| `next` | After publication and **before explicit finalization**, register the next contiguous synthetic day. Its publication handles prior expiry through the existing engine. |
| `cleanup` | After logout/closing fixture browsers, delete only the provenance-verified scenario through existing fixture cleanup. Refuses photo, Storage, moderation or live-session evidence. |

`npm run linux:dev:test` runs fake/offline tests only.

## Fixture identities and expected compatibility

Names and biographies are fictional; no real person’s image or data is imported.
The unique scenario ID and `<UUID>@worker-fixture.invalid` emails identify the
accounts **outside the ordinary UI**. The normal interface remains unchanged.

| Slot | Birth date / gender / city | Preferences | Interests |
| --- | --- | --- | --- |
| alex | 1995-04-12 / man / Brașov | women, 25–38, long-term | hiking, baking, music |
| mira | 1997-08-19 / woman / Brașov | men, 26–36, long-term | drawing, cooking, reading |
| sorin | 1992-02-03 / non-binary / Cluj-Napoca | non-binary, 27–40, casual | board games, cycling, gardening |
| dana | 1983-11-06 / woman / Sibiu | women, 40–55, casual | museums, swimming, coffee |

At the current adult ages, Alex/Mira have a compatible edge; Sorin and Dana have
no compatible partner in this cohort. This is an **expectation**, not a seeded
pair or asserted publication result. Changing real preferences changes the graph;
the existing solver chooses the result. The inspector explains absent edges by
gender, age, intention and block/connection/previous-match exclusions. Its frozen
eligibility flags distinguish cutoff ineligibility from later participation,
disclosure or input-version changes; they are not a full policy audit trail.

Location is profile content only: the current application has **no location
preference/distance matching filter**. This tool does not invent one. Birth dates
are fixed and ages are computed by the database for the synthetic date.

## Manual workflow — future owner-approved execution

1. Read the offline plan and review the prerequisites:
   ```sh
   cd /home/developer/Projects/beyuno
   npm run linux:dev -- plan
   ```
2. After owner approval, create a new cohort and show its private login-file paths:
   ```sh
   npm run linux:dev -- create
   npm run linux:dev -- show
   ```
   `--disclosure=pair` initially enrolls Alex/Mira only; `none` leaves enrollment
   to each browser's real Disclosure page. These are initial choices, not an
   automatic override of subsequent voluntary withdrawal.
3. Open each identity separately:
   ```sh
   npm run linux:dev -- open alex
   npm run linux:dev -- open mira
   npm run linux:dev -- open sorin
   npm run linux:dev -- open dana
   ```
   Read the indicated login file privately with `less -- /exact/path/from/show`.
   Copy the email/password into that profile's normal login form. Never paste
   passwords into commands, issue reports, browser URLs, screenshots or Git.
   Each Firefox profile has its own cookie/session storage. Two private windows
   in a single Firefox profile would not provide this isolation.
4. Review profiles, interests, preferences, participation and disclosure through
   the normal UI. For the default positive case, leave both Alex/Mira enrolled.
   Pause one before preparation to test an ineligible outcome. A new scenario
   or next day is needed to test a different frozen cutoff.
   ```sh
   npm run linux:dev -- prepare
   npm run linux:dev -- inspect
   npm run linux:dev -- round
   npm run linux:dev -- inspect
   ```
   `round` can also perform the first freeze automatically if `prepare` is omitted.
   It uses `prepareOperational`: real payload digest, bounded solver, independent
   small-pool oracle, validated proposal, fencing and existing publication/admission.
   It never inserts a match or conversation itself. A missing/invalid result stops
   the operation; it does not substitute the expected pair.
5. In each browser, reload `/app/today`. The matched pair should open the same
   `/app/chat/<conversationId>` shown by inspection; the other two should show the
   actual unmatched/setup/paused status appropriate to their inputs. Exchange
   messages in both directions and reload to verify persistence.
6. Verify disclosure thresholds: total/per-person counts 5/2, 10/4, 15/6, 20/8.
   These reveal interests, then first name/age, then biography. Level 4 grants
   eligibility only, never automatic photo access. Withdraw disclosure in the UI
   and verify subsequent authorized reads hide the withdrawn details.
7. To test Connections, both users choose Continue before expiry, then run:
   ```sh
   npm run linux:dev -- finalize
   npm run linux:dev -- inspect
   ```
   Reload `/app/connections`; mutual continuation becomes a connection at
   finalization. A one-sided or missing choice closes the temporary chat. Repeat
   from a fresh cohort to compare both outcomes.
8. Alternatively, to test subsequent-day exclusions, use this branch **instead of
   the explicit `finalize` command in step 7**:
   ```sh
   npm run linux:dev -- next
   npm run linux:dev -- round
   npm run linux:dev -- inspect
   ```
   The existing publisher finalizes expired previous matches at next-day
   publication, including mutual continuation. Connections and previous-match
   history remain exclusions. Do not
   expect the former pair to be published again just because they are compatible.
   Explicit `finalize` advances past the next cutoff; that finishes this cohort's
   round sequence. The CLI refuses a retroactive `next` afterward. Clean up and
   create a fresh cohort to compare another branch; clocks are never rewound.
9. Log out all four accounts through the UI and close their dedicated Firefox
   instances. Then explicitly authorize cleanup:
   ```sh
   npm run linux:dev -- cleanup
   ```
   A cleaned scenario can be replaced by another `create`; private login files
   and Firefox directories are retained, not recursively erased by this CLI.

## Ownership, persistence and cleanup limits

Records and login files live outside Git working trees under:
`/home/developer/.local/state/beyuno-linux-dev/dev-scenario.json` and its
`dev-scenario-<scenario UUID>/` directories. Each cohort retains its own durable
record after cleanup and subsequent scenario creation. The existing credential
location check rejects repository-contained or other Git-controlled locations.
They use verified 0600 files / 0700 directories with canonical-path checks and
Git ignore coverage. UUID/password intent is persisted **before** account creation.
Create uses the established owner-only Auth fixture bootstrap, normal signup
triggers, authenticated RLS for profiles/preferences, and normal interests,
onboarding and consent RPCs. It is not a genuine signup/email-delivery test.

Every operation checks the pinned runtime and exact cohort registry. SQL uses the
fixed Docker Unix socket/database-container ID and controlled environment. The
existing global operation lock serializes CLI operations. Worker SQL assumes only
the existing `matching_contract_worker`; credentials never reach the frontend
bundle. Initial source history uses real timestamps before a future synthetic
cutoff; **no clock function is replaced or history backdated**. Only the existing
contract scope's clock moves, held fixed between commands.

Cleanup reuses `cleanupOperationalFixtureSql`, including its provenance checks,
mixed-relationship rejection and transactional teardown. It verifies Auth users,
identities, sessions, profiles, matching heads, recorded rounds and scope absence
before commit. Existing teardown handles immutable fixture messages/snapshots
inside its gated transaction and restores its guards. No new deletion privilege
or permanent policy/trigger change is installed. Unrelated users and histories
are outside every fixture ownership predicate. Existing Auth audit retention is
not silently rewritten.

**Initial workflow deliberately excludes photo uploads and moderation reports.**
There is no Storage upload/delete or mail API in this tool. Cleanup refuses any
owned photo-account/operation/asset or Storage metadata, any report/audit/moderator
record, or remaining Auth session. It does not pretend metadata absence proves
physical object absence. If photos were uploaded, preserve the cohort: a separately
reviewed exact-object cleanup/physical verification is required. Never work around
this by removing metadata. Likewise, reporting/moderation evidence is retained;
this CLI does not delete it to make account cleanup pass.

Blocking/unblocking within the cohort can be tested through the real UI. Reporting,
moderation/appeals, bilateral photo approval/revocation and generated photos are
follow-up scenarios requiring appropriate artifact cleanup. The current operational
payload excludes previous pairs unconditionally, so **second-chance rematching is
not supported here**, even if the participation setting is changed. Precise
wall-clock cutoff races, background cancellation and genuine signup need separate
tests; this manual fixed-clock workflow does not prove them.

On a timeout, interrupted dispatch, lost response or failed mutating SQL, persistent
state becomes `uncertain` and the global lock remains; abrupt process death can
instead leave its earlier `pending` intent, which blocks operations too. **Do not retry, delete records,
run fresh smoke/recovery or reset anything.** Owner review must separately authorize
a read-only check of the recorded SQL session, scope, UUIDs, round/release state and
actual committed effects before any reconciliation. This CLI has no auto-recovery
or arbitrary SQL escape hatch. Closing the Docker client is not rollback proof.

## Verification

Focused fake tests exercise command/environment rejection, runtime receipt identity,
provenance SQL, cleanup refusal, lock ordering and uncertain dispatch. Offline tests
also run the real solver against this cohort and a changed-preference negative case,
and drive the existing operational preparation with a fake database transport.
The new SQL compositions and Firefox workflow remain **unverified live** until the
owner approves execution. Production beta activation remains **NO-GO**.

Recorded non-database results: **653 unit passes, four historical skips, zero
failures**, including 18 focused developer-tool tests. `npm run build` passed
TypeScript and Vite; its large-chunk advisory remains. `npm run lint` passed with
the existing unused `privateClient` warning in `tests/rpc-security-test.mjs`.
Syntax and whitespace checks passed. Pinned-content verification confirmed all
51 historical migrations, source config and legal seed unchanged. A search of
the production build found no developer-scenario executable markers. Browser
previews were not rerun: this change adds no application routes or UI behavior.

Exact inventory for this task (pre-existing L3 work preserved):

- Added: `scripts/linux-dev.mjs`, `scripts/linux-dev/runtime.mjs`,
  `scripts/linux-dev/scenario.mjs`, `tests/linux-dev.test.mjs`,
  `docs/beyuno-linux-developer-scenario.md`.
- Modified: `.gitignore`, `package.json`, `scripts/matching-beta-checks.mjs`,
  `scripts/matching-operational.mjs`, `scripts/matching-operational-fixtures.mjs`,
  `docs/beyuno-linux-portability.md`.

The only changes to shared matching helpers are an injectable execution transport
for operational preparation and exporting the existing cleanup SQL builder; their
legacy default transport and cleanup body remain unchanged. No live Windows
verification was performed.

## Startup failure diagnosis and reporting correction

A filesystem-only reproduction stopped at `docker_socket` with
`DOCKER_SOCKET_EACCES`. The inspected process was UID 1000 with active groups
`developer` (1000) and `wheel` (998); `/run/docker.sock` was root:docker (962), 0660.
The group database already enrolled `developer` in Docker, but that running process
had not inherited group 962. No permission, group enrollment or Docker change is
needed: refresh the process's group credentials. An already running IDE/agent
does not inherit a separate shell's `newgrp` session retroactively.

The original CLI suppressed the existing sanitized preflight diagnostic. It now
preserves that stage/code, labels local startup stages, and independently reports
SQL dispatch, operation-lock reach and state-directory preparation. No raw
exception, subprocess stderr, SQL result or credential is printed. `show` reports
`not_started` when its own scenario record is absent after successful preflight;
the separate acceptance system's status is not the developer scenario status.

The reproduction passed the filesystem gates preceding socket access and made no
Docker API or SQL call. Owner-terminal invocation assumptions, frontend config,
staged inputs, machine-policy files and receipt compatibility were checked using
read-only local evidence. No operation/recovery lock existed and the developer
directory was absent. State-directory preparation and lock acquisition occur only
after runtime preflight; SQL occurs later still. The historical catch kept no
failure stage, so the exact old terminal state cannot be reconstructed conclusively.

From the owner's normal terminal, refresh group credentials using the installed
`newgrp` command (`sg` is not installed on this machine):

```sh
newgrp docker
```

This opens an owner shell using existing Docker-group enrollment, without running
npm as root or changing system permissions. Run `npm run linux:dev -- show` inside
that shell as the subsequent non-SQL check. Successful preflight may create the
empty owner-only developer state directory; it does not create accounts, acquire
an operation lock or dispatch SQL. With no scenario, expect `status: not_started`.
Any further prerequisite failure now has its own sanitized stage/code. Do not use
`create` as the diagnostic retry. No live scenario command was executed for this fix.

Files changed for this reporting fix: `scripts/linux-dev.mjs`,
`scripts/linux-dev/runtime.mjs`, `scripts/linux-fresh/diagnostics.mjs`,
`tests/linux-dev.test.mjs` and this document.

Focused offline verification for this fix: **22 developer-tool tests and 63
startup/smoke compatibility tests passed**, zero failures. Targeted lint, syntax
and diff whitespace checks passed. No live preflight, scenario CLI command,
database query, Docker API call or private-state write was executed during this
diagnosis; the real reproduction was restricted to filesystem-only startup gates.

## Synthetic Auth timestamp correction (implementation only)

The developer bootstrap supplied `auth.users.created_at` and `email_confirmed_at`
but omitted `updated_at`. The older browser fixture login helper populated it in
a separate update; consolidating that bootstrap lost the assignment. The
[upstream initial schema](https://raw.githubusercontent.com/supabase/auth/v2.197.0/migrations/00_init_auth_schema.up.sql)
allows NULL timestamps without defaults, whereas the reviewed
[GoTrue v2.197.0 user model](https://raw.githubusercontent.com/supabase/auth/v2.197.0/internal/models/user.go)
uses non-nullable `time.Time` for creation/update timestamps. This explains the
reported NULL-to-`time.Time` scan failure before password authentication. Ordinary
signup goes through Auth's application persistence path; direct fixture SQL does
not receive its automatic timestamp handling.

`createSql` now explicitly supplies `updated_at` for each of the four new users.
Other relevant fields were checked against the repository's reviewed Auth image
pin and that upstream tag, without querying the live catalog or reinspecting the
running image:

- Instance UUID, audience/role, bcrypt password, email confirmation, non-anonymous
  status, email-provider app metadata and pending email/reauthentication strings
  are already supplied.
- Phone-change strings have upstream empty-string defaults; email-change status
  defaults to zero and SSO status defaults to false. Optional phone, sign-in,
  invitation and recovery timestamps can remain NULL. Do not invent sign-in history.
- Email identities already supply matching `user_id`, `provider_id`, `sub`, email,
  and both creation/update timestamps. No identity-row change is needed for this
  scan error. The upstream email-identity backfill also uses `sub`/email metadata
  without requiring a verification flag for this legacy shape.

See the tagged [phone defaults](https://raw.githubusercontent.com/supabase/auth/v2.197.0/migrations/20210710035447_alter_users.up.sql),
[email-change defaults](https://raw.githubusercontent.com/supabase/auth/v2.197.0/migrations/20210730183235_add_email_change_confirmed.up.sql),
[SSO default](https://raw.githubusercontent.com/supabase/auth/v2.197.0/migrations/20221215195500_modify_users_email_unique_index.up.sql),
[identity model](https://raw.githubusercontent.com/supabase/auth/v2.197.0/internal/models/identity.go)
and [email-identity backfill](https://raw.githubusercontent.com/supabase/auth/v2.197.0/migrations/20221125140132_backfill_email_identity.up.sql).
No additional required-field omission was identified in this bootstrap. This is a
source review, not evidence that every live Auth row/default has been inspected.

### Existing four-user cohort: separately approved repair

The source fix does **not** repair already created accounts. Do not recreate the
scenario, rotate passwords, change UUIDs, edit its private records or rerun
`create`. A read-only inspection of the private scenario record confirmed the
reported scenario is `ready`, contains exactly four UUIDs, and has one unstarted
root round on `beyuno-linux-fresh`.

The exported **SQL builder only** `repairAuthUpdatedAtSql(s)` prepares a narrow
repair; nothing invokes it automatically and no repair CLI option is added. It:

1. Reuses the full sealed-owner and exact-cohort provenance guard, including the
   registered root round, scope, exact four UUIDs, worker-fixture emails and times.
2. Requires the initial round to remain unstarted and verifies each Auth row's
   scenario metadata, required fields and single corresponding email identity.
   Unexpected metadata stops the repair rather than being normalized broadly.
3. Locks the four Auth rows and changes **only** `updated_at`, **only where NULL**,
   using that row's original `created_at`. Existing non-NULL timestamps are retained.
4. Compares all other Auth columns before/after inside the transaction, verifies
   four non-NULL update timestamps and rechecks provenance. No Auth rows, passwords,
   tokens or SQL results are returned. Creation/confirmation history is preserved.

After **separate owner authorization**, close the fixture Firefox instances and
stop concurrent fixture requests. From the normal Docker-capable owner terminal
in the repository, use the following reviewed one-off command, replacing
`APPROVED_SCENARIO_UUID` with the exact owner-approved scenario ID. The UUID is
compared to the private record; fixture UUIDs are never inferred from an email
pattern or selected from all Auth users. This command has **not been executed**.

```sh
node --input-type=module -e '
import assert from "node:assert/strict";
import {liveRuntime} from "./scripts/linux-dev/runtime.mjs";
import {repairAuthUpdatedAtSql} from "./scripts/linux-dev/scenario.mjs";
import {formatFailure} from "./scripts/linux-fresh/diagnostics.mjs";
try {
  const rt = await liveRuntime();
  const s = rt.read();
  assert.equal(s?.id, process.argv[1], "approved_scenario_required");
  assert.equal(s.status, "ready", "unstarted_scenario_required");
  rt.closed(s);
  await rt.operation(s, "repair-auth-updated-at", async execute => {
    await execute(repairAuthUpdatedAtSql(s));
    s.status = "ready";
  });
  console.log(JSON.stringify({repair:"auth_updated_at",verified:true}));
} catch (error) {
  console.error(formatFailure(error));
  console.error("Repair stopped. Preserve records and locks; do not automatically retry or recover.");
  process.exitCode = 1;
}
' -- APPROVED_SCENARIO_UUID
```

This reuses runtime inspection, the global operation lock, controlled database
transport and persistent intent/completion/uncertainty records. It appends repair
evidence without clearing the existing scenario. Timeout or uncertain commit
retains the interlock for separate owner review. There are no migration, schema,
RLS, password, identity, matching/publication, Storage or manually registered
account updates in the repair. Existing Auth-update triggers remain active.
After a confirmed repair, the owner can retry Alex's normal Firefox login; this
is a real Auth operation that can create a session. Broader matching remains a
separate step.

Changed files for this correction: `scripts/linux-dev/scenario.mjs`,
`tests/linux-dev.test.mjs`, and this document. Regression tests cover all four
user/identity timestamp assignments and the guarded null-only repair SQL.
Focused verification: **24 offline developer tests passed**, including the two
new timestamp/repair regressions; targeted lint, syntax and whitespace checks
passed. Pinned-source verification again confirmed all 51 migrations, source
config and legal seed unchanged. No live SQL, Auth request, repair, matching round
or cleanup was executed. Existing private scenario records were read only.
