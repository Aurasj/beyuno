# Local Netlify compatibility proof

## Verdict

| Area | Result |
| --- | --- |
| Matching compute/package compatibility | **PASS locally**, official packaged v2 bootstrap + existing child solver |
| Sharp compute/package compatibility | **PASS locally**, including an exact 5,000,000-byte valid image |
| Direct 5 MB upload to a Netlify Function | **FAIL against documented ingress limit**; not a hosted gateway test |
| Complete production execution / database lease recovery | **Not verified**; no Cloud/SQL/publication operation performed |

These are local results, not proof that a deployed Lambda has the same CPU,
memory, native-library compatibility, networking or cold-start performance.

## Files and isolation

`scripts/netlify-proof/functions/{matching-proof,photo-proof}.mjs` use the real
Netlify v2 default `(Request) => Response` API. They live **outside** the configured
deployable functions directory. No production function, route or scheduler was
added. They refuse calls unless `BEYUNO_NETLIFY_PROOF=local-only`, URL is loopback,
method is POST, and neither Netlify nor Lambda deployment markers are present.
Do not remove these guards or deploy a synthetic control endpoint.

The official `@netlify/zip-it-and-ship-it@16.6.0` dev dependency builds packages
with NFT, explicit included files and runtime `nodejs24.x`. Tests invoke the
generated `___netlify-entry-point.mjs` through its real Netlify bootstrap, using
only a small local AWS response-stream shim. No Netlify CLI login, token, site
configuration or cloud credentials are needed. Function invocation gets a minimal
environment; fetch is disabled. Sources have no database, Auth or Storage client.

Each package is exercised from an owned temporary directory outside the checkout;
relative dependencies cannot silently fall back to source-tree imports. Tests
reject symlinks, dotenv/private runtime paths and migration files in artifacts.
Packages contain only explicit proof/runtime dependencies. The two packages
together contained 159 files, approximately 32.3 MB uncompressed in the recorded
run. Temporary package/image fixtures are removed after tests; no real image or
account data is used. No original-file persistence is introduced into the app.

## Packaging defect found and corrected in wrappers only

The packager's entry transformation inlined static local imports, relocating
`import.meta.url` and breaking decoder/solver child paths and runtime source reads.
Proof entrypoints now load file-relative modules through dynamic file URLs and
include their exact dependency paths explicitly. Existing solver, processor,
normalizer and their limits were not changed. The generated bootstrap, TypeScript
loader and native Sharp/libvips dependencies all executed from packaged files.
Future production wrappers must preserve the same module boundaries. Bundling
only the entrypoint or blindly applying esbuild is insufficient.

## Recorded measurements

Final local run: Linux x64, **Node 24.22.2**, Sharp **0.35.5**, packager **16.6.0**.
Node 24 was installed only under an owned `/tmp` tool directory, without replacing
the workstation's Node 26 or changing its runtime configuration.

| Generated case | Handler elapsed | Sampled parent + child RSS |
| --- | ---: | ---: |
| Complete graph, 4 people | 568 ms | 212 MiB |
| Complete graph, 12 people | 690 ms | 241 MiB |
| Complete graph, 26 people | 633 ms | 211 MiB |
| Complete graph, 64 people | 739 ms | 236 MiB |
| Complete graph, 128 people | 2,680 ms | 369 MiB |
| 4000×4000 PNG, 16-million-pixel boundary | 422 ms | 202 MiB |
| High-entropy 2048×2048 JPEG, 2,662,985 bytes | 252 ms | 218 MiB |
| High-entropy 1024×1536 PNG, 4,729,092 bytes | 188 ms | 220 MiB |
| Valid PNG padded to exactly 5,000,000 bytes | 141 ms | 210 MiB |

The exact-byte PNG contains a valid unknown ancillary chunk; the normalizer removes
it. It tests encoded-file size, not worst-case image complexity. Separate noisy
images, 16 MP and dimension boundaries exercise different paths. JPEG/PNG/WebP
outputs were validated as metadata-free JPEG <=2048 pixels per dimension. Empty
graphs, warm invocation, corrupt files, >16 MP and 5,000,001-byte rejection also
passed. Expected pairs were produced by the actual solver, never injected.

RSS is sampled every 5ms from the parent and its own spawned children. It can miss
brief peaks and double-count shared pages; it is **not** a cgroup memory peak or
proof of a 1 GB Lambda envelope. Handler CPU figures measure the parent only;
child-reported solver time/RSS are separate snapshots. A 128 MiB V8 heap cap is
not a whole-process RSS cap. These runs do not approve a production pool capacity.

## The 5 MB ingress blocker is real

[Netlify documents](https://docs.netlify.com/build/functions/configuration/) a 6 MB
buffered payload limit and approximately 4.5 MB effective binary request limit.
5,000,000 raw bytes encode to **6,666,668 Base64 bytes**, above both decimal 6 MB
and 6 MiB before request/event overhead. Our local streaming shim does not enforce
the gateway limit; accepting that input locally is not a bypass. Streaming a
response, multipart encoding or a Background Function does not establish a larger
request allowance. Background request payloads are smaller still.

**No verified ingress design preserves all current guarantees unchanged.**
The current contract rejects direct browser Storage access and never persists
original uploads. Routing raw uploads straight to the processed JPEG bucket would
bypass normalization/hash/version fencing. Splitting across invocations cannot
rely on a shared warm process, RAM map or `/tmp`. Client resizing also does not
establish trusted server-side processing or preserve all existing accepted inputs.

A technically plausible Netlify+Supabase design is an isolated, authenticated
quarantine ingress (two bounded chunks, <=3 MB each), followed by a Node function
that fetches/assembles <=5 MB and runs the unchanged decoder. It would require:

1. Current token/session verification and an account/request/revision-bound durable
   reservation before accepting chunks; no caller object key or arbitrary URL.
2. Strict per-account quota/concurrency, chunk count/size/hash/expiry binding,
   private encrypted temporary objects, no public/signed download URLs or CDN cache.
3. A worker that rechecks session, account/deletion state and current gallery
   revision, validates the complete original and reuses existing photo management
   prepare/upload/hash/apply/debt semantics for the processed JPEG.
4. Exact cleanup and crash recovery, deletion-account fencing and owned-resource
   evidence for ingress objects as well as processed assets. No completion claims
   from an upload acknowledgment or current-key 404.

**That design persists temporary originals and adds an ingress journal, so it
changes the current privacy/retention contract. It is a proposal, not implemented
or authorized here.** It cannot be smuggled into the existing 55 migrations or
made safe merely by setting a TTL. Managed erasure evidence remains unresolved.
If original bytes must never persist, an alternative in-memory Edge/WASM pipeline
needs independent normalization/security/2s CPU/256MB evidence; existing Sharp is
not supported in Supabase Edge. No such rewrite was attempted.

## Durable matching across invocations

Reuse existing operational rounds, generation/fence/worker ownership, proposal
hashes, release receipts and `runDailyIteration` rather than add a second queue.
Scheduling is a wake-up only; SQL remains authoritative for Bucharest cutoff,
20:00 target, exclusive 22:00 admission and expiry. Production stays sealed and
the hosted launcher keeps `release:false`.

Keep claim -> bounded solve -> store, and any later separately authorized publish,
inside the existing **30-second lease** budget. Do not claim in one scheduled
invocation and assume a proposal can publish minutes later, or extend that lease
because Background Functions allow 15 minutes. SQL independently rejects stale
fences/leases and expired admission. Pass only a small authenticated wake-up/job
selector to a function, not the private candidate graph as an invocation payload.

On each invocation re-read durable ownership/result state; never trust previous
instance RAM. Existing source includes bounded attempts and exact receipt replay.
However, current transport poisoning is process-local. Netlify retries and later
schedules need a durable operator-hold/reconciliation decision after unknown
commit or process death, before a successor takes a fresh mutating step. Reuse
existing terminal/failed-round mechanisms where their semantics fit; if worker
read-only reconciliation/hold capability is missing, propose only the narrow
forward contract needed. Never silently call a generic owner SQL endpoint.

Scheduled Functions' 30s limit is not sufficient proof for the full runner: its
SQL timeout budgets can accumulate beyond that. Bound phases and measure real DB
latency after separate approval. A Background Function needs authenticated
invocation and its automatic retries must respect the durable uncertainty hold.
No SQL, lease, publication or retry behavior was changed by this compute proof.

## Reproduce and next step

With the locked dev dependency installed and Node 24 selected locally:

```sh
npm run test:netlify-proof
```

Final selected run: **91 passed, 0 failed, 0 skipped**: 21 proof tests and 70
existing matching/photo regressions. TypeScript/build, lint and syntax checks are
reported separately. No deployed gateway/TLS/Cloud database/storage/push behavior
was tested. Existing MVP dependencies retain their prior lockfile records; the
new packager is a development tool, not a frontend/runtime dependency.

Next smallest decision: review the 5 MB ingress/privacy tradeoff before building
production photo endpoints. If temporary encrypted quarantine is acceptable,
authorize only that bounded ingress contract/design next. If not, the current
Sharp + direct Netlify Function route remains a 5 MB **NO-GO**. Do not buy a VPS,
lower the upload limit, upload raw objects or deploy these proof endpoints as an
implicit workaround. Cloud erasure evidence and production activation remain
separate blockers under either hosting architecture.
