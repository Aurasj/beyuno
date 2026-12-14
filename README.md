<p align="center">
  <img src="public/pwa-192.png" width="72" alt="">
</p>

<h1 align="center">Beyuno</h1>
<p align="center"><strong>One person. One day. No swiping.</strong></p>

Beyuno is a dating app prototype for adults. Each day, you can meet up to one person who matches your preferences and whose preferences you match. You start talking before you see a name or a photo. When the conversation expires, it stays open only if you both want to keep talking.

**Development is on hold.** I’m leaving this unfinished version here so you can explore the design, try the local demos and read the code. Public registration is closed.

<p align="center">
  <img src="docs/screenshots/chat.png" width="32%" alt="A daily chat with five messages and no profile details in the header">
  <img src="docs/screenshots/discover.png" width="32%" alt="Discover shows hiking and reading after both people contribute to the conversation">
  <img src="docs/screenshots/choice.png" width="32%" alt="A private choice between Keep and Let go">
</p>
<p align="center"><em>One conversation in the local demo, from the first messages to the decision to stay in touch.</em></p>

## What a day looks like

**Meet someone.** You set your dating preferences and choose whether to join the daily round. If there’s a match, you get a private chat. Some days there won’t be a match. You can pause future rounds and keep your existing conversations.

**Get to know each other.** If you opt in to sharing profile details, the conversation gradually reveals your interests, then your first name and age, then your bio. Both people have to take part. Six messages from one person and four from the other reach the second milestone. Nine and one leave the chat anonymous, even though the total is the same.

**Decide privately.** You can choose **Keep** or **Let go** and change your mind until the chat expires at 8 PM the following day, Bucharest time. Two final Keep choices turn the chat into a lasting connection. Otherwise, it closes. Neither person sees the other’s vote.

Photos have a separate rule. Reaching the last milestone only makes sharing possible. Both people still have to approve it. Photo sharing remains experimental and is disabled in this public version.

## Try it locally

The demos use fictional people and messages. You’ll need Node.js 22.12 or later and npm.

### Run a matching round

```sh
git clone https://github.com/Aurasj/beyuno.git
cd beyuno
npm ci
npm run matching:demo
```

This runs entirely in memory. The example has 12 people and room for five compatible pairs. The output shows who matched, who sat out and how long each person had been waiting.

### Explore the interface

For the browser demos, create a local `.env.local` file with these example values. They let the frontend start without a live Supabase project.

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:56321
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_beyuno_offline_preview
```

Run `npm run dev` and open one of these paths on the local URL printed by Vite.

| Preview | Path | What to try |
| --- | --- | --- |
| Daily match | `/__dev/today` | Switch between waiting, matched and unmatched states. |
| Conversation | `/__dev/chat?demo=1` | Open **Demo controls** and compare **Level 2** with **Unequal**. Then open **Discover**. |
| Interests | `/__dev/interests?demo=1` | Choose interests and preview what a match could see. |
| Safety | `/__dev/safety?demo=1` | Explore the member and moderator views with simulated reports. |

## Inside the project

The frontend uses React, TypeScript, Vite and Tailwind CSS. Supabase provides authentication, PostgreSQL and Realtime messaging.

The [matching engine](src/matching/engine.ts) considers the whole group at once. It first tries to form as many compatible pairs as possible. When several arrangements work equally well, it favors people who have waited longer, had fewer recent matches or have fewer compatible partners. The [algorithm notes](docs/matching-technical-review.md) explain how the solver balances those priorities.

- [Chat](src/chat/) handles message history, retries and the countdown to a decision.
- [Profile sharing rules](src/profile/disclosure-notice.ts) define exactly what each milestone reveals.
- [Database migrations](supabase/migrations/) and [pending migrations](supabase/pending-migrations/) contain the backend work. The [backend notes](docs/beyuno-backend-installation-current.md) explain how the two directories fit together.

## Where development stopped

The local demos are the easiest way to explore Beyuno. Real accounts and live matching require a configured backend. This copy uses example service identifiers and contact details. Some tests still depend on the original development environment, and the full suite has known failures. The deployment notes in `docs/` record earlier experiments and are incomplete as a guide to running a public service.
