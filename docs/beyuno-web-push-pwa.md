# Web Push and PWA foundations — pending migration 55

Current owner-reported status: migration 55 is installed and verified locally, with
push disabled/unconfigured/empty. Local development keys and an offline validation
command are now prepared; see [local VAPID preparation](beyuno-push-local-preparation.md).
The foundation/installation-preparation records below describe their historical phases.

Implemented offline on 2026-10-23. **Not installed, configured, started or tested against live services.** Existing accounts, scenario data, runtime receipts and approval files were not changed. Matching publication remains sealed. This is a local-rehearsal foundation, not authorization for production activation.

## Components and behavior

- `20261022040000_web_push_notifications.sql` adds seven private, RLS-enabled tables: configuration, global preferences, session-bound subscriptions, viewing leases, server-created intents, message cooldown windows and delivery records. Browser roles and `service_role` receive no table access. Authenticated RPCs operate only on the verified current account/session after onboarding; the worker has five fixed capabilities through a NOLOGIN role.
- AFTER triggers enqueue message and completed/published-round intents in the originating transaction. A rolled-back operation produces no intent. No HTTP occurs in a trigger. Enqueue exceptions emit fixed warnings; they do not report provider delivery or invoke initialization. An exceptional enqueue failure can lose that alert; persisted messages still remain available through existing chat RPCs. There is no historical backfill.
- Worker checks current recipient/session, both accounts, Block/safety, deletion, suspension, conversation membership, expiry, Connection and released-round provenance using migration 54's existing eligibility predicate. It checks again immediately before HTTP. Subscriptions created after an event cannot receive it.
- First eligible message opens a fixed five-minute recipient/conversation window across all devices. Further message events in that window are suppressed. Retries retain the same delivery ID; no sliding extension. Duplicate device delivery is bounded by server leases and service-worker deduplication.
- An open, visible, focused, online chat renews its tab-specific viewing lease every 15 seconds, only with recent successful authorized chat synchronization. Leases expire after 45 seconds and suppress alerts across that recipient's devices. Hidden/unmounted tabs release their own lease; no client hint grants chat access. No viewing rows are created while notifications/configuration are disabled. A crashed tab can suppress alerts until its lease expires; this is bounded, not perfect presence.
- Reminders use PostgreSQL `Europe/Bucharest` timezone conversion (including DST), due at 18:00. Catch-up/retries stop at 18:30 or authoritative expiry, whichever is earlier. Only active temporary conversations are eligible; Keep/Let go decisions are not inspected. A user who enables after today's reminder time does not receive that historical reminder.
- Worker expansion and claims serialize through the existing lifecycle advisory gate. HTTP runs after commit without holding that lock. Up to four attempts; known 429/5xx responses back off 30/60/120 seconds within event validity. Invalid 404/410 subscriptions are removed exactly. Transport timeouts, crashed leases and unacknowledged results remain uncertain and are not automatically redelivered. Ordinary expired records are pruned after a one-day operational window; uncertain records are retained for review until account/session erasure cascades remove them. This technical queue lifetime does not establish a legal retention policy.
- Encrypted payload is exactly `{v:1,id:<opaque-delivery-UUID>,binding:<opaque-device-UUID>}`. It includes no user/session UUID, conversation ID, identity, body, count, photograph or disclosure data. Notification text is always “Open Beyuno to check for updates.” Provider acceptance does not prove display or reading. OS/browser delivery, and already dispatched notifications after revocation, cannot be recalled reliably.
- Service worker has no fetch handler or response cache. Its IndexedDB stores only local account/session UUID selectors, a device binding and at most 100 recent delivery IDs, never tokens, endpoints or private content. Binding checks reject queued old-account pushes/clicks. Clicks open the fixed same-origin `/app/notification/<UUID>` route; an authenticated RPC resolves only the current account's allowed Today/chat destination. Existing Login and onboarding gates remain in force.
- Today offers an opt-in only after onboarding; permission is requested only from an explicit click. Declined/dismissed offers are not repeatedly shown. Settings has one global off switch and explicit device enrollment. Turning notifications back on cancels old pending alerts and resumes future events only. Local logout clears/unsubscribes the device before ordinary Auth signout, with a three-second bound; server session eligibility remains authoritative. Other authorized devices remain independent. Account switching requires a fresh explicit device enrollment.
- Deletion's queued state disables exact-account subscriptions and intents. Its existing transition to `retention_review` removes that account's notification records inside the same transaction. No deletion-worker interface, photograph handling or historical migration is replaced. Own-data export adds only notification enabled/dismissed flags and an active-device count, never endpoints or keys.

## Commands and remaining operational gates

Safe offline regression:

```sh
npm run push:test
npm run build
npm run lint
```

**Next step, after owner review:** run the existing isolated disposable validator's new explicit mode in the owner's Docker-enabled terminal:

```sh
node scripts/validate-privacy-disposable.mjs --run --push55
```

This command has **not** been executed here. It reuses the existing nonce-owned tmpfs PostgreSQL 17/Auth/Storage/native Realtime bootstrap, original 51 migrations and validated 52–54 path. It creates no host ports or live-project mounts. Identity is checked before every SQL dispatch; cleanup remains limited to its owned disposable resources. It does not contact push providers. Expect the prior P52/P53/P54 results plus:

- `P55_PASS_RPC_AND_PRIVATE_BOUNDARIES`
- `P55_PASS_COOLDOWN_AND_VIEW_SUPPRESSION`
- `P55_PASS_REVOCATION_AND_NO_REPLAY`
- `P55_PASS_ROLLBACK_AND_EXACT_DELETION`

Final requirements are `disposable_sql_passed`, `liveProject: not_accessed`, and `cleanup: verified_removed`. On failure, preserve its private run record and do not retry automatically. These SQL checks are prepared, not proven. Timing/DST boundaries, concurrent workers, provider delivery and native-device behavior still require separately approved verification; the SQL file does not claim those results.

Only after disposable SQL validation and separate installation approval should an installer be reviewed for the exact **54 → 55** ledger, existing runtime identity and preservation comparison. This task adds **no live installer or automatic schema activation**. Dev Mode recognizes exactly pinned 51/52/53/54/55 ledger states without rewriting any scenario identity. Old migration-specific verification commands intentionally continue requiring their own exact ledger. Existing digest-based acceptance approvals must be reviewed against their source closure; none were silently renewed.

After separately approved installation/configuration, the explicit local worker command will be:

```sh
npm run push:linux-worker -- /home/developer/.local/state/beyuno-push/vapid.json
```

**Do not run it yet.** It performs notification-table writes and outbound Web Push requests. It requires the ordinary UID-1000 owner terminal, existing enrolled Linux daemon/database/receipts, exact 55 ledger and source hash, disabled production matching, and configured origin `http://localhost:5173`. It rechecks runtime identity before each fixed database operation, uses the existing controlled Docker/psql adapter, and polls idle work at approximately one second plus runtime-check overhead; reminders tick every 30 seconds. It starts no Docker resources, helpers or HTTP server.

Owner must first generate one persistent VAPID pair privately with the pinned `web-push` library, select an actual approved contact subject (`https:` or `mailto:`), and store `{publicKey, privateKey, subject}` as a regular, single-link 0600 file in a canonical owner-only 0700 directory outside every Git working tree. No keys were generated or printed by this task. Worker checks the matching P-256 pair, file identity and permissions, and rejects ambient proxy/TLS-weakening overrides. The public key alone must subsequently be enrolled in private notification configuration together with the exact local origin. Configuration starts disabled; changing a key/origin while bindings exist is rejected. No frontend VAPID environment variable or service-role key is needed.

Hosted delivery remains an **operational blocker**: this local adapter deliberately requires the reviewed rootful Linux runtime and `session_user=postgres` plus the narrow NOLOGIN role. Do not put Docker/postgres credentials in public functions or reuse that transport on a public host. A hosted, least-privilege worker transport and credential/role contract require separate review. No such credentials, account, DNS, deployment, production configuration or service has been provisioned.

Deploy only Vite's `dist`, over HTTPS on the chosen approved origin. Serve `/sw.js` and the manifest directly (not the SPA fallback), revalidate the worker script, retain SPA routing for opaque notification links, and keep Auth callbacks restricted to the actual deployment origin. Node delivery controls never enter the frontend bundle. Review CSP and outgoing provider access at deployment. Known endpoint hosts are FCM, Mozilla Push and Apple Push; unknown providers fail closed. Do not promise support for every browser-specific push service.

WebKit requires iOS/iPadOS 16.4+ Home Screen web apps and an explicit user action for permission: [WebKit platform requirements](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Desktop/Android use feature detection; HTTPS is required except trusted localhost. LAN HTTP testing on an iPhone is insufficient. The original favicon was resized for installation icons; no visual redesign. No offline/private-content caching is implemented. [Pinned Node Web Push API](https://github.com/web-push-libs/web-push) handles standard encrypted delivery.

## Verification recorded

- Explicit offline inventory: **295 passed, zero failures/skips**, including **27 new push tests**. Fakes cover endpoint/TLS restrictions, narrow dispatch, last-moment revocation, uncertainty, safe return paths, verified identities, device enrollment, cross-account binding disposal, view lease disposal, generic/deduplicated service-worker behavior, own export and the disposable SQL constructor. SQL source assertions are contract checks, not PostgreSQL execution.
- TypeScript + production build passed; Vite retains the existing large-chunk advisory.
- Lint passed, with only the existing unused `privateClient` warning in `tests/rpc-security-test.mjs`.
- Node syntax checks, diff whitespace checks and source pins checked. Original 51 migrations, legal seed/config and approved 52/53/54 candidate hashes remain unchanged.
- `web-push` is exactly pinned to 3.6.7 in package/lock; install used `--ignore-scripts` and reported zero vulnerabilities. No production keys, endpoints or receipts were created.
- No Docker, SQL, Auth/Storage/provider HTTP, live browser acceptance, migration installation, worker execution or production activation occurred.

Migration 55 SHA-256:

`441f46324ff2fe6b3c083c404dbd9f70d0768a293e13cb035808d447c83cb774`

**Readiness: GO for owner review/offline source checkpoint; NO-GO for live installation or public enablement until the above validation and operational gates pass.**

## Changed-file inventory for this phase

Existing uncommitted work is preserved. Only this phase's changes are listed:

| Files | Purpose |
| --- | --- |
| `.gitignore` | Defensive exclusions for VAPID JSON files; outside-Git storage remains mandatory. |
| `package.json`, `package-lock.json` | Pinned server dependency, explicit worker and focused-test commands. |
| `index.html` | Manifest, existing-artwork install icon, theme metadata and Beyuno title. |
| `public/manifest.webmanifest`, `public/sw.js` | Optional PWA and private-content-free push/click handling. |
| `public/pwa-192.png`, `public/pwa-512.png`, `public/apple-touch-icon.png` | Resized existing favicon, no redesign. |
| `supabase/pending-migrations/20261022040000_web_push_notifications.sql` | Pending private server contract. |
| `scripts/linux-dev/schema.mjs` | Explicit additional 55 pin and ledger hash support; earlier states unchanged. |
| `scripts/push-notifications.mjs` | Explicit fixed-runtime Linux CLI; private file and transport checks. |
| `scripts/push/delivery.mjs`, `scripts/push/worker.mjs` | Encrypted generic sending, retries, admission and uncertainty handling. |
| `scripts/push/disposable.mjs`, `scripts/push/disposable.sql` | Focused extension of existing disposable SQL validation. |
| `scripts/validate-privacy-disposable.mjs` | Explicit `--push55` inventory; existing identity/cleanup mechanisms retained. |
| `src/notifications/notification-service.ts`, `src/notifications/device.ts` | Verified own-account RPCs and browser/session-bound subscription lifecycle. |
| `src/notifications/NotificationControls.tsx`, `src/notifications/view-lease.ts` | Opt-in/global switch and bounded exact-conversation viewing hint. |
| `src/auth/AuthProvider.tsx` | Auth lifecycle cleanup outside synchronous SDK callbacks. |
| `src/auth/return-path.ts`, `src/app/router.tsx`, `src/pages/NotificationRedirectPage.tsx` | Exact opaque-ID return route, existing guards, server-authorized resolution. |
| `src/pages/TodayPage.tsx`, `src/pages/SettingsPage.tsx` | Minimal opt-in and settings placement. |
| `src/chat/chat-contract.ts`, `src/chat/chat-transport.ts`, `src/chat/ChatWindow.tsx` | Optional view lease; existing message RPC/state logic unchanged. |
| `src/privacy/privacy-service.ts` | Strict optional own-notification export metadata. |
| `tests/push-notifications.test.mjs` | Focused fake-only regressions. |
| `docs/beyuno-web-push-pwa.md`, `docs/beyuno-linux-portability.md` | Scope, limitations, commands, evidence and next gates. |

## Future manual verification, after separate installation/delivery approval

1. Use two already authorized conversations/sessions; enable only through an explicit browser action. Check unsupported/denied permission leaves Auth/chat/navigation usable. Confirm a dismissed offer does not return repeatedly.
2. Subscribe two devices for one account; send from the other account. Verify generic alerts on both, authorized navigation, and no extra alerts in that recipient/conversation's five-minute window. Verify another conversation is independent.
3. Keep the exact chat focused: no alert; hide/close it, allow the bounded lease to expire, then check a later eligible event. Verify a different tab/conversation does not suppress unrelated alerts.
4. Toggle globally off/on: queued historical events do not replay. Log out/switch account: old queued pushes/clicks cannot open the former account's conversation. Do not use protected or unrelated accounts for deletion tests.
5. Validate both Bucharest DST offsets and the 18:00–18:30 reminder window in disposable tests before observing a real daily reminder. Include both Keep and Let go with still-active temporary conversations; exclude expired/Connection conversations.
6. Test browser closed, network loss, provider rejection, a killed worker and read-only uncertainty inspection. Do not interpret `accepted` as delivered, clear uncertain records automatically, or retry arbitrary deliveries. Real Android and iPhone Home Screen tests remain required before claiming platform acceptance.

## Migration 55 installation preparation update

The owner subsequently reported all four P55 disposable SQL categories passed with
verified cleanup. A fixed installer and read-only preflight/postcheck are now prepared
in [the local migration-55 review](beyuno-push-migration-review.md). The earlier
foundation's “no installer” and pending-disposable statements describe that earlier
stage; they are superseded by this update. The candidate hash is unchanged. No live
preflight or installation was executed here, and notifications remain unconfigured.
The installer's new preservation wrapper has offline verification only; the owner's
SQL evidence is not silently represented as execution of that wrapper.
