# Restricted LOGIN assertion diagnostic v2

This is a NEW candidate. Searches found documentation references to the previous
temporary bundle, but not its source/manifest. Its old SHA-256 is not reused.
Preparation is local only; no credential is copied into a bundle. The developer
sources are reviewable; immutable execution bundles belong under the ignored,
owner-owned 0700 `.local/beta-readiness/` directory, with files mode 0600.

Prepare a version once (refuses an existing destination):

```
node scripts/login-diagnostic/prepare.mjs /home/developer/Projects/beyuno/.local/beta-readiness/login-diagnostic-reviewed-20261104
```

Record its NEW manifest SHA-256 outside that bundle for approval. Before executing,
independently verify the manifest hash and every file listed in it. The entry point
also verifies those hashes before reading credentials. Never edit an approved
bundle: prepare a new version and record a new pin instead.

The following command reads an existing owner-private configuration and validates
structure, file ownership/modes, endpoint, CA and override restrictions. It does
not construct a driver client, connect, authenticate, or execute SQL:

```
node ABSOLUTE_BUNDLE/scripts/login-diagnostic/probe.mjs --check-config NEW_MANIFEST_SHA256 beyuno_matching_login
```

After SEPARATE one-shot authentication authorization, first independently verify
the Cloud project, LOGIN inventory/ACLs and exact ledger 56. Then execute ONCE:

```
node ABSOLUTE_BUNDLE/scripts/login-diagnostic/probe.mjs --probe NEW_MANIFEST_SHA256 beyuno_matching_login
```

Only the selected fixed physical LOGIN's existing file under
`/home/developer/.beyuno-credentials/` is used. No admin configuration, connection URI,
caller SQL, password generation, role provisioning or settings changes are exposed.
The other three LOGINs may be selected only when separately authorized. Credentials
must not be copied to Git, logs, browser variables or Netlify in this diagnostic.

The exact fifteen original assertion groups are in identity.mjs, including
CURRENT_USER/SESSION_USER physical names, role-none, PG17, restricted flags,
sole non-inherited capability membership, no application/private EXECUTE rights,
metadata-only ledger grants and database-hop SSL. None is removed. The wire username
has the project suffix; the expected SQL identities do not. pg_stat_ssl describes
the pooler-to-Postgres hop, independently of the Node TLS socket. A failure does not
authorize weakening either TLS requirement or accepting a different SQL identity.

Separate stages cover configuration, DNS/TCP/TLS/authentication, BEGIN, predicates,
full ledger fingerprint, capability fingerprint, SET LOCAL ROLE, role/session
identity, rollback and disconnect. Only fixed BCRED_ASSERT_* failure codes and an
SQLSTATE allowlist leave the process; never raw errors, actual identity values,
grants, queries, endpoints, tokens or credentials. NULL/missing fields fail closed.

Success requires BCRED_CONNECTION_READONLY_VERIFIED, ledger 56. A failed predicate
returns BCRED_DIAGNOSTIC_FAILED with stage identity_and_permissions and its fixed
failed_assertions. Stop after any failure, timeout or uncertainty. Do not retry,
repair grants, rotate credentials, or run the other LOGINs automatically.

Connect is bounded at 5s, queries at 7s, statements at 5s, lock waits at 2s, the
read-only transaction at 10s and disconnect at 5s. ROLLBACK is attempted only after
BEGIN acknowledgment and at most once. Cleanup cannot replace the primary failure.
Read-only catalog/ledger SELECTs and transaction-local ROLE/timeout settings are the
only SQL; there is no business RPC, application write, COMMIT or advisory lock.

This diagnostic is pinned to ledger 56. Complete the four LOGIN checks BEFORE any
future migration installation. Later ledger changes require a separately reviewed
new diagnostic version, never an ignored mismatch or a weakened fingerprint.

The bundle includes cloud-preflight.sql, a NEW independent READ ONLY verifier for
the API-confirmed target project, exact ledger/function fingerprints, role inventory,
metadata grants, preservation/seals and activity. It emits BCRED_READONLY_VERIFIED
at ledger 56 and ROLLBACK; it is not a recovered copy of the old temporary verifier.
