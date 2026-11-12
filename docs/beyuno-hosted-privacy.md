# Cloud deletion: bounded adapter, media evidence gate unresolved

Source implementation only. **Photo-bearing deletion is blocked.** No Cloud
SQL/Auth/Storage calls or configuration changes occurred. Migrations 1–55 and the
local runtime remain unchanged.

## Commands and scope

After separate provisioning/execution approval only:

```sh
npm run privacy:hosted -- --inspect <existing-request-uuid>
npm run privacy:hosted -- --inspect-erasure <existing-request-uuid>
npm run privacy:hosted -- --process <existing-request-uuid>
```

The CLI reuses `readDeletionJob` and `processDeletion`. It accepts one existing
request UUID, never an account/email/key/prefix/SQL or a global queue. Inspection
uses certificate-verified TLS, catalog checks and READ ONLY transactions ending
in ROLLBACK. It returns state/key count/evidence availability only; no provider
calls or processing lock. The existing job RPC takes its bounded transaction
lifecycle gate, so inspection is not lock-free.

The evidence report returns only counts and unresolved proof categories. All Cloud
privacy commands now verify the exact approved 56/57 ledger source prefix before
identity, request lookup or provider dispatch. This does not alter the installed SQL.

## Prepared serverless invocation (9 November)

`netlify/functions/privacy-event.mjs` is one disabled background entry, with no
schedule/queue drain. It accepts only an exact request UUID from a secret-authenticated
POST at the canonical production function URL, rejects browser origins, previews,
extra fields, force/proof flags and bodies over 128 bytes. No caller-supplied user
or Storage key is accepted. It reuses `hostedPrivacy --process`, including its
request lock, identity/ledger checks, erasure gate and retained-history finality.

Future Functions-only variables are `BEYUNO_PRIVACY_ENABLED=owner-approved`,
`BEYUNO_PRIVACY_TRIGGER_TOKEN` (64 random hex), the existing `BEYUNO_PRIVACY_DB_*`
Session Pooler contract and separate `BEYUNO_PRIVACY_AUTH_SECRET_KEY` /
`BEYUNO_PRIVACY_STORAGE_SECRET_KEY`. None was provisioned or deployed. This requires
a future dedicated `beyuno_privacy_login -> account_privacy_backend` with exact
metadata-only grants; the existing four LOGINs are not reused.

HTTP 202 from Netlify background invocation is not proof of authorization/deletion.
Fixed outcome logs distinguish blocked evidence, unconfirmed work and retention
review; they contain no request/user IDs. Denied/disabled requests log nothing.
Exceptions are converted to a stop-and-review outcome, not automatic replay. A
lost invocation still needs read-only journal reconciliation; never resend blindly.
There is no webhook or scheduler configuration in this change. An owner-approved
durable invocation policy and real GoTrue/Storage acceptance remain external gates.

Processing holds a nonblocking PostgreSQL session advisory lock in namespace
2109 for the exact request across external calls. Duplicate invocations stop
before provider mutation. A hash collision causes conservative contention only.
The direct connection ending releases the lock; do not use transaction pooling.

For **zero retained photo keys**, Cloud Auth soft deletion uses
`should_soft_delete:true`, followed by unchanged `privacy_finish_operational`.
Final SQL independently requires removed sessions/tokens, cleared credentials,
identities, no unresolved photo operations/untracked assets/exact-key metadata
before operational profile removal. Success remains **`retention_review`,
`erasure_complete:false`**. Real Cloud GoTrue behavior requires separately approved
disposable testing; an error for an already-deleted user is never presumed success.

Every photo-bearing request stops at `CLOUD_ERASURE_EVIDENCE_UNAVAILABLE` before
Auth/Storage mutation, including historically verified keys. Cloud SQL transport
also refuses `privacy_object_verified` and refuses finalization of photo jobs.
No force flag, 404, metadata count or owner checkbox bypasses this restriction.

## Why managed erasure is not yet verified

[Supabase's deletion API](https://supabase.com/docs/guides/storage/management/delete-objects)
is required; SQL removes metadata, not file content. But the
[upstream cleanup implementation](https://github.com/supabase/storage/blob/master/src/storage/object-cleanup.ts)
can queue backend cleanup after metadata commits and still return. The
[object implementation](https://github.com/supabase/storage/blob/master/src/storage/object.ts)
also distinguishes current/version-specific deletion and delete markers. This is
evidence of a possible failure mode, **not proof of the deployed Cloud version**.

A successful DELETE plus HEAD/GET 404 cannot prove backing versions/orphans or
cleanup completion. No documented completion attestation was identified in the
reviewed API. CDN and backup retention cannot be inferred from metadata absence.
The exact-key Storage adapter therefore labels receipts only
`provider_acknowledged:true, physical_erasure_verified:false`. It is unreachable
for photo jobs via this CLI. Empty/foreign receipts, timeouts and 404s do not pass.

Ask Supabase for this project's deployed Storage/versioning behavior, authoritative
exact-key/version erasure and cleanup-completion evidence, cache invalidation and
backup/processor retention boundaries. Do not invent an attestation endpoint or
treat a local signed operator assertion as independent provider proof. If the
product accepts provider-managed logical deletion plus defined retention instead,
that needs a **separate reviewed evidence/retention contract change**, not a silent
reinterpretation of M52's verified flag. No such change is included here.

## Data and consent behavior remains unchanged

Original uploads are not persisted by the existing processor; only normalized
JPEGs enter Storage. Replacement/staged/retired/deleted assets remain journaled.
Deletion captures all retained owned keys; it never treats `owner_id` as complete
inventory. Unknown assets fail final SQL. Provider versions/orphans require the
independent evidence above; no broad prefix scan/delete was added.

The existing user-confirmed request immediately closes matching/access, withdraws
disclosure and photo approvals and invokes relationship safety closure. Hosted
code neither creates consent nor changes that flow. Auth deletion is followed by
actual SQL session/token checks; API success alone is not session-revocation proof.

Immutable messages, matching snapshots, consent/audit/moderation material and the
receipt remain for retention/rights review. No legal basis, deadline, automatic
historical purge or full GDPR-compliance claim is invented. Retention policy,
controller/contact and assisted-rights decisions remain owner/legal prerequisites.

## Host and credentials

Use a separate unprivileged OS process on the backend host, Node >=22.12 and locked
dependencies. No HTTP deletion API, scheduler, auto restart or retry is installed.
No matching/photo LOGIN reuse. All credentials are server-only, outside Git and
`VITE_*`; no env file is loaded automatically.

| Variable | Requirement |
| --- | --- |
| `BEYUNO_PRIVACY_DB_HOST` | `db.exampleprojectrefabc.supabase.co` |
| `BEYUNO_PRIVACY_DB_USER` | `beyuno_privacy_login` |
| `BEYUNO_PRIVACY_DB_PASSWORD` | Unique generated password, >=20 characters |
| `BEYUNO_PRIVACY_DB_CA_FILE` | Absolute trusted database CA path |
| `BEYUNO_PRIVACY_AUTH_SECRET_KEY` | Separately named modern Auth-admin secret, process mode only |
| `BEYUNO_PRIVACY_STORAGE_SECRET_KEY` | Different separately named Storage secret, process mode only; photo dispatch currently gated |

Inspection requires only DB configuration. Provision the LOGIN separately as
NOINHERIT/NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOREPLICATION/NOBYPASSRLS, with only
`account_privacy_backend` membership (SET TRUE, INHERIT FALSE, ADMIN FALSE). No
table/ownership/schema CREATE/Auth-session/ledger grants. Checks verify exact three
existing private-function privileges, owner/search path, TLS and role boundaries.
An administrator still verifies the approved 55-entry ledger and production/Auth
closure before deployment. Host needs direct database connectivity; pooling is
unsupported. No source contains a real key or password.

Both provider secrets remain project-wide privileged credentials. Separate names
permit independent rotation, not narrower provider authorization. Application
binding limits normal use to a validated existing request; key/host compromise
can bypass it. Provider keys are sent via `apikey`, not as user JWTs. No provider
body, user identity, object key or credential is printed in CLI results/errors.

## Failures and audited operator recovery

Connection/query/transaction/statement/lock waits are bounded. Unknown COMMIT or
failed rollback poisons the adapter and blocks subsequent dispatch. A lost Auth
response may already have deleted the exact identity; it never authorizes final
SQL. Do not retry automatically or interpret a missing response as rollback.

Keep the original request/receipt and a private operator audit entry containing
approval reference, selected request, reviewed source version, start/end time,
sanitized stage/result and read-only state before/after. Keep provider evidence
restricted; never log tokens, emails, keys, photos or credentials publicly. Reuse
host/operator audit tooling; no generalized journal/approval framework was added.
Inspect actual state read-only after failures, then obtain explicit approval before
reinvocation. Never recreate an account, clear receipts or repair history. External
effects are not rolled back by SQL. Session locks do not stop other independently
privileged tools; all processing must use this entry point during the approved run.

## Further isolation of the photo Storage secret

Existing RLS denies browsers; a user token or photo SQL role cannot replace the
privileged provider credential. [Supabase secret keys bypass RLS](https://supabase.com/docs/guides/getting-started/api-keys).
Distinct keys or S3 compatibility alone do not establish bucket-only privileges.
Do not weaken RLS, expose signing keys, mint privileged JWTs or publish signed URLs.

Minimum practical isolation: dedicated photo OS user/process, separate rotatable
secret, no Auth-admin secret there, fixed project/bucket/key operations and no
arbitrary outbound URL/API interface. A private exact-operation broker could keep
the broad secret out of the HTTP process, but adds a trust boundary and does not
reduce provider privileges. It was not added speculatively. A genuinely scoped
provider credential is preferable if Supabase confirms supported compatibility.

## Verification and next action

Offline fakes cover partial Auth failure, explicit retries, concurrency, uncertain
commits, request/key isolation, false erasure evidence and zero-photo completion.
Existing tests cover session revocation/final SQL and physical fail-closed behavior.
They do not establish deployed Cloud behavior or prove physical erasure.

Next: resolve provider evidence/credential questions before deploying media erasure
or opening registration. Separately provision the restricted host/LOGIN and approve
one `--inspect` when an authorized disposable request exists. Do not create users
to bypass this gate. Full deletion readiness is **NO-GO for any photo history**
until the evidence contract is resolved.
