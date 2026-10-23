# Local development VAPID preparation

Prepared on 2026-10-23 for `beyuno-linux-fresh`. The owner reports migration 55 installed and verified: ledger 55, Realtime 2.143.4, data preserved, push disabled/unconfigured/empty. This task did not query or modify the live database.

## Completed locally

- Generated one persistent P-256 VAPID pair with the installed, pinned `web-push` 3.6.7 helper using Node's cryptographic randomness. No key values were printed. Existing keys were absent; no keys were rotated or overwritten.
- Secret file: `/home/developer/.local/state/beyuno-push/vapid.json`, UID 1000, regular single-link file, mode **0600**, canonical directory mode **0700**. The existing credential-location verifier confirms storage outside this repository and any other Git working tree. The private key is stored only in this file; it is not an environment variable, frontend source, log or temporary shell argument. Keep it private and persistent; losing it would require separately reviewed device re-enrollment.
- Contact subject: `https://beyuno.invalid/local-development`. This is an intentionally non-resolving development placeholder, not a personal email, controller address, callback or operational contact. `.invalid` is [reserved by IANA](https://www.iana.org/assignments/special-use-domain-names/). It meets the installed library's HTTPS-subject validation; this does not prove provider acceptance or a reachable contact. Any real contact or public deployment requires an owner decision. [VAPID's contact model](https://datatracker.ietf.org/doc/html/rfc8292#section-2.1) should be reviewed before non-development delivery.
- Appended only `VITE_WEB_PUSH_PUBLIC_KEY` to the existing **0600**, Git-ignored `.env.local`. Preserved all existing contents and confirmed the Linux Supabase URL/public Auth configuration still matches. The private key is absent from this file. Existing `.env.*` and VAPID filename ignore rules already cover these artifacts; no ignore rules were weakened.
- The new Vite variable is an optional **development-only public-key pin**. `get_my_notifications()` remains the authoritative source of availability and the subscription key. Disabled/unconfigured responses stay disabled with `public_key=null`; the Vite pin cannot supply a fallback or enable/register anything. Once the server is explicitly configured later, a mismatched key fails closed. Production builds ignore this development pin.
- Extracted the existing worker key loader into `scripts/push/config.mjs`, used by live execution and the configuration-only command. Canonical paths, outside-Git checks, directory ownership/mode, `O_NOFOLLOW`, file owner/mode/type/link count/size and the matching P-256 pair remain checked. No Windows workflow or migration was changed.
- Added an early-return `--check-config` mode. It verifies local invocation identity, installed dependency/package/lock versions, supported Node, transport/debug overrides and the private key file. It has **no runtime inspection, SQL, sender construction, schedule/timer or notification dispatch**. It needs no TTY because it is offline; `--linux-worker` retains its original owner-terminal and runtime/receipt gates. Debug/proxy/TLS overrides are rejected to prevent future HTTP diagnostics from exposing headers or endpoint capability URLs.

## Safe configuration-only command

```sh
cd /home/developer/Projects/beyuno
node scripts/push-notifications.mjs --check-config /home/developer/.local/state/beyuno-push/vapid.json
```

Actually executed successfully:

- `code: PUSH_LOCAL_CONFIG_VERIFIED`
- Node `v26.12.0`, `web_push: 3.6.7`
- `permissions: owner_only_outside_git`
- `contact: reserved_development_placeholder`
- `runtime: not_inspected`, `database: not_accessed`
- `scheduler: not_started`, `external_notifications: not_dispatched`

This confirms file/dependency/crypto preparation, **not** full live worker readiness. Server configuration is still disabled/unconfigured according to the last owner report; a real worker is expected to reject that state. No VAPID public key was enrolled in the database, no setting was enabled, no device was subscribed and no queue was processed by this task.

If Vite did not pick up its environment-file change, the owner can restart the existing frontend with `npm run dev`. No Supabase/Docker restart or photo-service recovery is needed. Notifications should remain unavailable until separately approved server configuration; normal application use remains available.

## Database/subscription state

No Docker, SQL, Supabase Auth/Storage or push-provider request was executed. Therefore this task made no changes to subscriptions, preferences, viewing leases, intents, cooldowns, deliveries, accounts or application records. Current concurrent database state was **not independently reverified**. For an independent owner-executed read-only confirmation of the existing installation's disabled/unconfigured/empty state, reuse:

```sh
node scripts/push/install.mjs --verify-read-only
```

Require `PUSH55_READONLY_VERIFIED`, ledger 55, project `beyuno-linux-fresh`, `push: disabled_unconfigured_empty`, and `external_notifications: not_dispatched`. Do not invoke the worker to check configuration: the worker performs database writes and may deliver notifications once enabled.

## Later controlled test — separate explicit approval required

The stricter single-request/disposable-only test is now specified in
[controlled local push preparation](beyuno-push-controlled-test.md). Its guarded
enrollment and one-shot commands replace the continuous-worker suggestion below
for that test. The historical workflow below is not a guarantee of one dispatch
and must not be used for the currently requested controlled test. A fresh
unmatched disposable account alone is insufficient: existing delivery eligibility
requires an authorized conversation. Existing valuable scenario data must not be
used or replaced to satisfy that prerequisite.

1. Reconfirm the current runtime/55 ledger, disabled empty state and local frontend origin. Review the development subject's suitability for the chosen provider; do not invent a real contact address or rotate the pair.
2. Review an exact local public-key enrollment/configuration operation. Copy only the public component into `private.notification_config`, keep origin `http://localhost:5173`, and enable delivery only when the controlled test is approved. The generated Vite pin is not a substitute for this database configuration. Do not print the private JSON or put secrets in SQL/command arguments.
3. Restart Vite if needed. On one explicitly approved recipient device/session, use Settings' explicit permission/enrollment action. No other account/device should be enrolled. This creates subscription/preference records and is not authorized by the current preparation.
4. Choose a window **outside 18:00–18:30 Europe/Bucharest** to avoid starting the reminder scheduler during a one-message test. Avoid matching publication and unrelated senders; check the intended conversation is active/authorized and the recipient is not actively viewing that exact chat, which would correctly suppress push.
5. Only after delivery approval, start the existing `npm run push:linux-worker -- /home/developer/.local/state/beyuno-push/vapid.json`, send one approved normal message, inspect the generic notification and its authorized click destination. No synthetic account or match is required. Provider acceptance is not proof of display.
6. Stop the Node worker normally after the test. Inspect delivery/uncertainty outcomes without automatic retry, then disable notifications and remove only the test device through the existing controls if that cleanup is approved. Do not reset Docker, delete arbitrary queue records or run broad cleanup.

**GO for completed offline/local credential preparation. NO-GO for delivery until server configuration, device enrollment and worker/test execution are explicitly approved.** Hosted worker transport, real operational contact, HTTPS/mobile verification and public deployment remain separate work.

## Verification and exact file inventory

- **64 focused tests passed**, zero failures/skips: 8 new configuration tests, existing 27 push tests, 11 migration-wrapper tests and 18 Realtime/chat regressions. File tests use only newly owned temporary fakes and remove only those fakes. VAPID signing and AES128GCM request construction were tested offline without calling `sendNotification`.
- TypeScript/Vite build passed; the existing large-chunk advisory remains. Lint passed with only the pre-existing unused `privateClient` warning.
- Actual generated private-key value is absent from `.env.local`, built browser JavaScript and the Git index. The development public-key pin is also absent from the production bundle. Ignore checks passed. Syntax, whitespace and migration/source integrity checked.

Source/documentation changes in this preparation only:

- `scripts/push/config.mjs` (new): shared secure loader, dependency compatibility and development subject constant.
- `scripts/push-notifications.mjs`: reuse loader; explicit offline check mode; reject unsafe transport/debug environments.
- `src/notifications/notification-service.ts`: optional Vite development public-key consistency pin; server authority preserved.
- `tests/push-config.test.mjs` (new): focused file/crypto/CLI/pin regressions.
- `docs/beyuno-push-local-preparation.md` (new): this record and future gates.
- `docs/beyuno-web-push-pwa.md`: current status/link; historical evidence remains qualified.

Local-only artifacts: new private key file/directory outside Git and updated ignored `.env.local` containing only the public VAPID pin in addition to its existing frontend configuration. No package or migration changes, private approval/receipt edits, commits, pushes or deployment.
