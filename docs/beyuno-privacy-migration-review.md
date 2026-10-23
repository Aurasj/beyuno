# Phase 6 privacy migration installation review

**Current recommendation: stop before another installation attempt; review the corrected SQL construction below first.** The migration's disposable validation and live schema-compatibility review remain valid, but the previously reviewed installer had a JavaScript replacement-string defect. The owner attempted that version once and reported `PRIVACY_INSTALL_NOT_CONFIRMED`. The diagnosis and offline correction are recorded below. This agent has executed no Docker command or SQL; migration 52 remains pending according to the owner's subsequent read-only observations. No approval of account deletion, fixture cleanup, production activation or deployment is implied.

Reviewed candidate: `supabase/pending-migrations/20261022010000_account_privacy.sql`.

SHA-256 after the minimal corrections:

```text
0f649c0411dbffe457b973e7c3dfa2d1172e8588fe924b3402b89eae4bb81c56
```

The earlier candidate is superseded. Approval of an earlier hash is not approval of these bytes.

## Findings and corrections

1. **Session revocation gap corrected.** Fresh signed password AMR alone could remain valid after logout. New requests now additionally require the signed `session_id` to reference the same user's existing, unexpired `auth.sessions` row. A shared row lock prevents that row being concurrently deleted before acceptance commits. Missing/malformed IDs, another user's session, expired sessions and revoked sessions fail closed. Existing receipt-bound retries return only state without creating a new deletion; they do not reopen access. Existing signature, five-minute password AMR, confirmed/non-anonymous/non-banned actor, exact `DELETE`, private receipt and fixture exclusions remain.
2. **Unbounded installation waits corrected.** Atomic DDL now sets a five-second lock timeout, 60-second per-statement timeout and 30-second idle-transaction timeout before the lifecycle lock. There is no automatic retry after timeout. These limits do not prove rollback when a client disconnects.
3. **Cleanup scope verification strengthened.** Final operational cleanup now rejects photo assets missing from the request's durable object ledger and any renewed pending/cleanup/aborting photo operation before removing metadata. This supplements physical verification and Storage/Auth absence checks; it does not substitute for them.
4. **Schema-cache publication made explicit.** Transactional `NOTIFY pgrst, 'reload schema'` occurs before commit so the new RPC signatures can be discovered without restarting containers. Actual cache reload still requires post-install verification.
5. **Windows protection wording corrected.** SQL rejects registered synthetic cohorts and operational baselines. The Linux installation/runtime boundary protects the Windows database; the SQL has no hardcoded six-account list. Isolation is enforced by the existing Linux runtime and the installation command's fixed daemon/project/container boundary. Do not apply this candidate to Windows.

The initial review changed the candidate, its existing fake-only test file and privacy documentation. The current compatibility task preserves those validated candidate bytes. No original SQL file, production publication constraint or legal seed was edited; no new migration framework or approval system was added.

## Syntax, schema and authorization assessment

The candidate's PostgreSQL 17 syntax and the exercised authorization/transition paths passed the owner-executed disposable validation, including commit/deferred-trigger checks. Source review covers the atomic transaction, NOLOGIN role, private tables, restrictive policies, qualified SECURITY DEFINER routines, triggers and grants/revocations. This does not establish equivalence with the populated instance or cover every concurrent/service path; PL/pgSQL can defer SQL resolution until a function executes.

All 11 created/replaced routines use SECURITY DEFINER with an empty `search_path`; application relations and helper calls are schema-qualified. Built-ins resolve through `pg_catalog`. The new functions' default PUBLIC execution is revoked before commit. Only authenticated users can request deletion/export, anon/authenticated can check an opaque receipt, and only the NOLOGIN backend role can call the three job functions. That role has no direct table grants and is granted only to `postgres`. The job UUID resolves its owner and keys from the private ledger; the worker does not accept an arbitrary Auth UUID or email for deletion.

The three restrictive policies combine with existing own-account policies rather than replacing them. Private ledgers enable RLS with no browser policies/direct grants. The write fence covers security-definer onboarding/profile writes that could otherwise bypass table-owner RLS. Storage and account-state fences preserve deletion tombstones. Raw privileged keys remain server-only.

Schema references were compared with the 51 migrations and the owner-collected live catalog: profile/preferences/interests, legal acceptances, matching participation/account state, disclosure enrollments, photo approvals and gallery tables/operations/assets. Required Auth/session fields, including `sessions.not_after`, and Auth/Storage types, owners, grants and relevant default privileges are compatible. The report contains structural metadata, not private user content; it does not prove every existing function body equivalent merely because its hash is recorded.

Trigger interactions reviewed:

- Installation creates/replaces definitions and privileges; it has no top-level DML against existing application rows. Empty deletion ledgers mean existing eligible confirmed users are not deletion-blocked merely by installation.
- Setting `deleting_at` during a later approved request invokes existing lifecycle safety closure. Withdrawal uses the enrollment guard's existing revocation path. Photo approval changes preserve revision increments.
- Existing history capture and synthetic publication invalidation triggers remain active. No trigger or invariant is disabled. Deleting a future ordinary disposable user's profile/preferences can append restricted history through those triggers; this is disclosed retained data, not full erasure.
- The photo cleanup order removes gallery references, nulls the primary reference, removes gallery changes, then assets, operations and account metadata. The owner reports the disposable deferred-gallery/commit checks passed. Physical Storage bytes and actual Auth/Storage API erasure remain separate integration work.
- Auth remains a soft-deleted UUID tombstone because conversations/messages/history use restrictive foreign keys. Existing immutable messages/reports/audits are retained, not silently cascaded or broadly deleted.

See the PostgreSQL [SECURITY DEFINER guidance](https://www.postgresql.org/docs/17/sql-createfunction.html), [RLS semantics](https://www.postgresql.org/docs/17/ddl-rowsecurity.html), pinned [GoTrue session fields](https://github.com/supabase/auth/blob/v2.197.0/internal/models/sessions.go) and PostgREST [schema-cache notifications](https://docs.postgrest.org/en/stable/references/schema_cache.html).

## Existing-account and Dev Mode impact

Installation itself contains no enrollment, deletion, anonymization, fixture cleanup, beta initialization or publication. It should not rewrite either manual account or any of the four scenario users, their photos/messages/reports/blocks. It changes shared function/policy/trigger behavior, so byte-for-byte data preservation and ordinary application access must nevertheless be checked during a later authorized installation. Unconfirmed/banned accounts acquire an additional own-profile/preferences/legal-record restriction; their assisted rights handling remains a public-Beta blocker.

The four scenario accounts are explicitly excluded from ordinary deletion requests by their existing scope/baseline provenance. Their ordinary confirmed-user UI operations should remain valid. The two manual Linux accounts are not hardcoded as protected in the application feature: do not press Delete Account on either; use only a separately approved disposable account.

**Migration accounting must remain truthful.** A normal recorded installation creates ledger entry `20261022010000 / account_privacy`, giving 52 entries. Do not apply unrecorded DDL simply to keep checks reporting 51.

- `scripts/linux-dev/runtime.mjs` now uses the small fixed contract in `scripts/linux-dev/schema.mjs`: exactly the original 51 version/name pairs, or those pairs plus `20261022010000 / account_privacy` with the approved SHA-256. A mutating command can still persist intent and then uncertainty/lock state if its SQL ledger assertion aborts: **do not probe compatibility by running one**.
- `plan`, `show` and `open` do not dispatch SQL. Subject to their normal runtime/state checks, they can still describe/open the existing cohort. Firefox application sessions are not themselves Dev Mode SQL commands.
- Dev Mode's runtime identity remains daemon/container/policy/project/endpoint, not a new schema digest; no scenario record is recreated, re-enrolled or edited. The reviewed ledger extension is checked inside each existing SQL transaction. Original source files retain their baseline byte pins. Historical CLI-split statement arrays are not claimed to be raw-source hashes; their ledger versions/names are compared exactly. For migration 52, the existing installation procedure stores the exact source as one statement-array element: only a one-dimensional, one-element array with lower bound 1 and the approved byte hash is accepted. Unknown, missing, renamed, duplicate, partial or differently recorded entries fail. This code does not install the migration or claim it is already present.
- `linux:fresh:inspect` checks runtime and staged source inputs, **not live SQL/schema correctness**. It may pass after schema changes; that is not migration acceptance.
- The historical `verified_clean` smoke receipt stays historical. Do not overwrite it, claim it proves the new schema, or rerun fresh smoke/verify-clean against the now-populated instance.
- Linux Auth acceptance schema/catalog and migration digests change. Old schema approvals are invalid. That observer also requires zero accounts/fixtures and cannot re-enroll this six-account populated database. Do not waive zero-baseline checks or regenerate an approval from whatever is observed.
- Original source/staged inventories still pin 51 files and remain untouched. For any future restart/rebuild, explicitly review the 52nd source input, hashes, CLI/ledger alignment and any affected approvals first. Do not copy this into the staged project or rerun startup to force consistency.

No private policy/approval/receipt update is performed here. The Dev Mode ledger adaptation is implemented and tested with fakes. Live catalog review is now complete for the supplied snapshot; Dev Mode operation under the installed schema and any later schema-dependent acceptance evidence remain unexecuted.

## Final installation-readiness evidence

The following records the prior readiness review. Its installer GO is superseded by the installation-construction failure and correction below; it is not permission to rerun the saved old shell script.

Reviewed owner report: `/tmp/beyuno-privacy-catalog-review.json`, SHA-256 `55e50fdb21095a13f4e2b2760bf097211d6ed533a705a2b50d60a10ba685fde1`. It is a regular owner-owned file; no report bytes or permissions were changed. Its `catalog_collected_review_required` status is a collection result; this section records the subsequent review.

- PostgreSQL 17.11; database image `postgres:17.11.0.004`, Auth `gotrue:v2.197.0`, Storage `storage-api:v1.82.1`, all identified as running `beyuno-linux-fresh` services. The report records matched runtime receipts. The installation reruns runtime/receipt validation against the current instance rather than trusting this snapshot indefinitely.
- Exactly 51 original version/name pairs, validated against the pinned source inventory; no missing required columns/routines, no existing privacy role/tables/routines/policies/triggers. The candidate hash matches the approved bytes. Counts in the report: 23 relations, 208 columns, 194 routines, 50 user triggers and 118 constraints.
- Required UUID, JSONB, array, text/integer/boolean and timestamp types are compatible. In particular, Auth sessions use UUID identities and a nullable `timestamptz not_after`; refresh-token `user_id` is varchar, matching the migration's text comparison; `photo_gallery_rows(uuid)` returns the expected slot/position/asset UUID table.
- Existing application/photo relations are owned by `postgres`; RLS is enabled and not forced. Auth/Storage retain their native service owners; `postgres` has the required Auth data access and Storage table/trigger privileges. The private helpers have the expected owner, definer/invoker context and closed search paths. Default public-schema function grants to API roles are explicitly revoked/replaced by the candidate before commit; no unexpected global/private default grants were observed.
- All 50 reported user triggers are enabled and all 118 reported constraints validated. The three gallery consistency triggers remain deferred and initially deferred, executing the existing owner-defined guard. Matching/history/lifecycle and native Storage direct-delete protection remain present.
- Production-disabled and uninitialized-beta flags, the validated publication-seal constraint and all five reported API/RLS boundary checks passed. The existing private-photo restrictive policy remains present. No publication or initializer call is part of installation.

No material schema or Dev Mode incompatibility was found. Original source hashes, candidate hash and exact 51/52 ledger acceptance were independently rechecked offline. The existing installation block remains the installation mechanism: one transaction holds the lifecycle gate, checks the current 51 ledger and absence of partial installation, compares server-side before/after data fingerprints, installs the exact source and records its exact source in ledger entry 52 before commit. It does not invoke deletion functions or change scenario records. A timeout/disconnect still requires the uncertain-outcome procedure below.

This is a point-in-time catalog review, not a fresh daemon/session inspection by this agent, a complete function-body baseline comparison, or a live test of the installer wrapper. Quiescence, current runtime checks and post-install verification remain mandatory. Preserve the current six accounts and their data; later deletion testing requires its own disposable account and approval.

Final readiness checks: **140 offline tests passed**, zero failures/skips, using the explicit five-file inventory recorded below. Both documented JavaScript command blocks passed syntax-only parsing; neither was executed. Lint passed with the existing unused-variable warning, whitespace checks passed, and original migration/seed/config pins, candidate hash and supplied report hash remained unchanged. This final review changes only this document and the existing command-source test in `tests/account-privacy.test.mjs`.

## Installation attempt: replacement-string corruption

The owner reports the one attempted installation returned `PRIVACY_INSTALL_NOT_CONFIRMED` / exit 1. Subsequent owner read-only verification found 51 migrations, no migration-52 ledger entry, neither new table, no backend role and no active installer session, with PostgreSQL healthy. This is consistent with no committed installation; it does not independently prove unchanged application data or establish how far SQL executed. No live query, retry or cleanup was performed during this diagnosis.

The saved owner command `/tmp/beyuno-install-p52.sh` was inspected as source only. Its SHA-256 is `c1bf45d9ea23e09517ad2e82399368d8fcb1179930323637b08ab469ce5e7073`. It contains one Node heredoc; its JavaScript body exactly matched the previously reviewed installation block, SHA-256 `fe66d9df4ceb45ddfb08484bb2cef3b4aab3a3a0f544cd03859d88e3450bd957`. No saved artifact or report was edited.

The concrete defect is the second `String.replace()` call. Its replacement argument was a string containing `post`, which itself contains the SQL-quoted full candidate for the ledger. JavaScript interprets replacement patterns even inside this SQL text: `$$` becomes one dollar, and `$'` inserts the unmatched input suffix. The candidate contains both dollar-quoted function bodies and regex endings followed by SQL quotes. Consequently the old builder changes dollar quoting and destroys quote escaping within the ledger source literal. Offline reproduction confirms the generated INSERT does not contain the exact approved source literal; merely parsing the JavaScript did not catch this semantic defect. The resulting SQL is expected to fail parsing; even if a changed input happened to remain parseable, it would not record the approved migration bytes.

The old catch discarded the original error and stderr, so the first historical failure/SQLSTATE cannot be recovered from this artifact alone. A precondition, runtime, data-snapshot permission or timeout failure could have occurred earlier. The reproducible SQL corruption in the exact attempted source is the strongest source-supported explanation, consistent with transactional rollback and the owner's object/ledger observations. The fixed output-marker check is reached only after `psql`; it does not explain absence of committed objects by itself.

Minimal correction: both SQL insertions now use replacement callbacks, so dollar sequences are inserted literally. Before dispatch, the installer requires exactly one occurrence of the byte-preserving quoted source array in the constructed input. It retains the exact candidate hash, all existing pre/post SQL, controlled Docker/psql command and atomic transaction. It also reports only fixed stage/failure identifiers, an attempted/not-reached dispatch indicator and a validated five-character SQLSTATE when available. The child uses verbose errors in captured memory for that code extraction; raw output, SQL, exceptions and personal data are never printed. Exit zero plus an exact final success-marker line remains required. Timeout, signal and missing acknowledgment remain unconfirmed outcomes, with no automatic retry.

The existing focused tests now evaluate the documented JavaScript against fake runtime/subprocess dependencies to capture its SQL input without executing SQL. They assert exact candidate-literal preservation and decoded SHA-256, single commit/marker placement, and sanitized handling of preconditions, timeouts, child failures, SQLSTATE and missing markers. This is offline composition evidence, not PostgreSQL compilation of the installer wrapper. Exact safe next action in the owner terminal is:

```sh
cd /home/developer/Projects/beyuno
node --test --test-name-pattern='documented installer' tests/account-privacy.test.mjs
```

Do not execute `/tmp/beyuno-install-p52.sh` again: it intentionally remains unchanged evidence of the old command. Review the corrected block and diagnosis before any new installation approval. No new installer, approval framework, runtime record or generic diagnostic command was added.

Diagnostic verification: **3 new focused tests passed; 143 tests passed** in the explicit five-file offline inventory, zero failures/skips. Both documented Node blocks parse without execution; the saved old shell script passes shell syntax checking. Lint passed with the same existing unused-variable warning; whitespace checks passed. Original 51 migrations, seed/config, the approved candidate and both saved evidence files retain their verified hashes. Only this document and `tests/account-privacy.test.mjs` changed during this diagnosis. Neither shell syntax checks nor fake subprocess execution establish the first historical server error, original terminal redirection/TTY state, unchanged application data, or successful execution of the corrected SQL on PostgreSQL.

## Live read-only catalog inspection

Historical execution limitation: this agent's process could not inspect Docker directly. The owner subsequently ran the command below and supplied the report reviewed above. No Docker connection or permissions workaround was attempted during this final review. Rerun only if current read-only evidence is needed; this command requires the pre-install 51-entry state.

```sh
cd /home/developer/Projects/beyuno
node scripts/inspect-privacy-schema.mjs --read-only
```

This is a pre-install inspection requiring the existing 51-entry state. It performs the normal owner-terminal/environment check, candidate hash verification, `inspectFresh()` provenance/runtime/operation-state checks and `assertReceipts()` comparison. It obtains only fixed PostgreSQL/Auth/Storage container metadata through Docker's formatted inspect output, requires the reviewed image versions, and uses the enrolled database-container ID and controlled environment for one `BEGIN ... READ ONLY` transaction ending in `ROLLBACK`. Runtime receipts, container identity and service identity are checked again before reporting. No operation lock is acquired, no directories/journals/receipts are written, and no developer scenario or credential file is opened. It never invokes an application, privacy or matching RPC.

The SQL reads only catalogs, migration-version metadata, and the production/beta configuration flags. It verifies PostgreSQL 17, exact 51 version/name inventory, required existing column/routine presence, absence of partial privacy objects, key API-role restrictions, RLS on profiles/preferences/legal acceptances/Storage, the validated production-seal constraint and uninitialized beta. It collects column types/nullability, routine result types, schema/relation/function owners and ACLs, default grants, role memberships, trigger configuration, policies, constraints, extension versions and Auth/Storage schema migration versions. Function/trigger/policy/constraint definitions are hashed rather than printed. It does not select any private account rows, message bodies, photo keys/bytes, session data, moderation evidence, passwords or container environments. Existing runtime inspection may internally process container configuration as before; this command does not expose it. Dev Mode's receipt-based runtime checks are reused; the credential-bearing scenario payload is not opened.

Expected success is `status: catalog_collected_review_required`, `ledger: 51`, `privacyInstalled: false`, and `runtimeReceipts: matched`, plus catalog metadata. Collection alone is not installation GO; the supplied report has now received the review recorded above. Hashes are evidence, not an independently enrolled live-schema baseline or proof against arbitrary catalog drift. The command deliberately refuses an already-52 or partial state; use the post-install verification below for that case. Any failure reports only `PRIVACY_CATALOG_INSPECTION_UNCONFIRMED`; no raw subprocess output is relayed and no automatic retry/recovery occurs.

The reported disposable SQL pass covers all eight categories for this exact hash and the pinned Supabase images, without existing user data. It does not replace the live catalog review, physical object deletion verification or real service/API tests. No disposable or populated-database SQL was run by this implementation task.

Change inventory for this compatibility task: `scripts/linux-dev/runtime.mjs`, new `scripts/linux-dev/schema.mjs`, new `scripts/inspect-privacy-schema.mjs`, new `tests/privacy-schema.test.mjs`, this document, `docs/beyuno-privacy-disposable-validation.md`, and `docs/beyuno-linux-developer-scenario.md`. There is no application, migration, private-state, runtime-policy or Docker configuration change.

Offline verification: **140 tests passed**, zero failures/skips, using the explicit inventory `tests/privacy-schema.test.mjs tests/linux-dev.test.mjs tests/account-privacy.test.mjs tests/privacy-disposable.test.mjs tests/linux-portability.test.mjs`. The 18 new tests cover exact 51/52 states, wrong hash/name/version, missing/duplicate/extra history, preserved scenario identity, read-only SQL and transport ordering, runtime/service changes and sanitized failures. Syntax and whitespace checks passed. Lint passed with the existing `privateClient` unused-variable warning. Original 51 migration byte pins, legal seed/config and candidate SHA-256 remain unchanged. These are offline checks, not execution of the new catalog SQL or the new ledger guard on PostgreSQL.

## Owner-side forward-only procedure — requires owner execution approval

The commands below are corrected instructions, **not commands executed during this task**. The failed command must not be reused. Another execution requires owner review of the construction fix and explicit installation approval. Preconditions at execution:

1. Disposable schema/authorization tests passed and live **read-only** catalog review was separately approved and completed.
2. Owner reviews the Dev Mode exact 51/52 ledger adaptation described above. No mutating Dev Mode compatibility probe is required or authorized; its generated SQL is covered offline, with live execution still unverified. No approval edits are included.
3. No acceptance/deletion/fixture operation or recovery is pending; no unknown client outcome exists. Quiesce manual application/photo requests and browser Auth refresh activity. Keep existing Docker containers running. Do not start photo recovery or matching jobs.
4. Inspect and compare private before/after evidence locally; publish no user rows, credential values, receipt capabilities or inbox links. The installation below computes data fingerprints inside PostgreSQL and prints only a fixed success/failure category.

Initial owner terminal checks (no SQL):

```sh
cd /home/developer/Projects/beyuno
id -nG
npm run linux:fresh:inspect
sha256sum supabase/pending-migrations/20261022010000_account_privacy.sql
node --test tests/privacy-schema.test.mjs tests/account-privacy.test.mjs tests/linux-dev.test.mjs
```

Expect the hash shown above. Docker membership must be effective in **that** shell. Never run the application, npm or this command as root. Do not change permissions or private policy values to pass a check.

The following single-purpose command uses the existing `inspectFresh()` identity and `psqlCommand()` controlled environment, fixed database-container ID and local socket. It injects pre/post checks and a migration ledger entry into the candidate's existing transaction. The ledger stores the exact candidate source, not secrets. It does not select a Supabase URL, use ambient PG credentials, run a CLI download or initialize anything. **This is a future SQL-writing installation command requiring separate owner GO.**

```sh
cd /home/developer/Projects/beyuno
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {inspectFresh} from './scripts/linux-fresh.mjs'
import {rejectOverrides,ROOT} from './scripts/linux-fresh/policy.mjs'
import {assertReceipts} from './scripts/linux-dev/runtime.mjs'
import {sqlLiteral as q} from './scripts/matching-worker-local-db.mjs'
let stage='preconditions',failure='CHECK_REJECTED',sqlDispatch='not_reached',sqlstate=null
try {
  assert.equal(process.platform,'linux'); assert.equal(process.getuid(),1000)
  assert.equal(process.cwd(),ROOT); assert.ok(process.stderr.isTTY)
  rejectOverrides(process.env)
  stage='source_identity'
  const path='supabase/pending-migrations/20261022010000_account_privacy.sql'
  const source=readFileSync(path,'utf8')
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '0f649c0411dbffe457b973e7c3dfa2d1172e8588fe924b3402b89eae4bb81c56')
  stage='runtime_identity'
  const {docker,migrations}=await inspectFresh()
  stage='runtime_receipts'
  assertReceipts(docker.identity)
  stage='sql_construction'
  const expected=migrations.map(m=>`(${q(m.name.slice(0,14))},${q(m.name.slice(15,-4))})`).join(',')
  const pre=String.raw`
DO $pre$ BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>'postgres'
 OR current_setting('role')<>'none' OR current_setting('standard_conforming_strings')<>'on'
 OR current_setting('server_version_num')::int/10000<>17
 THEN RAISE EXCEPTION 'privacy_install_identity_rejected'; END IF;
 IF (SELECT count(*) FROM supabase_migrations.schema_migrations)<>51
 OR EXISTS((SELECT version,name FROM supabase_migrations.schema_migrations EXCEPT VALUES ${expected})
 UNION ALL (VALUES ${expected} EXCEPT SELECT version,name FROM supabase_migrations.schema_migrations))
 THEN RAISE EXCEPTION 'privacy_install_ledger_rejected'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='account_privacy_backend')
 OR to_regclass('private.account_deletions') IS NOT NULL
 OR to_regclass('private.account_deletion_objects') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE (n.nspname='private' AND p.proname LIKE 'privacy_%') OR
 (n.nspname='public' AND p.proname IN('request_my_account_deletion','get_account_deletion_status','export_my_personal_data')))
 THEN RAISE EXCEPTION 'privacy_install_already_present_or_partial'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.operational_boundary WHERE singleton AND NOT production_enabled)
 OR NOT EXISTS(SELECT 1 FROM private.beta_environment WHERE singleton AND NOT clean_initialized AND initialized_at IS NULL)
 THEN RAISE EXCEPTION 'privacy_install_seal_rejected'; END IF;
END $pre$;
CREATE FUNCTION pg_temp.privacy_snapshot() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $snapshot$
DECLARE t record; h text; result jsonb:='{}'; BEGIN
 FOR t IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN('auth','storage','public','private') AND c.relkind IN('r','p')
 AND NOT(n.nspname='private' AND c.relname IN('account_deletions','account_deletion_objects'))
 ORDER BY n.nspname,c.relname LOOP
 EXECUTE format('SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),''[]''::jsonb)::text,''UTF8'')),''hex'') FROM %I.%I t',t.nspname,t.relname) INTO h;
 result:=result||jsonb_build_object(t.nspname||'.'||t.relname,h);
 END LOOP; RETURN result;
END $snapshot$;
CREATE TEMP TABLE privacy_before ON COMMIT DROP AS SELECT pg_temp.privacy_snapshot() AS evidence;
`
  const post=String.raw`
INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
VALUES('20261022010000','account_privacy',ARRAY[${q(source)}]::text[]);
DO $post$ BEGIN
 IF pg_temp.privacy_snapshot() IS DISTINCT FROM (SELECT evidence FROM pg_temp.privacy_before)
 THEN RAISE EXCEPTION 'privacy_install_existing_data_changed'; END IF;
 IF (SELECT count(*) FROM supabase_migrations.schema_migrations)<>52
 OR EXISTS(SELECT 1 FROM private.account_deletions) OR EXISTS(SELECT 1 FROM private.account_deletion_objects)
 THEN RAISE EXCEPTION 'privacy_install_postcondition_rejected'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='account_privacy_backend'
 AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolinherit))
 OR pg_has_role('anon','account_privacy_backend','MEMBER')
 OR pg_has_role('authenticated','account_privacy_backend','MEMBER')
 OR pg_has_role('service_role','account_privacy_backend','MEMBER')
 THEN RAISE EXCEPTION 'privacy_install_role_rejected'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class WHERE oid IN('private.account_deletions'::regclass,'private.account_deletion_objects'::regclass) AND NOT relrowsecurity)
 OR has_table_privilege('authenticated','private.account_deletions','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('anon','private.account_deletion_objects','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'privacy_install_rls_rejected'; END IF;
 IF NOT has_function_privilege('authenticated','public.export_my_personal_data()','EXECUTE')
 OR has_function_privilege('anon','public.export_my_personal_data()','EXECUTE')
 OR has_function_privilege('anon','public.request_my_account_deletion(text,text)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.request_my_account_deletion(text,text)','EXECUTE')
 OR NOT has_function_privilege('anon','public.get_account_deletion_status(text)','EXECUTE')
 THEN RAISE EXCEPTION 'privacy_install_rpc_grants_rejected'; END IF;
 IF has_function_privilege('authenticated','private.privacy_job(uuid)','EXECUTE')
 OR has_function_privilege('service_role','private.privacy_finish_operational(uuid)','EXECUTE')
 OR NOT has_function_privilege('account_privacy_backend','private.privacy_finish_operational(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'privacy_install_worker_grants_rejected'; END IF;
END $post$;
`
  const gate='select pg_advisory_xact_lock(2101,1);'
  assert.equal(source.split(gate).length,2); assert.match(source,/\ncommit;\s*$/)
  const input=source.replace(gate,()=>gate+'\n'+pre).replace(/\ncommit;\s*$/,()=>
    '\n'+post+'\ncommit;\nselect \'privacy_migration_install_verified\';\n')
  assert.equal(input.split(`ARRAY[${q(source)}]::text[]`).length,2,'ledger_source_not_preserved')
  stage='command_prepare'
  const command=docker.psqlCommand('beyuno_privacy_migration_install')
  stage='sql_execution';sqlDispatch='attempted'
  const result=spawnSync(command.file,[...command.args,'-v','VERBOSITY=verbose'],{
    cwd:command.cwd,env:command.env,input,encoding:'utf8',timeout:120000,
    maxBuffer:1024*1024,stdio:['pipe','pipe','pipe'],
  })
  sqlstate=String(result.stderr??'').match(/(?:ERROR|FATAL):\s+([A-Z0-9]{5}):/)?.[1]??null
  if(result.error||result.signal||result.status!==0) {
    failure=result.error?.code==='ETIMEDOUT'?'CHILD_TIMEOUT':result.error?'CHILD_LAUNCH_FAILED':result.signal?'CHILD_INTERRUPTED':'COMMAND_OR_SQL_FAILED'
    throw Error('unconfirmed')
  }
  stage='commit_acknowledgment';failure='COMMIT_ACKNOWLEDGMENT_MISSING'
  assert.equal(String(result.stdout??'').trim().split(/\r?\n/).at(-1),'privacy_migration_install_verified')
  console.log(JSON.stringify({code:'PRIVACY_MIGRATION_INSTALLED',ledger:52,existingData:'unchanged',deletionRequests:0}))
} catch {
  console.error(JSON.stringify({code:'PRIVACY_INSTALL_NOT_CONFIRMED',stage,failure,sql_dispatch:sqlDispatch,sqlstate,action:'stop_preserve_evidence_and_obtain_read_only_verification'}))
  process.exitCode=1
}
NODE
```

The candidate DDL is not made generally idempotent: a duplicate/partial installation must stop. Never add `IF NOT EXISTS`, drop objects, remove the ledger entry or automatically retry to get past it. Data fingerprints protect this installation transaction only; they are not a replacement for ownership/authorization tests or a backup.

## Verification and failure handling after a separately authorized attempt

A zero-exit command plus the fixed success output means the transaction acknowledged commit after data comparison and ledger/grant checks. It does not prove all runtime paths work. Independently review the now-52-entry ledger, exact stored source/hash, new object owners/SECURITY DEFINER/search_path/function ACLs, NOLOGIN membership, both tables' RLS, all three restrictive policies and six new trigger instances. Verify retained existing policies/triggers/seals and unchanged before/after records. No calls to deletion/export are needed to inspect this metadata.

After a successful installation acknowledgment, run this metadata-only verification in the same normal owner terminal. It wraps the existing post-install queries in the same verified connection and also checks the exact ledger contract used by Dev Mode. It does not invoke Dev Mode, open its private scenario record, or create locks/receipts. Do not substitute a different daemon/container or display personal rows:

```sh
cd /home/developer/Projects/beyuno
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {inspectFresh} from './scripts/linux-fresh.mjs'
import {rejectOverrides,ROOT} from './scripts/linux-fresh/policy.mjs'
import {assertReceipts} from './scripts/linux-dev/runtime.mjs'
import {migrationLedgerSql} from './scripts/linux-dev/schema.mjs'
try {
  assert.equal(process.platform,'linux');assert.equal(process.getuid(),1000)
  assert.equal(process.cwd(),ROOT);assert.ok(process.stderr.isTTY)
  rejectOverrides(process.env)
  const before=await inspectFresh();assertReceipts(before.docker.identity)
  const input=String.raw`
BEGIN READ ONLY;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
SET LOCAL transaction_timeout='25s';
DO $identity$ BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>'postgres'
 OR current_setting('role')<>'none' OR current_setting('transaction_read_only')<>'on'
 OR current_setting('server_version_num')::int/10000<>17
 OR (SELECT count(*) FROM supabase_migrations.schema_migrations)<>52
 THEN RAISE EXCEPTION 'privacy_postinstall_identity_or_ledger_rejected'; END IF;
END $identity$;
${migrationLedgerSql(before.migrations)}
SELECT version,name,encode(sha256(convert_to(statements[1],'UTF8')),'hex') AS source_sha256
FROM supabase_migrations.schema_migrations WHERE version='20261022010000';
SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls,rolinherit,
 pg_has_role('postgres','account_privacy_backend','SET') AS owner_can_set,
 pg_has_role('anon','account_privacy_backend','MEMBER') AS anon_member,
 pg_has_role('authenticated','account_privacy_backend','MEMBER') AS authenticated_member,
 pg_has_role('service_role','account_privacy_backend','MEMBER') AS service_member
FROM pg_roles WHERE rolname='account_privacy_backend';
SELECT n.nspname,p.proname,p.prosecdef,r.rolname AS owner,p.proconfig,p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner
WHERE (n.nspname='private' AND (p.proname LIKE 'privacy_%' OR p.proname='matching_verified_user'))
OR (n.nspname='public' AND p.proname IN('request_my_account_deletion','get_account_deletion_status','export_my_personal_data'))
ORDER BY 1,2;
SELECT oid::regclass,relrowsecurity,relforcerowsecurity,relacl
FROM pg_class WHERE oid IN('private.account_deletions'::regclass,'private.account_deletion_objects'::regclass);
SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
FROM pg_policies WHERE policyname IN('privacy_profile_access','privacy_preferences_access','privacy_legal_access');
SELECT tgrelid::regclass,tgname,tgenabled FROM pg_trigger
WHERE NOT tgisinternal AND tgname IN('privacy_write_fence','account_privacy_storage_fence','account_privacy_state_fence');
SELECT (SELECT count(*) FROM private.account_deletions) AS requests,
       (SELECT count(*) FROM private.account_deletion_objects) AS objects;
SELECT production_enabled FROM private.operational_boundary WHERE singleton;
SELECT clean_initialized,initialized_at FROM private.beta_environment WHERE singleton;
SELECT conname,convalidated,pg_get_expr(conbin,conrelid)
FROM pg_constraint WHERE conrelid='private.operational_boundary'::regclass AND contype='c';
SELECT pid,backend_start,xact_start,state,wait_event_type,wait_event
FROM pg_stat_activity WHERE datname=current_database()
AND application_name='beyuno_privacy_migration_install';
ROLLBACK;
`
  const command=before.docker.psqlCommand('beyuno_privacy_migration_verify')
  const result=spawnSync(command.file,command.args,{
    cwd:command.cwd,env:command.env,input,encoding:'utf8',timeout:30000,
    maxBuffer:1024*1024,stdio:['pipe','pipe','pipe'],
  })
  assert.ok(!result.error&&result.status===0,'verification_unconfirmed')
  const after=await inspectFresh();assertReceipts(after.docker.identity)
  assert.deepEqual(after.docker.identity,before.docker.identity)
  console.log(JSON.stringify({code:'PRIVACY_POSTINSTALL_METADATA_COLLECTED',ledger:52,reviewRequired:true}))
  process.stdout.write(result.stdout) // Only the fixed catalog/count queries above.
} catch {
  console.error(JSON.stringify({code:'PRIVACY_POSTINSTALL_UNCONFIRMED',action:'stop_preserve_evidence'}))
  process.exitCode=1
}
NODE
```

Expected: one exact-hash ledger entry, an unprivileged NOLOGIN/NOINHERIT backend role with owner SET capability and no API-role memberships, owner `postgres`, all eleven routines SECURITY DEFINER/empty search path, restricted explicit grants, both private tables with RLS and owner-only ACLs, three restrictive policies, **six** enabled new trigger instances (four write fences plus Storage/state), empty new tables, unchanged false/uninitialized seals and no remaining installer session. The verification output is metadata to review, not proof of functional deletion. Do not print full stored migration statements or any user tokens. PostgREST's API schema cache must expose the three public RPC signatures after its notification; do not call the request function merely to test availability. Review API metadata separately, then test export only as a separately approved disposable user.

On error, timeout, interruption or missing commit marker: stop all further mutating operations. Client exit alone does not prove rollback. A later separately authorized read-only connection must check migration ledger row/hash, role and object presence/definitions, account-data preservation and `pg_stat_activity` for application name `beyuno_privacy_migration_install` (inspect metadata, not query text). Absent ledger with new objects, ledger with wrong hash, partial object sets or an active installer session is unresolved: do not retry, delete state, reset, terminate sessions automatically or apply a down migration. Resolve by an owner-reviewed forward correction only after outcome is established. If no ledger/objects exist and no installer session remains, separately verify existing data/schema before considering a new approval.

The post-install verifier intentionally expects a complete 52-entry installation; failure is not a rollback result. Do not use the pre-install `inspect-privacy-schema.mjs` command to decide an uncertain outcome, because it intentionally rejects an installed/partial privacy state. Preserve terminal output and the existing catalog report. Establish whether the original installer session has ended before any retry or forward correction. The transaction's temporary data fingerprints are not durable recovery evidence after session exit, and no post-failure command should claim an independent before/after data comparison from the old catalog-only report.

## Test evidence and first deletion limitations

- Focused privacy tests now cover the additional source contracts; no database compiler/permission test is implied. See final recorded results below.
- Original 51 migration names and byte hashes, legal seed and config match their existing pinned inputs. Original publication controls and Windows harness were not changed.
- No live Auth/Storage/RLS/trigger behavior, physical version layout, session timing, photo asynchronous races or PostgREST cache reload was verified here.
- The first deletion must use one newly approved disposable account, never either manual account or a scenario fixture. Account creation, photos/messages, deletion request, Auth/Storage worker and subsequent read-only verification each need their explicit approved scope. The worker stays an explicit command, not a browser-triggered privileged endpoint.
- Full erasure remains `retention_review`, not completed erasure. Legal retention/redaction, assisted rights handling, private copies/logs/backups and production operations remain public-Beta blockers regardless of whether this local migration eventually passes installation review.

Historical initial-review offline results (superseded by the later compatibility/final-review evidence above):

- `node --test tests/account-privacy.test.mjs tests/linux-dev.test.mjs tests/linux-portability.test.mjs`: **66 passed**, zero failures/skips (36 privacy, 24 Dev Mode, six portability).
- `npm run lint`: zero errors, one pre-existing unused `privateClient` warning.
- JavaScript syntax check for the test and documented one-off installation command: passed, without running that command.
- `git diff --check`: passed.
- `verifiedMigrations()` / `verifiedInputs()`: all original 51 hashes, legal seed and source config verified unchanged.
- Actual PostgreSQL parser/compiler, disposable DB and live SQL tests: **not run / unavailable**. Browser/build checks are not rerun because this review changes SQL, tests and documentation only; previous Phase 6 build/browser results remain historical evidence.

Initial review change inventory: the candidate SQL, `tests/account-privacy.test.mjs`, this new review document, and a superseding-review link in `docs/beyuno-privacy-account-deletion.md`. Final readiness review changes only this document and its existing instruction-source test; the validated migration and all application/Dev Mode/runtime code remain unchanged.

## Disclosure notice migration 53 — prepared, NOT installed by this work

Candidate: `supabase/pending-migrations/20261022020000_disclosure_photo_notice.sql`.
SHA-256: `3b1c79d2d780affe911e3d901b56ee282323e4508c264bd30a520e58cc13c31c`.
The original 51 and approved privacy migration 52 are unchanged. Dev Mode now
accepts exactly the original 51, those plus pinned 52, or those plus pinned 52
and pinned 53. Unknown/missing/duplicated/reordered ledger entries and incorrect
52/53 source hashes fail closed. No scenario identity, private journal, runtime
receipt or acceptance approval is rewritten. This change does not assert that
53 is already installed. The earlier 51-only catalog probe and the migration-52
installer above must **not** be used to install or verify 53.

### First gate: owner-executed isolated upgrade validation

No Docker or PostgreSQL execution was performed by the assistant. The existing
P52 disposable validator has an explicit extension; its default `--run` behavior
still validates only 52. After reviewing the changes, in a normal owner terminal:

```sh
cd /home/developer/Projects/beyuno
node scripts/validate-privacy-disposable.mjs --run --notice53
```

This is a **disposable SQL-writing command**, not a live-project installer or a
read-only probe. It uses the existing unique `beyuno-p52-<nonce>` resources,
private internal network, tmpfs database, no host ports or volumes, locally cached
PostgreSQL 17.11.0.004 / Auth v2.197.0 / Storage v1.82.1 images, and exact-resource
identity-before-dispatch and cleanup checks. It neither exports live data nor
connects to the existing project's database. It runs all eight existing P52
categories first, then creates additional disposable active/revoked v1 identities
and an unused v1 token, runs the same upgrade construction as installation, and
checks v1 evidence/cutoff/eligibility preservation, retained privacy evidence,
revocation, old-token rejection, and explicit fresh-v2 enrollment/reuse rejection.
Only the disposable fixture preparation/tests mint notice tokens.

Require `disposable_sql_passed`, eight `P52_PASS_...` categories, and these four
`notice53.tests` categories, followed by `cleanup: verified_removed`:

- `P53_PASS_V1_CONSENT_AND_CUTOFF_PRESERVED`
- `P53_PASS_PRIVACY_AND_PHOTO_BOUNDARIES`
- `P53_PASS_OLD_TOKEN_REJECTED`
- `P53_PASS_FRESH_V2_ENROLLMENT`

The record retains the exact 53 candidate hash. Failures stop installation;
retain its private run record and review the reported stage. Do not automatically
retry or broaden cleanup. This validates SQL/RPC boundaries with simulated JWT
claims; it does not test Firefox, live Auth requests, actual photo bytes, or a
complete real matched-conversation photo lifecycle.

### Second gate: separately approved local installation

**NO-GO until the owner-run 53 disposable upgrade above passes and its record is
reviewed.** No installation command has been executed. After a separate owner GO:

```sh
cd /home/developer/Projects/beyuno
sha256sum supabase/pending-migrations/20261022020000_disclosure_photo_notice.sql
npm run linux:fresh:inspect
node scripts/disclosure-notice/install.mjs --install
node scripts/disclosure-notice/install.mjs --verify-read-only
```

Use the normal UID-1000 Linux owner terminal, effective Docker group, existing
verified metadata helper and existing runtime approvals. Do not run npm/Node as
root. Stop manual browser/Dev Mode/photo activity during installation; do not
restart services or perform recovery. An overlapping operation may cause a bounded advisory-lock failure or a
serialization failure: stop and investigate rather than extending permissions
or automatically retrying. Do not run other administrative schema changes.
There is no general SQL/URL/container argument or production activation option.

This is the previous installer pattern adapted specifically to 53. Before SQL,
it uses `inspectFresh()` and the existing receipt checks against the fixed local
project/container/daemon. It pins the candidate and uses the verified historical
migration bytes. Inside one transaction it requires PostgreSQL 17 / postgres owner
context, the exact approved 52 ledger, exact original v1 bodies for all four
functions, SQL language, owner, security modes, empty search paths and owner-only
ACLs, and disabled publication/uninitialized beta. Unknown or partial states stop.

The execution wrapper sets SERIALIZABLE isolation at BEGIN, before any phase
marker, query or advisory gate. Its two fingerprints use the same MVCC snapshot
and still see the transaction's own writes. It does not need Auth/Storage write
privileges or all-table SHARE locks. Unrelated concurrent commits are not
misattributed to this migration; service activity is not globally frozen. The
candidate's 5-second lock / 15-second statement / 20-second idle transaction
limits remain. Serialization errors stop the entire attempt without automatic
retry. Fingerprints cover **every existing table in those
four schemas, including both populated deletion ledgers**, and all routines'
catalog properties (only the four intended bodies may differ). Fingerprints and
personal rows never leave SQL. The entire candidate source and the 53 ledger
entry commit together, after preservation, exact new-function/ACL checks and
exact ledger checks. Literal-safe callback insertion preserves the ledger source.
The sole success acknowledgment is `NOTICE53_INSTALLED` with ledger 53 and
`existingData: unchanged_in_install_transaction`. It is not an erasure claim or
proof of unrelated historical before/after preservation.

The separate `--verify-read-only` command uses a read-only transaction and checks
exact stored migration source hashes, all four v2 bodies/security settings/ACLs,
PostgreSQL identity and both seals. It does **not** mint tokens, enroll users,
invoke Dev Mode, acquire acceptance locks or write records. Expect
`NOTICE53_READONLY_VERIFIED`. This check verifies a completed installation; it
cannot independently reconstruct the install transaction's preservation evidence.

### Uncertain completion: stop, never automatically retry

Any nonzero exit, signal, timeout, lost connection or missing success marker is
`NOTICE53_NOT_CONFIRMED`. A client exit does not prove server rollback. Preserve
output and existing receipts; do not run Dev Mode mutations, reset, remove ledger
entries, downgrade, or automatically reapply. In the existing verified owner SQL
connection, use **read-only** catalog inspection to establish:

- No active `beyuno_notice53_install` session (inspect only application name/state;
  do not display query text).
- Exactly approved ledger 52 plus original v1 functions, or exactly approved 53
  plus exact v2 functions. Mixed states require investigation.
- Unchanged production seals. A successful read-only 53 verifier establishes the
  completed schema state, not a lost preservation acknowledgment.

If 52 remains and no installer session exists, another attempt still needs owner
review. If 53 exists, do not reinstall. If there is an active transaction, wait
for owner-directed diagnosis; do not automatically cancel or recover it.

### Consent and deployment effects

No existing v1 consent row, revision, timestamp, event or receipt is rewritten.
Valid v1 consent remains valid for the unchanged identity-disclosure policy;
revoked users remain revoked. Existing users are not labeled as accepting v2.
New enrollment/reenrollment uses the current exact v2 notice with a fresh owned
token and affirmative choice; unused v1 tokens/in-flight v1 submissions must
reload. Existing photo approvals remain bound to the same enrollment/gallery
revisions; there is no new photo grant or weakening of privacy deletion fences.
Refresh the v2 frontend after installation; do not disable its exact-notice check.
Source-digest-bound acceptance approvals may become stale and must never be
silently rewritten. Neither this installer nor Dev Mode's ledger recognition
requires re-enrolling the synthetic scenario or replaying acceptance tests.

Preparation verification (offline, 2026-10-22): 231 focused tests passed, no
failures/skips, across privacy schema/Dev Mode, upgrade construction, disposable
isolation/cleanup, disclosure enrollment, privacy worker and peer-photo fakes.
JavaScript syntax checks and `git diff --check` passed. Lint passed with its
pre-existing `tests/rpc-security-test.mjs` unused `privateClient` warning.
Historical 51/config/legal-seed pins and both candidate hashes were verified.
No PostgreSQL compilation or disposable SQL results for 53 are claimed here.

### Historical migration-53 disposable 42501 investigation (2026-10-22)

The following records the diagnostic-only iteration. The confirmed cause and
current SERIALIZABLE correction are documented immediately after this section;
the old all-table lock loop is no longer generated.

The owner reported failure at `notice53-upgrade-and-preservation`, SQLSTATE
42501, with disposable cleanup verified. This broad stage alone does not identify
an individual SQL statement. The wrapper previously recognized only named P0001
assertions, so native permission errors lost their operation boundary.

Source evidence points most strongly to the wrapper's sorted `LOCK TABLE ... IN
SHARE MODE` loop, not to a missing enrollment grant or a demonstrated candidate
migration defect. The validator explicitly connects as the non-superuser
`postgres` with no active role; each SQL dispatch rechecks that identity. Auth and
Storage migrations were run by their respective service owners. Earlier successful
snapshots prove reads, not SHARE-lock permission: PostgreSQL 17 requires MAINTAIN,
UPDATE, DELETE or TRUNCATE for this mode; SELECT alone allows only ACCESS SHARE.
See https://www.postgresql.org/docs/17/sql-lock.html . The exact failing relation
and effective privileges were not captured, so this remains a hypothesis pending
the narrow diagnostic below. Do not grant privileges or elevate the execution role
on that hypothesis.

The existing wrapper now emits fixed `P53_OP_...` phase markers for advisory gate,
preconditions, write-exclusion locks, snapshot definition/evaluation, candidate
functions, postconditions, ledger insertion/verification and commit. Within the
lock loop, a native insufficient-privilege exception is rethrown with the original
42501 SQLSTATE, `P53_TABLE_LOCK_PERMISSION` and only a fixed schema category.
No table name, row content, SQL text, native exception or credential is relayed.
The disposable runner records the last reached marker as `notice53Operation`;
that marker means reached, not passed or committed. A recognized lock denial adds
`notice53Failure: P53_TABLE_LOCK_PERMISSION` and `notice53Schema: P53_SCHEMA_AUTH`
(or STORAGE/PUBLIC/PRIVATE). Unknown errors remain unidentified with a known
phase when available. Original P52 diagnostics and exact-resource cleanup remain.

No lock is skipped or weakened; no grant, role switch, RLS bypass or candidate
change was introduced. Thus this is diagnostic preparation, **not a claim that
42501 is repaired**. The candidate and migrations 1–52 retain their pinned bytes.
The old run record was not accessed, changed or cleaned up by the assistant.

After owner review, another **fresh disposable diagnostic run** is needed because
the previous resources were removed. Use only the existing command:

```sh
cd /home/developer/Projects/beyuno
node scripts/validate-privacy-disposable.mjs --run --notice53
```

If it reports `P53_OP_TABLE_WRITE_EXCLUSION_LOCKS` and
`P53_TABLE_LOCK_PERMISSION`, the exact failing operation is established and a
narrow preservation-lock/execution design correction needs review before another
attempt. If a different phase is reported, investigate that operation instead.
Do not treat a failure before candidate DDL as proof that fixture preparation did
not write: disposable fixtures already committed in prior stages. Nothing in this
report establishes unchanged live data through observation; the live database
was not accessed. Installation on the existing project remains **NO-GO**.

Offline diagnostic verification: 92 focused tests passed (upgrade construction,
phase/42501 parsing and sanitization, disposable isolation/cleanup, strict ledger
and fake runtime contracts). Syntax and diff checks passed; lint retains only its
pre-existing unused `privateClient` warning. These are not PostgreSQL results.


### Confirmed Auth lock denial: minimal transaction correction

The owner subsequently confirmed `P53_TABLE_LOCK_PERMISSION`,
`P53_OP_TABLE_WRITE_EXCLUSION_LOCKS`, `P53_SCHEMA_AUTH`, SQLSTATE 42501, with
`cleanup: verified_removed`. This establishes that the **upgrade wrapper's SHARE
lock on an Auth table** was rejected. It is not a demonstrated defect in the
candidate's four function replacements. The non-superuser `postgres` migration
owner can read the tables and replace its own functions, but the rejected table
lock demands additional privileges. Granting broad Auth permissions, switching
the whole migration to the bootstrap superuser, or skipping failed locks would
be inappropriate.

The corrected wrapper uses `BEGIN ISOLATION LEVEL SERIALIZABLE` before **any**
query (including diagnostic SELECTs and the advisory gate), and explicitly checks
`transaction_isolation` in its preconditions. No all-table lock loop is generated.
Normal snapshot reads require only existing SELECT access. PostgreSQL provides a
stable MVCC snapshot while still exposing the transaction's own inserts, updates
and deletes to later statements. Thus a change made by this installation to an
existing row still changes the post-fingerprint or causes a serialization error;
unrelated concurrent commits do not create a false preservation failure. See
https://www.postgresql.org/docs/17/transaction-iso.html .

This is consistent preservation evidence **within this installation transaction**,
not proof that other sessions made no changes during the same wall-clock period,
and not a global serializability claim about services using other isolation
levels. Keep manual activity quiet and do not perform concurrent administrative
DDL or grants. Unlike the old write-exclusion loop, routine Auth activity need
not have its table writes blocked by this installer. Read access is not expanded:
any actual read-permission failure still aborts; RLS, roles and grants are unchanged.

The fixed source pin, source-to-ledger literal preservation, exact 52/53 ledgers,
advisory gate, PostgreSQL/runtime identities, v1/v2 bodies, ownership/ACL checks,
publication seals, full table/routine fingerprints and single atomic commit are
retained. The on-disk candidate and migrations 1–52 are unchanged. Both the
existing disposable runner and local installer already consume `upgradeSql()`,
so the correction is shared and does not depend on disposable-only privileges.
Parsing of the previous lock marker is retained solely for historical diagnostics.

A serialization error (40001), timeout, disconnect or missing acknowledgment
means stop and use the existing read-only reconciliation procedure. There is no
automatic retry or isolation downgrade. No claim of rollback follows merely from
client exit. An independent verification after installation still cannot recover
lost before/after evidence from an unacknowledged attempt.

Offline verification for this correction: 93 focused tests passed, zero failures
or skips; JavaScript syntax, lint and diff checks passed (same historical unused
`privateClient` warning). Historical/config/legal-seed pins and both pending
migration hashes were verified. No Docker, SQL or live operations were executed.
These tests establish construction/gates/fake transport contracts, not actual
PostgreSQL upgrade execution.

**One final owner-executed isolated run is required after reviewing this change:**

```sh
cd /home/developer/Projects/beyuno
node scripts/validate-privacy-disposable.mjs --run --notice53
```

Require all eight P52 and four P53 categories, `disposable_sql_passed`, the exact
notice53 candidate hash and `cleanup: verified_removed`. Review that result
before separately authorizing installation. Live installation remains NO-GO until
that evidence passes; do not run `--install` as part of this validation.
