# Phase 3.1.4-P — local trusted photo-processing prerequisite

Historical Phase P report. Phase 3.1.4A subsequently added owner-only persistence
and two additive migrations (32 total); see [private-profile-photos.md](private-profile-photos.md)
for the current routes, recovery/authorization contract and owner acceptance.

Implemented October 15, 2026. **Local processing is operational; Storage uploads,
stored-photo retrieval and peer-photo delivery remain disabled.** This is not
Phase 3.1.4A or B, nor a production deployment approval.

## Architecture and inventory

The owner authorized exactly one listener: `127.0.0.1:55330`. An exclusive bind
probe succeeded before implementation. Every startup uses that same address and
port with no fallback. No Docker mapping, Supabase port, firewall or Windows
network configuration was changed. The service is explicitly started, not installed
as a daemon and not automatically started by Vite.

Node v24.16.0 runs pinned **Sharp 0.35.5 / libvips 8.18.7**. npm's declared Node
requirement is >=20.9.0. Installed with lifecycle scripts disabled; actual Windows
native JPEG/PNG/WebP decoding was tested. Only Sharp and its dependency graph were
added to `package.json` / `package-lock.json`.

The dedicated Node process was chosen over Edge Functions: it fits the existing
Node tooling and the newly approved loopback service boundary. The existing Edge
Runtime has no project source mount or configured decoder. No Edge container was
changed or assumed to support this native library.

Files:

- `scripts/private-photo/limits.mjs`: fixed limits, routes, local Auth URL, origins.
- `normalize.mjs`: container validation, decode, orientation, resize, normalization.
- `decoder-child.mjs`: bounded stdin, binary stdout, no files or error output.
- `processor.mjs`: one child per decode, output limit, timeout and cancellation.
- `service.mjs`: local HTTP boundary, Auth verification, abuse limits, CLI.
- `vite.config.ts`: exact development proxy; preview proxy disabled.
- `tests/private-photo.test.mjs`: synthetic image, HTTP and proxy-contract tests.
- `tests/private-photo-local.test.mjs`: fresh-fixture real local Auth integration.

Existing fixture creation/cleanup helpers were reused unchanged. No SQL migration,
Storage bucket/policy, profile field, photo UI or disclosure RPC was added/changed.

## Request and authorization contract

Only `POST /api/private-photo/process` is accepted. Its body is raw image bytes;
multipart, JSON, query arguments and other paths/methods are denied. There are no
owner IDs, filenames, destination URLs, filesystem paths or Storage keys in the
request contract. It returns only the caller's normalized upload, immediately,
without retaining it. It does not retrieve any user's saved photo.

The service requires the exact Host `127.0.0.1:55330`, a loopback client, an Origin
of `http://localhost:5173` or `http://127.0.0.1:5173`, and a bounded Bearer token.
It accepts no cookie authentication and emits no CORS permission. Non-browser
clients can forge Origin, so Origin is additional protection, never identity.

The token is checked against **fixed local** `/auth/v1/user` using the existing
publishable/anon key. Redirects are forbidden and requests time out after five
seconds. The result must identify an authenticated, non-anonymous, email-confirmed
user. Authentication is repeated before bytes are returned and must resolve to
the same identity. Failures return only a fixed error, never Auth error bodies.
No service-role key is required, read, installed in a child, or bundled in React.
Auth's own JWT/session semantics apply; there is no claim of custom instantaneous
JWT revocation. This endpoint gives access only to bytes supplied in that request.

Vite proxies only the anchored exact processing path to the fixed loopback target,
with `changeOrigin: true` and 20-second deadlines. Its bypass rejects non-loopback
clients even when Vite itself is used for LAN testing. Other backend paths and
user-selected destinations cannot be forwarded. Preview has no media proxy.
LAN photo processing is intentionally unsupported in this phase.

All responses are `no-store`, `nosniff`, same-origin resource policy, with a
restrictive CSP. Successful responses are `image/jpeg` with a fixed filename.
No public health/media route, signed URL, cache, bucket or object enumeration
exists. All peer/self stored-photo routes fail closed. Already returned image
bytes cannot be recalled or guaranteed erased from the client's memory.

## Decoding and resource bounds

- Maximum original body: **5,000,000 bytes (decimal 5 MB)**, checked both against
  declared length and streamed bytes. Empty bodies fail. Oversized streams may
  receive 413 or a closed connection if the sender is still writing; neither
  reaches the decoder.
- Allowlisted JPEG/PNG/WebP signatures are only a preliminary filter. Sharp must
  parse and fully decode the content with `failOn: warning` and a 16,000,000-pixel
  limit. Width and height are each limited to 8192.
- PNG additionally requires complete bounded chunk framing, valid CRCs, an initial
  IHDR and terminal IEND. Animated PNG control chunks are rejected. WebP's RIFF
  length must match the body. Multi-frame images (including animated WebP) fail.
- EXIF orientation is applied, dimensions fit inside 2048 × 2048 without
  enlargement, transparency is flattened onto white, output is JPEG quality 85.
  No metadata-preserving Sharp options are used. Original EXIF/GPS, ICC, XMP,
  IPTC and arbitrary trailing payload are not copied to output.
- One request in flight across authentication/upload/decode/recheck. No queue;
  busy requests fail 429. Ten attempts per minute globally, at most 16 HTTP
  connections, 8 KiB headers, bounded header/body time, 15-second operation timer.
- One libvips thread, disabled Sharp cache, single child decode, five-second Sharp
  processing timeout and eight-second parent kill deadline; 128 MiB V8 heap cap.
  Child output is capped at 5 MB. Child stderr is suppressed and its environment
  excludes the parent's credentials and `NODE_OPTIONS`.
- All buffers are transient. Input buffers are zeroed where owned; no claim is
  made about every native/internal copy. No temporary files or original images
  are written. Disconnects cancel decoder work and failures do not leave a child
  processing indefinitely.

**Limit:** V8 heap bounds do not limit native libvips memory. Child separation is
not a security sandbox. No Windows Job Object/native RSS hard limit, hostile-codec
fuzzer campaign, large-load benchmark or production resource-isolation proof was
performed. Production use needs OS-level resource isolation and operational abuse
controls. These controls are verified for the bounded, local prerequisite only.

## Verification and preservation

Final targeted suite: **76 passed, 0 failed, 0 skipped** (29 photo tests and 47
existing disclosure/acceptance-diagnostic regressions). Real local Auth integration:
**1 passed, 0 failed, 0 skipped**. Combined unique total: **77 passed**.

The fixtures generate non-identifying images in memory. Tests cover all three
formats, actual GPS tags in input EXIF, metadata absence in output, orientation,
wrong MIME, unsupported types, corrupted/truncated bodies (including final-byte
truncation), CRC failures, compressed over-pixel-limit images, extreme dimensions,
animation, trailing payload, oversized streaming, empty uploads, timeout/abort,
recovery, anonymous/invalid credentials, Origin/Host denial, ownership/path rejection,
no peer delivery, recheck denial, single-flight admission, rate limits and occupied
port rejection. Proxy target/path/LAN bypass are tested as configuration contracts;
an end-to-end browser/proxy upload is deferred because there is no photo UI yet.

The real Auth test uses only newly registered accounts in the existing strictly
scoped synthetic fixture harness. It verifies real password login, authenticated
normalization and denial cases, then signs out and performs provenance-bound cleanup.
Before/after checks matched **all six full protected Auth rows**, profiles,
preferences, legal, safety, participation and input-history data; additional
interests/enrollment/notice/event/receipt fingerprints matched. The **30-entry
migration ledger** and private function definitions matched. Storage buckets and
objects were unchanged. Fixture postconditions passed; no real matching was enabled.
The harness retains strict Auth timestamp equality, with no normalization/exception.

TypeScript, lint, production build and `git diff --check` passed. Existing warnings:
unused `privateClient` in `tests/rpc-security-test.mjs`, >500 kB frontend chunk,
Vite plugin timing notice and Git line-ending notices. No new lint warning remains.

Earlier test iterations are not counted as final passes: sandbox-blocked loopback
connections required an elevated local test run; a forged-Host test used fetch,
which did not transmit that header, and was corrected to raw HTTP; streaming size
rejection can reset a still-writing connection, now tested for both rejection
outcomes and zero decode calls. A direct truncation probe discovered that libvips
accepts incomplete PNG IEND trailers; strict framing/CRC validation fixed this.

## Next-phase boundary

The missing local decoder/authenticated-processing prerequisite is resolved.
**Phase 3.1.4A can resume after owner approval**, using this normalization boundary.
It still must implement and test adult/profile/safety eligibility for photo
activation, private Storage with no raw client upload, immutable owner asset
versions, atomic activation/replacement, exact object cleanup and current-authorized
owner delivery. No such persistence/eligibility contract is implied by this echo-like
processor. Private-bucket/direct-object tests are deferred until those entities
exist. Bilateral peer delivery remains denied until Phase B is separately implemented.

No protected account authentication, backup access, Cloud project access, deployment,
Docker/port reconfiguration, Git commit/push or unrelated phase was performed.

## One bounded owner acceptance workflow

Keep local Supabase running. Port 55330 must be free; stop any manually launched
photo processor first. The test owns and closes that listener and never selects
another port. This workflow runs synthetic image tests and the strictly scoped
fresh-user local Auth test; it requires no photo or credentials from the owner.
It preserves the existing accounts and removes only its own fixtures. On a failed
preservation/cleanup check, stop and retain the sanitized failure for investigation;
do not reset or run broad cleanup.

```powershell
# Run from the repository root.
$previousPhotoMode = $env:PHOTO_LOCAL_SYNTHETIC
try {
  $env:PHOTO_LOCAL_SYNTHETIC = '1'
  node --test --test-concurrency=1 tests/private-photo.test.mjs tests/private-photo-local.test.mjs
} finally {
  $env:PHOTO_LOCAL_SYNTHETIC = $previousPhotoMode
}
```

Expected: 30 tests pass, zero failures/skips, and sanitized confirmation of full
protected-row equality, 30 unchanged migrations, unchanged Storage and cleanup.
No browser URL is required. For later developer integration the explicit service
launcher is `node scripts/private-photo/service.mjs --local-photo-processing`;
there is deliberately no upload UI or photo-management route yet.

Reference: [Sharp installation](https://sharp.pixelplumbing.com/install/),
[input limits](https://sharp.pixelplumbing.com/api-constructor/),
[output/metadata behavior](https://sharp.pixelplumbing.com/api-output/).
