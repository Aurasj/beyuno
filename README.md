# Beyuno

Beyuno is a work in progress dating app for adults. It explores daily matches, gradual profile disclosure and conversations that become permanent connections when both people choose to keep them.

The frontend uses React, TypeScript and Vite. Supabase provides authentication, PostgreSQL and Realtime. The repository also contains matching algorithms, migration scripts, browser demos and experimental photo processing.

## Run the frontend locally

Use Node.js 22.12 or later and npm.

```sh
npm ci
cp .env.example .env.local
```

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local` for your development project. These values are visible in the browser. Keep database passwords and privileged keys out of Vite variables.

```sh
npm run dev
```

Open the URL Vite prints. The development route `/__dev/chat?demo=1` uses synthetic messages. You can also run `npm run matching:demo` from the terminal to explore matching.

## Project status

Public registration is disabled in this snapshot. Account features require a compatible database and authentication setup. The SQL files span both `supabase/migrations` and `supabase/pending-migrations`. Review the [backend notes](docs/beyuno-backend-installation-current.md) before working on the database.

This public copy uses example domains, account identifiers and legal contact details. Some historical runbooks and checks depend on private deployment records, local paths and exact source revisions. They describe earlier development work and cannot be used directly to launch a service.

## Explore the code

- [Matching algorithm and tradeoffs](docs/matching-technical-review.md)
- [Chat interface](docs/chat-ui-foundations.md)
- [Profile disclosure](docs/automatic-profile-disclosure.md)
- [Privacy and deletion](docs/beyuno-privacy-account-deletion.md)
