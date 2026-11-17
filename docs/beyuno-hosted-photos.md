# Hosted private-photo transport — source prepared, not deployed

Current routing update (17 November 2026): native image processing is packaged as a compile-disabled Netlify Server at `/_beyuno-photo-compute`, region `fra`, tier `small`; the former US-region photo Lambda is removed. The signed Edge-to-compute request uses the exact same-origin route rewrite to this Server; the browser never calls the processor directly. The Server pulls original chunks only from the authenticated Supabase broker and returns normalized JPEG bytes to the signed Edge caller. The deployment builder includes only public verification material and no database/Auth/Storage credentials. This is a build candidate, not a hosted acceptance or photo activation.

Target only `exampleprojectrefabc`. No migrations, public bucket, signed URLs,
browser Storage credentials, activation, deployment or live uploads are part of
this change. Existing local photo commands retain their loopback/Origin checks.

## Reused contracts

The shared HTTP handler in `private-photo/service.mjs` still owns exact routes,
binary input limits, revision/idempotency headers, single-flight processing,
timeouts, response projection and final authorization checks. Only transport
construction/admission is injected. The hosted CLI cannot select a local target.

`processPhoto` still invokes the bounded decoder child: JPEG/PNG/WebP framing and
pixel checks, no animated images, metadata removal, rotation/resizing, normalized
JPEG, 5 MB limits, 8s child deadline and cancellation. The child does not inherit
database, Storage or TLS secrets. No original image is written to disk.

`createPhotoManagement` remains unchanged: prepare a durable operation, upload
only the SQL-issued key, verify normalized bytes/hash, activate through SQL,
drain only that operation's debt and finish. Gallery revision checks, three slots,
ordering, primary choice, deletion, bilateral approval, opaque peer handles and
post-fetch authorization/version checks remain server-authoritative. No direct
table access is granted to the SQL LOGIN or worker role.

## Session and authorization

Every request validates its Bearer token using the fixed Cloud `/auth/v1/user`
endpoint. The existing read-only `get_my_notifications()` RPC additionally calls
M55's `push_actor`: it checks the signed session claim against current
`auth.sessions`, onboarding, account and safety state. Notifications may remain
disabled; this RPC does not opt in, register a device, touch a lease or enqueue
anything. Its returned preferences are discarded. This deliberately depends on
the installed M55 contract, avoiding new Auth-session grants or migrations.

Before each photo SQL operation and Storage action, request-local context verifies
the token/session again; photo SQL actor must equal the verified user. Owner IDs
are never accepted from HTTP input. Account deletion, suspension and relationship
checks remain inside existing SQL. Peer bytes are reauthorized after Storage and
again immediately before HTTP delivery. Requests are not cached or authorized from
local JWT decoding. A revocation after the last admission cannot retract bytes
already sent/downloaded; no screenshot/download-prevention promise is made.

## Host and routing

Use a separate restricted Node process on the small Linux host described in
[the backend runbook](beyuno-hosted-backend.md). Proposed public media hostname:
`photos.beyuno.example.invalid`. It is pinned in this adapter but has **not** been
created/approved as a DNS change. Listener: **HTTPS 127.0.0.1:5443**, TLS >=1.2.
A reverse proxy on public 443 must connect to this upstream using HTTPS, verify
its certificate for `photos.beyuno.example.invalid`, and set the exact Host header
without an appended port. Never use insecure upstream TLS or HTTP. Proxy must
stream requests with a 5,000,000-byte body limit, no disk request buffering,
no response caching, and bounded timeouts. Do not log Authorization, API keys,
body bytes, photo headers, or private response bodies. Keep application files and
secret mounts outside the public web root.

The existing frontend uses same-origin `/api/private-photo/...`. After separate
hosting/routing approval, place **exact-path** Netlify HTTPS proxies before its
current API-denial rule for these six paths only:

| Path | Methods |
| --- | --- |
| `/api/private-photo/process` | POST |
| `/api/private-photo/self` | GET, PUT, POST, DELETE, PATCH |
| `/api/private-photo/status` | GET |
| `/api/private-photo/gallery` | GET |
| `/api/private-photo/peer-gallery` | GET |
| `/api/private-photo/peer` | GET |

Proxy to the same exact path at `https://photos.beyuno.example.invalid`; do not add
an arbitrary upstream URL, broad `/api/*` proxy or SPA fallback for failures.
Preserve Authorization, Origin, Fetch Metadata and the existing photo/revision/
idempotency headers. Keep query strings unsupported, redirects rejected and all
responses `no-store`. No Netlify config or cloud setting was modified here.

Mutations require exact Origin `https://beyuno.example.invalid`. Reads accept it,
or absent Origin with GET and `Sec-Fetch-Site: same-origin` for the SPA proxy.
The app's `no-referrer` policy means Referer cannot be required. Neither metadata
nor forwarded IP/protocol headers grant authorization; a current token/session
and SQL authorization are always required. No CORS allowance is emitted. A direct
cross-origin browser integration is intentionally unsupported; keep the frontend
same-origin. Test actual Netlify header forwarding before enabling the proxies.

## Server-only configuration

Install locked dependencies with `npm ci` on supported Linux/Node >=22.12, including
Sharp's platform dependencies. Existing matching changes already pin `pg`; no
additional dependency was added for photos. Do not use frontend env files or
`VITE_*` for credentials. No `.env` is automatically loaded.

| Variable | Required value/purpose |
| --- | --- |
| `BEYUNO_PHOTO_DB_HOST` | `db.exampleprojectrefabc.supabase.co` |
| `BEYUNO_PHOTO_DB_USER` | `beyuno_photo_login` |
| `BEYUNO_PHOTO_DB_PASSWORD` | Unique generated restricted LOGIN password, >=20 characters |
| `BEYUNO_PHOTO_DB_CA_FILE` | Absolute trusted Supabase database CA path |
| `BEYUNO_PHOTO_PUBLISHABLE_KEY` | Correct project's modern publishable key, only for user Auth/RPC checks |
| `BEYUNO_PHOTO_STORAGE_SECRET_KEY` | Separately named/rotatable modern secret key, only for fixed private Storage calls |
| `BEYUNO_PHOTO_TLS_CERT_FILE` | Absolute public TLS certificate-chain path for the media hostname |
| `BEYUNO_PHOTO_TLS_KEY_FILE` | Absolute private TLS key path, regular nonsymlink file, one link, service UID, mode 0600 or 0400 |

Provision the LOGIN separately: NOINHERIT/NOSUPERUSER/NOCREATEDB/NOCREATEROLE/
NOREPLICATION/NOBYPASSRLS, only membership in existing `photo_storage_backend`,
SET TRUE/INHERIT FALSE/ADMIN FALSE, no ownership or table/schema CREATE grants.
Do not grant matching, privacy, Auth-admin or service roles to this LOGIN.
The service checks both role flags, exact fourteen photo function privileges,
SECURITY DEFINER ownership/search path and lack of direct application-table
privileges. Never use the postgres owner password. Direct PostgreSQL access needs
the host's appropriate IPv6 connectivity; pooler support is not implemented.

**Credential limitation:** the installed Storage policies deny browser access to
this bucket. A Supabase secret key bypasses RLS and is not bucket-scoped. This
adapter confines its use to fixed-project, exact-key private Storage calls; it
does not turn that provider credential into a restricted key. The SQL credential
is separately restricted. Owner/security approval of this broader Storage secret
is a deployment gate. If a strictly bucket-scoped provider credential is required,
stop and review a supported alternative; do not change RLS or falsely describe a
secret API key as narrowly privileged. Never use it for Auth administration or
general PostgREST queries. See [Supabase API-key guidance](https://supabase.com/docs/guides/getting-started/api-keys).

## Startup, health and failure handling

After separate provisioning and startup approval:

```sh
npm run photo:hosted -- --serve
```

The process binds exclusively, remains not-ready, checks DB roles and obtains the
existing read-only recovery list, then verifies the fixed private JPEG bucket.
Any pending recovery operation prevents startup. **No startup recovery/cleanup
runs automatically.** Successful startup prints `HOSTED_PHOTO_READY`, with
`recovery:not_started`. `/readyz` returns only `ready`/`not_ready` (200/503), no
identities, keys, counts or credentials. It requires HTTPS and the exact media
Host. It reflects initialized state and known transport faults, not an active
database round trip on every health poll. Do not proxy it into the SPA.

The shared route handler retains a global single-flight request, 60 attempts and
10 writes per minute, 16 connections, 15s request/10s header budgets. Configure
additional edge limits against unauthenticated traffic; these global limits are
for a small initial pool, not measured public-beta capacity. Repeated uncached
session checks add Cloud round trips; co-locate host and database and measure
latency/capacity before admitting users. Do not weaken authorization to tune it.

Each SQL operation has bounded BEGIN/SET ROLE/work/COMMIT on one pooled client
(pool size one). Uncertain commit, broken connection or failed rollback poisons
the adapter, blocks further operations and fails readiness. Known SQL conflicts
stay 409; authorization stays 403; processing failures stay 422. Responses expose
fixed categories only. No automatic transaction/provider retry is added.

An interrupted upload before persistence performs no write. Once journaling or
Storage dispatch begins, existing management attempts exact-operation cleanup
when still authorized and outcomes are known. A revoked session/disconnect or
unknown result may leave durable staged/debt state: never guess it is clean.
An unconfirmed mutation fails readiness until operator review. Do not blindly
restart: pending operations must receive a bounded read-only inspection and
separate recovery authorization. No cleanup or recovery CLI is exposed here.
Avoid automatic restart loops. Graceful termination closes sockets/pool and may
interrupt work; treat any in-flight mutation as uncertain. Certificate renewal
requires supervised process restart and renewed readiness checks.

Ordinary photo API deletion acknowledgment + exact authenticated read absence
is the existing gallery cleanup contract. It is **not** physical GDPR-erasure
proof for managed Storage. This adapter does not implement account deletion or
call `privacy_object_verified`; that independent Cloud evidence blocker remains.

## Verification and next integration

Run only offline fixtures:

```sh
node --test --test-timeout=15000 tests/hosted-photo.test.mjs tests/private-photo.test.mjs tests/photo-service.test.mjs tests/photo-gallery-service.test.mjs tests/peer-photo.test.mjs tests/hosted-matching.test.mjs
```

New tests use fake Auth/Storage/SQL and a loopback HTTP listener with the TLS flag
mocked, not a real certificate handshake. Existing processor tests exercise real
Sharp/child cancellation using generated in-memory images. No Cloud credentials,
real users, buckets or local photo services are accessed. Real TLS/CA, role-grant
catalog behavior, Storage secret-key gateway compatibility, production proxy
headers, revocation races and end-to-end latency require separately approved
hosted testing. Do not call this production-verified solely from offline tests.

Next concrete integration step: select/provision the restricted host, media TLS
and dedicated DB LOGIN/Storage key under separate approval, then perform a bounded
startup/readiness test with signup/matching/push still disabled. After routing is
reviewed, use a separately approved disposable account for upload/revoke tests.
The [Cloud deletion adapter](beyuno-hosted-privacy.md) supports zero-photo jobs in
source but blocks photo-bearing requests before destructive dispatch. Resolve
its provider erasure-evidence gate and deploy that worker before
opening registration; never port the local `/mnt` verifier to managed Storage.
