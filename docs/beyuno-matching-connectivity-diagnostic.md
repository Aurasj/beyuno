# Matching connectivity: corrected single-attempt procedure

Local preparation only. A new owner authorization is required for the full
bounded hosted session; nothing in this document performs or authorizes it.
Target: Supabase `exampleprojectrefabc`, matching only. No Netlify operation.

## What failed and what is unchanged

The previous ad hoc client wrapped fetch, body parsing and assertions in one
catch. It logged only `HTTP_CHECK_UNCERTAIN`, losing status, request ID and error
stage. Its 10-second deadline and recorded batch duration (11.535 seconds for
health plus denial) are consistent with a timeout, not proof of one. No denial
HTTP status, exception name or gateway request ID was retained. There is no
evidence of an authentication bypass or a database/grant failure. No database
probe was attempted. Local logs cannot establish the provider's internal cause.

The reviewed handler rejects missing bearer authentication before database
credential loading, body reading or connection. Keep this denial gate: failure
to observe it does not justify skipping it. The corrected client distinguishes
DNS, transport, TLS, timeout, response-body, JSON and contract errors. It retains
bounded status/content-type/UUID request-ID/elapsed metadata, never raw response
bodies, exception messages, headers, credentials or nonce values. Every request
has one fixed 20-second deadline (the already reviewed authenticated and
restoration bound), 16 KiB response cap, redirects forbidden and zero retries.

Both deployment payloads and all six supplied source/dependency files are
byte-for-byte identical to parent manifest
`4ba87591421f152c2ed966bbcea04878bf22bc11fa5938ac3cab7f90193d09d0`.
No handler/auth/SQL/TLS/grant/role or production-release change is proposed.
All fifteen identity assertions, ledger 56, SCRAM, CA/SNI, read-only transaction,
SET LOCAL ROLE and ROLLBACK remain required. The parent owner-probe is retained
for its hash/file validators and offline tests; use ONLY the new check runner
for this newly authorized session, not the parent's old probe CLI.

## Exact sequence, only after separate owner approval

Use the new candidate's absolute directory as `CANDIDATE` and its actual
manifest SHA-256 as `PIN`; these are public artifact identifiers, not secrets.

1. Verify manifest and every artifact/source-input hash. Freshly verify exact
   project, Free/healthy database, corrected Auth gate, exact unchanged ledger56,
   four restricted memberships, empty preservation counts and disabled seals.
   Run only the unchanged approved read-only Cloud preflight. Check installed
   CLI help before the name-only secret inventory, capturing values privately.
   Require seven names absent, no activation secrets and accepted disabled IDs,
   source hashes, JWT contracts and peer handlers. Do not infer source from a
   fixed old version; secret changes can refresh version counters.
2. Generate controls ONCE, only with explicit renewed owner authorization:

   ```sh
   node "$CANDIDATE/owner-controls.mjs" --owner-approved-local-controls "$PIN"
   ```

   It refuses overwrite of the NEW private path
   `/home/developer/.beyuno-credentials/matching-edge-readiness-diagnostic-20261111.json`.
   Owner directory0700/file0600, 20-minute lifetime. Do not regenerate controls,
   reset receipts, reuse expired nonce values or touch the old session files.
   Owner manually enters only the existing seven reviewed keys in Dashboard;
   never send values in chat. Recheck validity and all seven names before deploy.
3. After secret entry settles, obtain fresh accepted disabled metadata and derive
   the next version. Deploy only unchanged `requests/deploy-matching-readiness.json`
   ONCE. Verify exact ID, expected next version, ACTIVE, JWT contract and exact
   runtime source contents; business dispatch stays compiled-disabled. Peers
   must remain unchanged.
4. Execute sequentially, stopping at first nonzero exit or non-verified result:

   ```sh
   node "$CANDIDATE/matching-session-check.mjs" --owner-approved-one-check "$PIN" health
   node "$CANDIDATE/matching-session-check.mjs" --owner-approved-one-check "$PIN" unauthenticated_readiness
   node "$CANDIDATE/matching-session-check.mjs" --owner-approved-one-check "$PIN" disabled_dispatch
   node "$CANDIDATE/matching-session-check.mjs" --owner-approved-one-check "$PIN" authenticated_readiness
   ```

   Required responses: 200 `EDGE_HANDLER_READY` (matching, compiled_disabled,
   credential_reader:not_called); 403 `EDGE_READINESS_DENIED` (read_only:true,
   business_dispatch:not_reached); 503 `EDGE_DISABLED` (credential_reader:not_called);
   then 200 `EDGE_CONNECTION_READONLY_VERIFIED` with exact restricted matching
   LOGIN/capability, read_only:true and business_dispatch:not_reached. The runner
   records every attempt exclusively BEFORE HTTP. The authenticated request also
   requires all three successful precheck receipts for the same current session.
   Exactly one authenticated request is allowed; no retries on any stage.
5. On success OR a failed check, stop diagnostic requests. Under an explicitly
   approved restoration scope, read current matching identity/version/source.
   Only if it still equals this session's exact readiness deployment, restore
   unchanged `requests/restore-matching-disabled.json` ONCE at fresh version+1.
   Never overwrite an unexpected concurrent source or retry an uncertain deploy.
   Verify accepted disabled artifact SHA-256
   `73cbe1bb100992da56626dbe575f5aedcceddbaf4698d830c6e02f1722706868`
   and exact restored runtime files, same function ID, ACTIVE and JWT contract.
   Then run each distinct restored-state check once:

   ```sh
   node "$CANDIDATE/matching-session-check.mjs" --owner-approved-one-check "$PIN" restored_health
   node "$CANDIDATE/matching-session-check.mjs" --owner-approved-one-check "$PIN" restored_readiness
   node "$CANDIDATE/matching-session-check.mjs" --owner-approved-one-check "$PIN" restored_dispatch
   ```

   Require 200 compiled-disabled health, 503 `EDGE_READINESS_DISABLED`, and503
   `EDGE_DISABLED`, all without credential access/business dispatch. Restoration
   checks need no nonce and remain usable after expiry. Failure/uncertainty means
   STOP and reconcile read-only, not retry or speculative secret deletion.
6. Only after confirmed restoration, owner removes ONLY:
   `BEYUNO_MATCHING_HOST`, `BEYUNO_MATCHING_PORT`, `BEYUNO_MATCHING_USER`,
   `BEYUNO_MATCHING_PASSWORD`, `BEYUNO_MATCHING_CONNECTION_MODE`,
   `BEYUNO_EDGE_MATCHING_READONLY_TOKEN`, `BEYUNO_EDGE_MATCHING_READONLY_EXPIRES_AT`.
   Independently verify absence, accepted disabled source and peers, corrected
   Auth gate, exact ledger/memberships/preservation counts/seals. Retain local
   receipts without passwords or nonce. No migrations, other credentials,
   solver deployment, activation, publication or user creation is authorized.

If uncertainty recurs, the new stage/status/request-ID diagnostics are evidence
for one focused investigation. Never declare hosted database connectivity passed
without the successful authenticated receipt and confirmed restoration/cleanup.
