# Matching TLS compatibility — bounded acceptance, not activation

Local qualification reproduces Deno2.1.4 TLSSocket.servername=null and missing
encrypted property after genuine certificate-verified TLS/SCRAM authentication.
Native TLS uses the configured hostname/SNI and CA; the corrected guard requires
immutable strict TLS configuration, an actual TLSSocket, authorized transport
and pg's verified SCRAM server proof. Fifteen SQL assertions remain unchanged.
Loopback wrong-SAN/untrusted-CA connections fail before PostgreSQL startup.
This demonstrates local compatibility defects, not the root cause of the prior
hosted503. The native Deno trust store and packaged pinned CA must remain intact;
no ignore-certificate flag, custom verifier or alternate endpoint is permitted.

pg listens for closure of the pre-upgrade TCP wrapper. Deno closes the real TLS
socket without closing that wrapper. The compatibility bridge forwards only an
observed real TLS close to pg, once. It never infers cleanup from a timer.

## Exact boundary

The subsequent hosted attempt authenticated over TLS/SCRAM and passed all15 SQL
assertions, but failed at capability verification. An actual restricted local
LOGIN reproduces SQLSTATE42501 when to_regprocedure resolves private RPC names
without private-schema USAGE. The corrected verifier resolves exact namespace,
name and argument-type OIDs through readable pg_catalog tables. It retains all
seven RPC signatures, EXECUTE allowlists, ownership, SECURITY DEFINER and empty
search_path requirements. No new schema permission or hosted grant is needed.
Native PostgreSQL17.11 with the exact ledger63 and installed migration schema
passes the complete corrected readiness sequence in Node and Deno2.1.4.
Capability failures expose only fixed query/result_shape/contract sub-stages.
The disposable fixture substitutes a loopback endpoint, local CA and physical
LOGIN for Supavisor routing; hosted Supavisor qualification remains outstanding.

Only beyuno-matching in project exampleprojectrefabc. No other function, Netlify,
SQL write, credential rotation, LOGIN creation, signup, admission or activation.
Both requests keep business/managed dispatch compiled false. Readiness alone is
enabled in readiness-request.json. disabled-request.json is the required return.
The existing reviewed credential-authority approval remains applicable; it does
not cover the three missing service LOGINs or provider/admin credentials.

This package requires installed ledger EXACT63 and full preflight fingerprint
f86db9b45fd464514ab2e17256954cdc122908d5d7d52fe8fc1cd38d12b398a7.
Local migration64 is NOT a prerequisite. If64 is installed, STOP and prepare a
separately reviewed exact64 package; never replace this guard with a range.

## Separately authorized execution

1. Reverify manifest/request/source pins; current Cloud63/fingerprint, original
   ledger records, both legal rows, empty production data and closed Auth,
   registration/runtime/service/schedule gates. Verify existing matching ID,
   JWT contract and exact accepted disabled source. Secret-only version counter
   changes require the same source, identity and JWT, not stale version numbers.
   Preserve all other function hashes and the published Netlify deployment.
2. Reuse only the five existing approved matching connection values. Generate
   ONE fresh20-minute bearer/expiry pair in owner-only0700/0600 files OUTSIDE Git
   and evidence, after authorization. Owner Dashboard enters only the two
   temporary matching READONLY controls; no CLI upload retry, password change or
   activation keys. Independently confirm names, never values/digests. Require
   explicit owner handoff confirmation; do not silently renew expired controls.
3. Deploy pinned readiness-request.json ONCE. Independently download and compare
   its reachable import graph, identity/auth and exact version. Require health200
   compiled_disabled, unauthenticated readiness403 and business POST503.
4. Record an exclusive durable attempt receipt BEFORE the single bearer POST
   /readiness, empty{} body and no Origin. Private bearer stays in process memory,
   never argv/output/evidence. Use the pinned connectivity-http.mjs checker with
   its20-second timeout and no retries. Success requires200
   EDGE_CONNECTION_READONLY_VERIFIED, exact restricted LOGIN/capability, all15
   SQL assertions, exact ledger, capability allowlist, SET LOCAL ROLE, ROLLBACK
   and disconnect. failure_stage/cleanup contain fixed enum values only; retain
   those and request correlation IDs, never provider error objects or settings.
5. The authorization MUST include one return to disabled-request.json even after
   a known503 acceptance failure. Do not strand the readiness payload. After an
   uncertain request, preserve the receipt and make no authenticated retry. If
   the deployed readiness identity/source remains independently established,
   return to the approved disabled payload ONCE; otherwise stop on unknown drift
   and seek bounded reconciliation, without speculative writes or rollback.
6. Independently verify disabled reachable source, JWT, health200 with credential
   reader not_called, readiness503 EDGE_READINESS_DISABLED and business503
   EDGE_DISABLED. Owner removes ONLY BEYUNO_EDGE_MATCHING_READONLY_TOKEN and
   BEYUNO_EDGE_MATCHING_READONLY_EXPIRES_AT in Dashboard. Retain all five existing
   connection keys. Recheck source/auth after expected secret counter refreshes,
   all other functions, Cloud63/closed gates and unchanged Netlify production.

No successful hosted qualification is claimed until that operation passes. On
failure, this remains integrated matching acceptance with a concrete fixed stage,
not permission for an open-ended diagnostic session or broader privileges.
