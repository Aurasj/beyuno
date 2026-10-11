# Password recovery implementation and verification

## Flow

- `/forgot-password` validates email and calls the existing client's `resetPasswordForEmail`, with `${window.location.origin}/reset-password` as `redirectTo`. Account-specific responses use the same generic confirmation. Network, rate-limit, and service failures show safe errors.
- The existing implicit Supabase SDK remains the only credential processor. The single auth store subscribes immediately after client construction, before React mounts. It retains `PASSWORD_RECOVERY` even when no React subscriber exists yet.
- A non-secret `type=recovery` callback hint is captured before SDK initialization. The hint alone never authorizes a reset: a matching SDK recovery event and current verified user are required. Initialization waits for the SDK's queued event before normal routing is allowed.
- Recovery events route `/auth/callback`, Login, and protected pages to `/reset-password`, bypassing onboarding resolution. Normal email confirmation still uses the existing profile-based destination resolver.
- Reset permission is held only in memory, belongs to the recovery user, expires after 15 minutes, and is revoked on sign-out, session change, unmount, failure, or successful update. A `sessionStorage` flag stores only whether recovery was interrupted; it can block access, never authorize a reset. Refresh requires a new emailed link.
- Signup and reset share the same password validator. The store verifies the current user before `updateUser({ password })`, blocks concurrent requests, consumes permission on success, then requests global sign-out. A sign-out failure offers a retry without updating the password again. After sign-out the user logs in normally with the new password.
- Callback query strings and fragments are removed using history replacement only after SDK initialization. No credential parsing, custom token storage, raw-error rendering, or secret logging was added.

## Files

Created:

- `src/auth/recovery.ts`
- `src/pages/ForgotPasswordPage.tsx`
- `src/pages/ResetPasswordPage.tsx`
- `tests/load-ts.mjs`
- `tests/password-recovery.test.mjs`
- `tests/recovery-pages.test.mjs`
- `docs/password-recovery.md`

Modified:

- `src/app/router.tsx`
- `src/auth/AuthProvider.tsx`
- `src/auth/auth-destination.ts`
- `src/auth/auth-store.ts`
- `src/auth/useAuth.ts`
- `src/components/AuthResolution.tsx`
- `src/lib/signup.ts`
- `src/lib/supabase.ts`
- `src/pages/LoginPage.tsx`
- `tests/auth-callback.test.mjs`
- `tests/auth-session.test.mjs`
- `tests/protected-routing.test.mjs`

## Automated verification

- `node --test tests/*.test.mjs`: 79 passing tests, no failures. Auth operations are mocked; no users, emails, or password changes were made.
- `npm run build`: passed, including `tsc -b`. Vite reports a JavaScript bundle larger than 500 kB.
- `npm run lint`: no errors; existing unused `privateClient` warning in `tests/rpc-security-test.mjs`.
- Existing database integration scripts ending in `-test.mjs` were intentionally not run: they authenticate against and mutate local test records. Signup, Login, session, callback, and routing unit tests all ran.
- Browser/email delivery and real password changes were not executed automatically.

## Manual verification with local Supabase and Mailpit

Use an existing confirmed local test account. Do not use a production account.

1. If local Supabase is not already running, run `supabase start` from the repository. Do not reset or push the database. Confirm its API is `http://127.0.0.1:54321` and Mailpit is `http://127.0.0.1:54324`.
2. Run `npm run dev -- --host localhost --port 5173 --strictPort`. Use `http://localhost:5173`, not `127.0.0.1:5173`: the existing redirect allowlist explicitly contains `http://localhost:5173/reset-password`.
3. Open `http://localhost:5173/login`, choose **Forgot password?**, and test an empty and malformed email. Neither should send a request. Submit the existing account's email and confirm the generic success message.
4. Open Mailpit at `http://127.0.0.1:54324`, select the latest password-recovery email for that account, and follow its reset link. Expect `/reset-password` with a new-password field, not onboarding or Today. After loading, the address bar must contain no authentication query parameters or fragment. Never copy tokens into logs, screenshots, or reports.
5. Try a short password and passwords missing uppercase, lowercase, or a digit. Check the eye toggle and keyboard navigation. Enter a new compliant password and submit once. Expect **Password updated**, completed sign-out, and **Back to Login**. The old password must fail and the new password must work.
6. After successful Login, directly open `/reset-password` without an email link. The reset form must be unavailable even though the ordinary session is valid.
7. Request a fresh recovery email. Open it, then navigate within the app to a protected route before submitting: it must return to reset without exposing private content. Refresh the reset page: it must require a new link. Request another email to continue.
8. Reopen an already consumed Mailpit verification link: expect a safe invalid/used-link state. To test server expiry without configuration changes, leave a fresh link unopened beyond the configured `auth.email.otp_expiry` (currently 3600 seconds), then follow it. To test the shorter UI grant, open a fresh valid recovery link and wait over 15 minutes before submitting.
9. Visit `/reset-password#type=recovery` with an ordinary session. A URL label alone must not produce a reset form. Do not fabricate or paste real bearer tokens for this test.
10. In browser developer tools, temporarily block only the Auth logout request during a reset. If the password update succeeds but logout fails, expect the sign-out retry button, not a second password form. Unblock the request and finish signing out. Also verify a disconnected recovery-email request produces a safe connection error.
11. Repeat normal signup/email confirmation using a separate disposable local test account if needed. Its confirmation link must still route through `/auth/callback` to onboarding. Check ordinary Login, Logout, session refresh persistence, protected routes, and browser Back after Logout.

## Security boundaries and limitations

Supabase Auth validates the email link and authorizes password updates; RLS remains the database security boundary. The frontend recovery gate prevents accidental use of an ordinary session but is not a replacement for server-side authorization. The implicit flow still uses bearer credentials handled by the SDK; this task does not switch flows or provide a new server-enforced recovery-only token type.

Global sign-out revokes refresh sessions. Already-issued access tokens may remain usable until their expiry; this is an existing Supabase limitation, not immediate universal token revocation. No database, RLS, environment values, email templates, or production configuration were changed.

Refresh deliberately discards reset permission. If session storage is unavailable, refresh still cannot restore reset permission, though the extra interrupted-flow navigation flag cannot be retained. If recovery succeeds but the response is lost, request a new link before retrying instead of assuming the password is unchanged.
