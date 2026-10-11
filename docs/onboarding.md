# Profile onboarding, version 1

## Schema and permissions inspected

The two existing migrations define `public.profiles` and the no-argument `public.complete_onboarding()` RPC. The RPC returns `void`, invokes `private.finish_onboarding()`, and uses `auth.uid()` to set completion only for an eligible, fully populated profile. It is idempotent for already-completed users.

The frontend writes only `first_name`, `gender`, `gender_custom`, `city`, and `bio`. It does not read or write birth date, legal acceptances, IDs, or profile timestamps as form fields. Every profile operation obtains the current user through `auth.getUser()` and verifies it matches the AuthProvider user for this wizard. Profile reads and updates are filtered by that ID and remain subject to RLS. Updates also require `onboarding_completed_at IS NULL`.

Validation follows the existing constraints:

- First name: required, trimmed, 1–50 characters.
- Gender: exactly `man`, `woman`, `non_binary`, `self_describe`, or `prefer_not_to_say`.
- Custom gender: required for `self_describe`, trimmed, 1–100 characters; otherwise saved as `NULL` in the same update as gender.
- City: required, trimmed, 1–100 characters. No geolocation or exact address.
- Bio: optional, at most 500 characters, including whitespace. An explicitly skipped bio is saved as an empty string. Character counts use Unicode code points, matching PostgreSQL `char_length` rather than JavaScript UTF-16 length.

The UI also rejects blank whitespace-only required answers and unsupported NUL characters. It does not impose an ASCII-only name rule or invent dating preferences.

## Persistence and completion

The wizard loads the existing profile before enabling inputs. Each Continue saves only the current step. Returning to onboarding resumes at the first missing answer; a saved empty bio is distinguished from an untouched `NULL` bio. Back and review editing preserve the current in-memory answers. A failed save keeps the user on that step and retains their input. Reload saved answers is an explicit action that discards unsaved edits.

Complete profile validates the whole draft, checks whether completion already succeeded, persists all five editable columns, calls `complete_onboarding()` without arguments, and rereads the profile to confirm completion. No direct timestamp update is issued. If the RPC response was lost after committing, retry detects the completed row instead of rewriting it.

Successful completion navigates to `/app/today` with replacement. AuthResolution now invalidates its cached decision when crossing between onboarding and app guards. This prevents a reused guard component from sending a newly completed user back to onboarding. Existing guards still block incomplete users from app routes and completed users from onboarding.

Saved answers survive refresh or logout. Edits not submitted through Continue or Complete profile are held only in memory and are not promised to survive leaving the wizard, refreshing, or an authentication transition that remounts it. No personal draft data is added to browser storage. Concurrent tabs are not merged; users should finish onboarding in one tab.

## Files for this task

Created:
- `src/onboarding/profile.ts`
- `src/onboarding/profile-service.ts`
- `src/onboarding/onboarding.css`
- `tests/onboarding-profile.test.mjs`
- `tests/onboarding-wizard.test.mjs`
- `docs/onboarding.md`

Modified:
- `src/pages/OnboardingPage.tsx`
- `src/components/AuthResolution.tsx`
- `tests/auth-callback.test.mjs`

## Verification

The mocked/unit suite has 97 passing tests, including existing authentication and recovery regressions. TypeScript/build pass. Lint has only the pre-existing unused-variable warning in `tests/rpc-security-test.mjs`. Vite warns about a bundle larger than 500 kB.

No live user records were changed during verification. Legacy database integration scripts were not run: they mutate test records, and the old `onboarding-test.mjs` also attempts a birth-date update that this feature deliberately excludes. Browser initialization failed in the available tool, so visual and live-backend verification remain manual.

## Manual browser checklist

1. Start the existing local Supabase instance if needed, then run `npm run dev -- --host localhost --port 5173 --strictPort`. Log in at `http://localhost:5173/login` with an existing incomplete local test account.
2. Verify that onboarding contains one question at a time, a five-step progress indicator, visible keyboard focus, and working radio keyboard navigation. Check desktop and a narrow mobile viewport, plus reduced-motion settings.
3. Test empty/over-limit first name and city values. Test all five genders. Select Let me describe, test its required description and 100-character limit, then switch to another gender. Confirm the stored custom description becomes NULL after saving.
4. Continue through two steps, refresh, and confirm saved answers remain and the wizard resumes at City. Try Logout/Login and confirm the same. A typed answer that was not submitted is not saved.
5. Enter a bio, inspect the counter, test over 500 characters, and test an optional empty bio. Review all four answers, edit each one, and verify Save and review returns to Review.
6. Disconnect the network before Continue. Confirm the error is safe, the answer stays in the input, and the step does not advance. Reconnect and retry. Quickly press Continue twice and confirm only one save is made.
7. On Review, inspect network requests while pressing Complete profile. Expect only editable profile fields in the UPDATE, then a call to `/rest/v1/rpc/complete_onboarding` without user-supplied arguments, then a profile read. No birth-date, legal-record, or timestamp UPDATE should appear.
8. Confirm navigation to `/app/today` without a redirect loop. Refresh and directly visit `/onboarding`; the completed account must return to Today. A separate incomplete account visiting `/app/today` must return to onboarding.
9. Test a failed completion RPC with browser request blocking. Answers should remain saved, Review should remain visible, and retry should work after unblocking. If a completion response is lost, retry should recognize the already-completed row.

The Today page remains its existing placeholder; matching and other profile features are outside this task. No migrations, database policies, environment files, cloud settings, dependencies, commits, or pushes were changed.
