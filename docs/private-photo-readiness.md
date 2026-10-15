# Phases 3.1.4A/B — Private photo readiness and execution blocker

Update: the original findings below are historical. The separately authorized
Phase 3.1.4-P now provides a tested local processor; see
[private-photo-processing.md](private-photo-processing.md). Phase 3.1.4A now adds
private owner management; see [private-profile-photos.md](private-profile-photos.md).
Phase 3.1.4B now adds locally verified bilateral delivery; see
[bilateral photos and Connections](bilateral-photos-and-connections.md).
The stopped status and evidence below describe the earlier prerequisite review.

Status: **stopped before photo implementation**. Phase A is not complete; Phase B was not started. No upload, consent, photo-access API, schema migration, bucket, Storage policy, service credential, mock image or UI activation was added. This document records the prerequisite gap under the task's explicit stop/defer instruction, rather than claiming a working photo feature.

## Confirmed repository and runtime findings

Inspection on 2026-10-15:

- The application is a Vite/React frontend. Its configuration has React and Tailwind plugins, with no application API middleware or media proxy.
- `public.profiles` contains `id`, `first_name`, `birth_date`, `gender`, `gender_custom`, `city`, `bio`, `onboarding_completed_at`, `created_at`, `updated_at`. There is no photo/avatar column. The existing avatar is a styled initial/heart, not stored media.
- Local PostgreSQL contains six protected Auth users, 30 migrations and no active synthetic fixture scopes.
- Local Storage has **zero buckets, zero objects and zero policies**. There is no existing photo infrastructure to reuse or migrate.
- Installed project dependencies include no `sharp`, `jimp`, `imagescript`, `@imagemagick/magick-wasm`, `jpeg-js` or `pngjs`. There is no existing trusted image decode/normalization implementation in the source tree.
- The dedicated Node matching worker is a CLI solver/orchestration path, not an authenticated HTTP/media server.
- An Edge Runtime container exists (`v1.77.4`) and Storage API is running (`v1.77.5`). However, `supabase/functions` does not exist, the running Edge Runtime has no mounted project function source, and no photo processor or delivery function is configured. The presence of the runtime alone does not demonstrate an executable, tested image-processing path.
- There is no running imgproxy service. Storage's project upload size setting is 50 MiB; it is not the requested dedicated five-megabyte photo policy and was not changed.

All database inspection used aggregate counts or schema metadata; no private profile/photo values, account identifiers or secrets were printed. No Cloud project was contacted. Public technical documentation was consulted separately from local project services.

## Why upload activation is blocked

The request explicitly says: "If reliable server-side validation or metadata stripping requires infrastructure that does not yet exist, implement the safe prerequisite and explicitly defer actual upload activation rather than weakening the requirements."

A private bucket and MIME/extension checks do not implement the required trusted content decoding, metadata stripping, output normalization and resource bounds. A browser canvas or client validator cannot be the authority. Creating an upload permission now would accept unvalidated original bytes before the missing processing boundary exists.

Likewise, existing SQL RPCs cannot decode and re-encode JPEG/PNG/WebP bytes by themselves. The generic matching worker must not be turned into a privileged photo endpoint by browser-side SQL or exposed service credentials. No such workaround was introduced.

Adding a functioning processor requires a server-side image library and an explicit local service execution/wiring plan. An Edge Function would need a verified decoder and a way to load/serve project function code; that path is not currently configured. A separate Node gateway would require endpoint wiring that must be reconciled with the task's prohibition on Docker/network/host-port changes. No container was changed or new listener started to resolve this implicitly.

The blocker is the missing trusted processing/delivery execution path, not an unresolved product rule about milestones or consent. Photo upload and peer delivery stay unavailable. Existing profile disclosure still returns `photo_access: false` and the chat continues to show its existing photo lock.

## Concrete prerequisite for the next authorized task

Recommended prerequisite: establish and test a small trusted media gateway/processor before creating upload-capable Storage policies or activating UI controls. A Node service with a pinned Sharp/libvips dependency is a practical option given the existing Node tooling; an Edge Function with an independently verified WASM decoder is an alternative. Neither option was installed or implemented here.

Sharp documents metadata removal for normal encoded output; retaining metadata is an explicit option. That is a useful building block, not proof that a complete upload boundary is secure: [Sharp output documentation](https://sharp.pixelplumbing.com/api-output/). Supabase Storage transformations are primarily a serving/optimization facility and accept more formats than this product allows; they are not a substitute for an approved upload validator: [Storage image transformations](https://supabase.com/docs/guides/storage/serving/image-transformations). Edge execution also has resource limits that must be measured for the chosen processor: [Edge Function limits](https://supabase.com/docs/guides/functions/limits).

The prerequisite implementation needs to prove:

1. Server verification of the caller and adult/completed/unrestricted profile using the existing authority. No browser-supplied privileged owner ID or service-role key.
2. Streaming input cap of five megabytes with explicit byte semantics, JPEG/PNG/WebP format allowlisting based on decoded bytes, rejection of malformed/unsupported/animated content as specified, and measured pixel/dimension/processing bounds.
3. Decode and re-encode to a canonical output with metadata removed; never activate or deliver the original input. A magic-byte check alone is insufficient. Trailing non-image payload must never survive normalization.
4. Bounded concurrency and isolated processing with timeout/failure handling. Native/WASM memory use must not be assumed to fit a JavaScript heap limit.
5. Private bucket, server-generated unpredictable owner-scoped object keys, one active immutable asset version per owner, self-only replacement/removal and exact object cleanup through the Storage API. Never delete Storage metadata directly.
6. No general browser bucket listing/read/signing/upload permission. An authenticated delivery gateway must fetch bytes only after current authorization and return no-store responses without leaking owner IDs or object paths.
7. Failure-safe staging/activation and replacement: incomplete uploads remain inaccessible, failed processing leaves no active asset, retries cannot duplicate activation, and storage failures cannot silently report completed removal.
8. A fresh-fixture harness that removes only its own objects and rows and preserves the protected cohort. Existing strict Auth activity comparisons remain active and must be diagnosed rather than normalized.

Only after Phase A's targeted content-validation, private-Storage and authenticated management checks pass should Phase B begin.

## Phase B requirements retained for that implementation

The existing global admission gate, conversation lifecycle authorization, persisted reciprocal Level 4 counts and both current disclosure enrollments must be reused. A new photo-access boundary must require two explicit, independently authenticated choices for the exact conversation. Terms, message count, Keep and upload are not approval.

Consent must bind immutable photo versions. Replacement/removal must invalidate any obsolete grant so an old approval cannot silently authorize different bytes. No unilateral approval can reveal either side. Withdrawal, enrollment revocation, Block, restrictions, expiry and End Connection must deny subsequent delivery. Normal profile/disclosure RPCs must continue to omit photo URLs, object keys and hidden ownership data.

A request authorized before a concurrent withdrawal may already have delivered bytes; that admission race must be serialized and documented. Already viewed/copied bytes cannot be recalled. Avoid bearer signed URLs that remain usable after withdrawal; use a currently authorized gateway request and client blob revocation/clearing instead. No claim of recall or guaranteed browser-cache deletion is permitted.

## Git safety preflight

The working tree already contains extensive uncommitted work from the secure chat, progressive reveal, informed enrollment, port recovery and acceptance-diagnostics work. Existing files were not restored, discarded or overwritten.

There are **zero staged files**, therefore no staged secret/environment/backup artifact was found. `.gitignore` already covers private `.env` files, local Supabase runtime, build output, logs and private baseline/preservation artifacts. The tracked `.env.example` scan found no private-key block, service-role/secret key marker or credential-bearing database URL. This is a targeted preflight, not a claim that every historical Git object received a full secret audit.

A reviewed Git checkpoint is recommended before adding the photo backend. No Git mutation, commit, push or remote operation was performed.

## Verification and owner acceptance status

No photo tests can be reported as passed: upload, actual-byte validation, consent/delivery integration, races and real-photo browser tests are **blocked/deferred** by the prerequisite above. No fresh synthetic account or object was created. No DB migration or Storage policy was applied. The existing private backup was not accessed.

Executed existing regression checks (these are not new photo-feature tests):

- `node --test tests/chat-disclosure.test.mjs tests/profile-discovery-acceptance.test.mjs`: **32 passed, zero failed/skipped/cancelled**. These retain the existing no-photo disclosure, authorization-loss, stale-response and safe command boundaries.
- `node node_modules/typescript/bin/tsc -b`: passed.
- `node node_modules/oxlint/bin/oxlint`: passed, with only the existing unused `privateClient` warning in `tests/rpc-security-test.mjs`.
- `node node_modules/vite/bin/vite.js build`: passed, with the existing >500 kB bundle warning and callback timing notice.
- `git diff --check`: passed; Git also reported existing line-ending notices.

Aggregate protected-data fingerprints were held in memory before/after this inspection and regression run. **Full Auth rows and all other protected sections matched exactly** for this interval; no Auth timestamp exception was needed. Final counts remain six Auth accounts, 30 migrations, zero Storage buckets/objects and zero fixture scopes. No database-writing test or owner acceptance command was executed. The only new source-controlled artifact from this task is this document; runtime source, policies and migration files were not changed.

There is intentionally **no owner photo acceptance command** yet. A command purporting to exercise valid upload and bilateral delivery would be misleading without those paths. Do not substitute the old disclosure acceptance command or privileged raw object insertion. The future single consolidated workflow must exercise real validated uploads, denial before mutual approval, authorized delivery, withdrawal, replacement/removal, Block/expiry, exact object/row cleanup and protected-data preservation.

Stop here. Establish the trusted processing runtime and local execution plan under explicit authorization before resuming Phase A; verify A before proceeding to B. No unrelated phase, deployment or production matching activation was started.
