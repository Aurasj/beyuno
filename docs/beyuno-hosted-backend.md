# Hosted backend: first bounded matching adapter

Source preparation only. Nothing in this change provisions credentials, connects
to Cloud, starts a scheduler, enables registration or changes publication seals.

## Smallest architecture

Keep Netlify for the existing SPA and Supabase Cloud for Auth, private Storage,
RPCs, Realtime and durable worker state. Add one small Linux application host
with Node and HTTPS reverse proxy. Use separate unprivileged OS users/processes
and separate database LOGIN identities for matching, photos, privacy and push.
The existing Node child-process solver and Sharp processor fit a conventional
host; a static site cannot execute these jobs. No Redis, queue service, public
worker-control API or additional database is needed initially.

This avoids a second managed platform per worker, but the owner must provide OS
updates, TLS renewal, secret storage, monitoring and backups. Provider/region/cost
have not been selected. Use an EU region and confirm data-processing terms.
An existing suitable host is preferable; do not buy/provision a server as part of
this source change. Resource limits must be measured before user admission.

| Service | Reuse | Remaining hosted work |
| --- | --- | --- |
| Matching | `matching-daily-runner.mjs`, `matching-backend-adapter.mjs`, bounded solver | This adapter; dedicated LOGIN and trusted CA still need provisioning. Release remains disabled. |
| Photos | `private-photo/service.mjs`, processor, management, Storage and SQL contracts | [Hosted HTTPS adapter](beyuno-hosted-photos.md) now prepared offline; credentials, TLS, proxy routing and real-service verification still need approval. |
| Deletion | `account-privacy/worker.mjs`, durable privacy ledger | [Bounded Cloud adapter](beyuno-hosted-privacy.md) prepared; zero-photo jobs supported in source. Photo-bearing jobs block before mutation pending authoritative provider erasure evidence. |
| Push | `push/worker.mjs`, `deliverOne`, existing database intents/leases | Separate Cloud transport, reviewed production origin/VAPID/contact, secret management and scheduler. Existing loop explicitly requires localhost; do not run it unchanged in production. |
| Safety email | Existing approved outbox | Delivery transport, transactional/security SMTP, retries and operational monitoring; no dating-notification emails. |

## Implemented matching commands

```sh
npm run matching:hosted -- --check
npm run matching:hosted -- --once
```

These commands are **not authorized for execution against Cloud by this change**.
`--check` connects over certificate-verified TLS and uses only catalog reads in a
READ ONLY transaction ending in ROLLBACK. It verifies PostgreSQL 17, exact database,
session identity, TLS, narrow role membership, inability to read/write application
tables or create objects, exact seven worker function capabilities, SECURITY
DEFINER owner/search-path properties and SET ROLE ability. No business RPC runs.
It does not read the private migration ledger; do not grant ledger access to the
worker. An administrator must verify the approved 55-entry ledger and source pins
using the existing read-only Cloud verification procedure before release.

`--once` additionally runs one existing daily iteration with `root:null` and
`release:false`. It never calls publish. It is **potentially mutating**: tick may
finalize due production conversations, recover stale rounds, reconcile history,
prepare/claim/solve/store proposals and record bounded failure categories. Thus
`--once` requires separate owner execution approval even while matching is sealed.
It cannot touch synthetic scoped rounds through a caller-supplied root.

No timer, HTTP listener, public invocation route, local-runtime fallback, initializer,
clock override, cleanup command or automatic retry is installed. Future scheduling
can invoke this same bounded process rather than duplicate the algorithm.

## Runtime and secret configuration

Use a supported Node release >=22.12 with PostgreSQL 17; install from the lockfile
with `npm ci`. `pg` is pinned at 8.23.1. Keep TypeScript installed: the unchanged
solver loads pure TS via `tests/load-ts.mjs`; `npm ci --omit=dev` is insufficient.
Deploy the reviewed checkout including `scripts/`, `src/matching/`, profile and
preference TS dependencies, `tests/load-ts.mjs`, and `package-lock.json`. Solver
identity includes these sources and runtime, so rebuilds may invalidate proposals.
There is no need to serve repository files over HTTP.

Server secret manager or a root-readable service environment file, outside Git:

| Variable | Required value/purpose |
| --- | --- |
| `BEYUNO_MATCHING_HOST` | Exactly `db.exampleprojectrefabc.supabase.co` |
| `BEYUNO_MATCHING_USER` | Exactly `beyuno_matching_login` |
| `BEYUNO_MATCHING_PASSWORD` | Unique generated backend LOGIN password, >=20 characters; never owner/service-role credentials |
| `BEYUNO_MATCHING_CA_FILE` | Absolute path to the Supabase-provided trusted public database CA certificate |

All four are server-only, never `VITE_*`. No `.env` is automatically loaded, no
connection string or host override is accepted. Reject `PG*` environment overrides
and `NODE_TLS_REJECT_UNAUTHORIZED=0`. Never disable certificate verification. Direct
Cloud port 5432 is intentional; host must support the project's direct endpoint
(normally IPv6). An IPv4-only host needs a separately reviewed pooler/IPv4 adapter;
do not substitute another host. Outbound database access only; no ingress port is
needed for this CLI. Use a read-only application checkout, restricted secret mount
and no Docker socket, Supabase owner credential or local-runtime approval files.

## Separate approval gates before first hosted check

1. Review this diff/tests. Select the host, verify its network and PostgreSQL CA.
2. Independently verify target ref, exact 55 ledger entries/source hashes, signup
   closure, uninitialized beta, disabled publication and empty/unconfigured push.
3. Approve and provision **only** the dedicated LOGIN (no schema/table ownership,
   NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS).
   Grant only membership in existing `matching_contract_worker`, with SET TRUE,
   INHERIT FALSE, ADMIN FALSE. Do not grant table access, owner/service roles,
   extra private-function grants or schema CREATE. Verify no other memberships.
   No provisioning SQL is executed or added to the 55 migrations here.
4. Deploy reviewed code as the restricted service user, inject secrets and CA;
   obtain approval to run `--check` once. Expected fixed result:
   `HOSTED_MATCHING_CONNECTION_VERIFIED`, `publication:not_dispatched`.
5. Only after separate approval run `--once`. With current Cloud seals/empty state
   the expected result is `disabled`; this is not evidence of live matching.

Each DB operation uses one client's BEGIN/work/COMMIT, bounded 5s lock, 15s
statement/transaction and 20s client-query budgets; connection timeout is 5s.
There is no driver replay. On uncertain COMMIT or failed ROLLBACK the transport
is poisoned and cannot record a successor operation in that process. CLI failures
log only a fixed code and exit nonzero. They never expose SQL/credentials/graph
data. Do not interpret a missing success response as rollback.

Do not configure automatic restart/retry initially. Any nonzero exit, timeout or
unknown result: stop invocation, retain sanitized logs, inspect durable state
read-only and obtain an explicit continuation decision. A process kill at the
host deadline also requires this treatment. Start with a supervised manual run;
the 10s/128MiB solver heap bound is not whole-process memory isolation.

## Publication and future scheduling remain blocked

The installed `CHECK (NOT production_enabled)` seal has no activation API. This
adapter intentionally offers no release flag. Real publication needs a separately
approved forward migration/activation design, admission/legal/Auth-hook readiness,
verified fairness baselines, capacity measurements and controlled Cloud tests.
Do not put real users into synthetic scopes or change historical migrations.

After that work is approved, a single external supervisor can invoke a bounded
iteration every minute. Use actual database time and existing Europe/Bucharest
19:55 cutoff, 20:00 target, exclusive 22:00 admission and next-day 20:00 expiry;
UTC cron is only a wake-up signal, never time authority. Keep lifecycle ticks
running outside admission windows when subsequently authorized. Existing DB
leases/fences/idempotent request receipts handle overlap and later recovery; an
unknown outcome must still stop unattended retries until reviewed. Do not create
an in-memory queue or schedule directly from the browser.

## Next implementation task

Implement the Cloud private-photo transport using the existing management and
processor contracts, exact frontend origin and trusted Auth/Storage endpoints.
Before allowing deletion, establish how managed Storage can provide authoritative
erasure evidence equivalent to the existing local physical verifier. That proof
is a real unresolved Cloud integration requirement, not a reason to weaken checks.
Keep all registration, matching and push activation disabled until their separate
operational/legal approval gates are complete.

## Offline verification and limitations

`node --test tests/hosted-matching.test.mjs tests/matching-automation.test.mjs tests/matching-operational.test.mjs`
uses fake clients only. TLS handshake, Cloud LOGIN provisioning, catalog behavior,
remote rollback/disconnection, scheduling and resource limits require separately
approved hosted testing. No deployment or Cloud SQL operation occurs in these
tests. Existing local Docker/fixture/continuity tooling is unchanged.

Authoritative deployment references: [Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres),
[node-postgres TLS](https://node-postgres.com/features/ssl), and
[single-client transactions](https://node-postgres.com/features/transactions).
