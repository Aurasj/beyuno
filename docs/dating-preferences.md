# Dating preferences: Phase 1

Permanent preferences live in `public.dating_preferences`, one row per auth user. A valid row means configured; no row means not configured. All fields are required and constraints prohibit partial records. `preferencesConfigured` is the reusable frontend check, not a matching authorization decision. Profile onboarding stays independent; Today and private account pages remain accessible without preferences.

The five stored gender categories are exactly `man`, `woman`, `non_binary`, `self_describe`, and `prefer_not_to_say`. The latter is not `prefer_not_say`. The later synthetic matching prototype uses explicit reciprocal selection for all five categories, including self-described and undisclosed identities. Custom descriptions are not enums; do not infer gender or parse free text into categories. See [the prototype notes](matching-prototype.md).

Both inclusive age bounds are integers from 18 to 120. 120 is an explicit supported product boundary, shared by database and UI, not a geographic or matching restriction. No location constraints are stored.

Future temporary expansions must be separate records, require explicit consent on both sides where relevant, and never overwrite these permanent preferences. Expansions expire after the current matching day. The later prototype requirements specify a 19:55 Europe/Bucharest cutoff and 20:00 target publication, with a full 24-hour conversation if publication is delayed. Actual scheduling, consent expiration, and delayed-round interactions remain future implementation work; the prototype uses explicit simulated round IDs only.

Future server-side eligibility must verify confirmed authentication, completed profile onboarding, and a valid permanent preference row, alongside any future safety/availability rules. Pairing must consider reciprocal gender and age compatibility and equitable distribution; configured preferences alone do not guarantee eligibility or a match.

| Intention | Long-term | Casual | Figuring out |
| --- | --- | --- | --- |
| Long-term | Compatible | Incompatible by default | Compatible |
| Casual | Incompatible by default | Compatible | Compatible |
| Figuring out | Compatible | Compatible | Compatible |

Long-term/casual expansion may only be introduced with explicit reciprocal consent. This phase implements no compatibility algorithm, consent persistence, ranking, pairing batches, daily expiration, or fairness scheduling.

Client grants allow only own-row SELECT, INSERT of the owner and preference fields, and UPDATE of preference fields. Owner IDs and timestamps cannot be updated by clients. RLS scopes reads/writes to `auth.uid()`. No DELETE permission or public endpoint is provided. Updates use server-maintained timestamps. The form uses separate INSERT/UPDATE so UPDATE privileges on user_id are unnecessary. A concurrent first save may fail with a uniqueness conflict; retry reads the existing row and updates it. Concurrent edits use last successful write wins.

## Local verification

Migration: `20261011160000_create_dating_preferences.sql`. Apply additively only; never reset the existing database to install this feature. The implementation session applied it in a transaction to `supabase_db_dating-app` and recorded it in local migration history. No cloud operation was performed.

Run the regression suite including the local transactional database test in PowerShell:

```powershell
$env:RUN_LOCAL_PREFERENCES_DB_TESTS = '1'
node --test tests/*.test.mjs
npm run build
npm run lint
```

The database test requires the local Docker database and two existing accounts. It uses authenticated/anonymous PostgreSQL roles and JWT subject claims, and rolls back all fixture changes (including any temporarily isolated preference rows). It does not create accounts, change profiles, or require account passwords. Without the opt-in flag, that integration test is skipped. Legacy `*-test.mjs` scripts are separate credential-dependent scripts.

Manual browser checks with local Supabase already running:

1. Run `npm run dev`; open `http://localhost:5173/login` and use an existing completed account.
2. Open `/app/today`. With no preferences, verify the setup prompt and continued access to `/app/profile` and `/app/settings`.
3. Follow Set dating preferences. Submit with no selections: check inline errors and keyboard focus. Select multiple genders, including self-described/undisclosed categories; verify all three intention choices.
4. Test ages 17, 121, fractional values, and a minimum greater than the maximum. All must fail. Save a valid range and verify the success announcement.
5. Refresh, then log out and log in again. Verify values persist. Today must show saved preferences without claiming a match exists.
6. Open Settings → Dating Preferences, edit and save. Verify the returned values and the new values after refresh.
7. Go offline, edit and save. Edits must remain with safe retry feedback. Reconnect and save again. Double-clicking Save must not issue duplicate saves.
8. Check at a narrow mobile width and use Tab/Space/arrow keys to operate choices. Verify visible focus and the existing Logout action.
9. Signed out, open `/app/preferences`: expect Login, then return to Preferences after login with a completed account. An incomplete account must still go to onboarding. Complete onboarding and verify its redirect remains `/app/today`.
10. In local Studio (`http://127.0.0.1:55323`), inspect only the test account's row and confirm its original `onboarding_completed_at` and profile values are unchanged. Never use Studio's elevated privileges as evidence that client RLS works; use the transactional role tests above.
