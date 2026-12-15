# Wattstat

Watten with friends, the South Tyrolean way. Wattstat started as a digital **Wattblock** (score pad) with personal stats. It is now also an **online Watten table**: play with friends in the browser, fill empty seats with bots, and keep a small **Stammtisch** for friends, photos and results. Every online game is logged move by move, so the data can later be analysed or used to train a model.

## Features

| Area | What it does | Account needed |
|---|---|---|
| **Spielen** (`/`) | Open a table (target 11/15/18, Blind/Offen, gestrichen rule, Weli as lowest Schell or lowest trump) and share the code or link. Friends join by code or link. Fill seats with bots, swap seats, start. | yes |
| **Online table** (`/tisch/:code`) | Server-authoritative play with realtime updates: Schlag/Trumpf announcing, bidding (Bieten/Halten/Gehen), Trumpfzwang enforced, Blindwatten privacy, automatic gestrichen bids, trick and round animations, a live mini-Wattblock, a bot takeover for players who drop out (and reclaiming the seat), and a rematch. Cards can be tapped or dragged onto the felt; the dealer can shuffle the deck for show before dealing (the server shuffles for real). Finished games go into everyone's history and stats. | yes |
| **Üben** (`/ueben`) | Practice against 3 bots, fully in the browser. Survives reloads. | no |
| **Block** (`/block`) | The original Wattblock for real-table games. Guest mode stores games in localStorage. | no |
| **Stammtisch** (`/stammtisch`) | Friends (search, request, accept), a feed of your and your friends' posts with photo upload (compressed client-side) and an attached game result, "Prost" likes, and friends' summary stats. | yes |
| **Statistik / Spiele** | The existing stats and history, now including online games (tagged "online"; not editable). | no |
| **Regeln** (`/regeln`) | The rules as implemented, in German. | no |

## Architecture

```
Browser (React) ──invoke──▶ Edge Function `match` ──service role──▶ Postgres
      ▲                         │  (src/engine: pure, deterministic rules + bots)
      │                         ├─ match_states  full secret state (no client access)
      │ Realtime (RLS)          ├─ match_events  full action log (no client access)
      └─────────────────────────┴─ match_views   one projected view per player (RLS: own row only)
```

- **`src/engine/`** is the rules engine: pure TypeScript with no dependencies and seeded RNG. It contains the rules (`rules.ts`), card ranking (`cards.ts`), per-seat view projection (`view.ts`), bots (`bot.ts`), Wattblock records (`records.ts`), and replay from logs (`replay.ts`). The browser (practice mode, UI hints) and the server run the same code.
- **`supabase/functions/match/`** is the authoritative server. Clients only send intents. The server validates them with the engine, runs bots until a human has to act, and persists everything with an optimistic version check. It then writes each human's view, which Realtime pushes to that player. `engine/` is a generated copy (`npm run sync-engine`; CI fails if it is stale).
- **Hidden information.** A client only ever receives its own `match_views` row: its hand, its peeks, and Schlag/Trumpf only if it is allowed to know them. Bots decide from the same information. A blind bot infers Schlag/Trumpf from trick outcomes.
- **Rules** follow South Tyrolean Blindwatten (sources and decisions in [docs/RULES.md](docs/RULES.md)). The gestrichen rule defaults to the Wattstat house rule that the Wattblock already used; the watten.org automatic Vier is a table option.
- **Data:** see [docs/DATA.md](docs/DATA.md) for the event log, exact replay, and export queries.

## Local setup

```bash
npm install
cp .env.example .env   # VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_SUPABASE_REDIRECT_URL
npm run dev
```

| Command | Purpose |
|---|---|
| `npm test` | Engine tests (rules, bots, 150 simulated games, replay) and handler tests (full online game against an in-memory DB) |
| `npm run build` | Type-check and production build |
| `npm run sync-engine` / `check-engine` | Copy the engine into the edge function / verify the copy is current |
| `npm run bundle-function` | Single-file bundle in `dist-function/match/index.js` (what was deployed via the Supabase MCP) |

## Supabase

- **Schema:** `supabase/schema.sql` (original) plus `supabase/migrations/20261211_online_play_and_social.sql` (online play, friends, posts, likes, `photos` bucket, policies) and `20261211_review_fixes.sql` (atomic `commit_match_state`, seated-only table visibility via `get_table`, column-restricted friendship updates, one seat per user, server-only online games). Both are additive and already applied to the project.
- **Edge function:** `match`, deployed with `verify_jwt = false`, because the function checks the user itself with `auth.getUser(token)`. To redeploy with the CLI: `supabase functions deploy match --no-verify-jwt`. Alternatively, deploy `dist-function/match/index.js` as the entrypoint.
- Realtime is enabled for `match_views`, `match_seats` and `matches`.

## Deployment

Unchanged: push → GitHub Actions (engine sync check, function type-check, tests, build) → Vercel. The Vercel env vars are the same three `VITE_*` values. The `vercel.json` SPA rewrite makes `/tisch/CODE` links work.

## Status (handover, 2026-12-11)

### Verified
- **Engine:** 25 unit tests (ranking, Weli, announcing, blind privacy, Trumpfzwang incl. exemptions, bidding/fold/gestrichen in both rule variants, auto-bid, determinism, replay from the event log, bot inference), plus 150 simulated bot games ending with consistent scores.
- **Server handler:** 7 tests against an in-memory DB that emulates `commit_match_state`. They cover a full 2-human + 2-bot game, privacy of the views, stale versions, recorded games, simultaneous actions (no holes in the event log), double join, simultaneous rematch, the takeover policy, and leaving mid-game.
- **Production DB:** migrations applied; existing data intact (23 games, 241 rounds). `commit_match_state` exercised in a rolled-back transaction. The forced-friendship attack from the review was replayed as a signed-in user and is now denied. Strangers see no tables. Security advisor is clean apart from intentional RPCs.
- **Edge function `match`:** deployed (v3, engine 2026.12.11-2) from the bundle; it answers 401 without login. The `table-overhaul` branch needs engine 2026.12.15-1: redeploy (`npm run bundle-function`, then `npx supabase functions deploy match --no-verify-jwt`) together with the client.
- **Browser (headless Chromium, production build):** a complete practice game played by clicking (announcing, bidding, holding, 29 card plays) and state that survives a reload; screenshots of all pages on desktop and mobile.

### Not verified, please check with real accounts
I couldn't create test users in your production auth, so **live multiplayer has not run end to end**. Checklist:
1. Create two accounts (e.g. a second browser or a private window).
2. Account A: "Spielen" → create a table, share the code. Account B: join it. Both seats show up live (Realtime).
3. Fill the remaining seats with bots, deal, and play a round. Cards appear on both screens without reloading.
4. Close B's tab mid-game; after 45 s, A can make "Bot übernimmt" take over B's seat. B comes back and takes the seat back.
5. Finish a game; check that it appears under "Spiele"/"Statistik" for both accounts, tagged "online gespielt". Click "Revanche".
6. Stammtisch: send a friend request, accept it, post a photo, check that the friend sees it and a stranger doesn't.
7. Optional: enable *Leaked password protection* in Supabase Auth settings (advisor warning; dashboard only).

## Limitations / next steps
- No automatic turn timer: a stalled player has to be taken over manually (allowed after 45 s of waiting).
- Matches that nobody finishes stay in `playing`; a cron job that abandons them after a few hours would tidy up.
- No rate limits on creating tables, posts or friend requests (fine among friends; not for a public launch).
- On touch screens a single tap plays a card (no confirm step).
- Not implemented: Schlagtausch, Schönere, Kritische, Deuten, Bummerl/Schneider series.
- The bots are heuristic, not strong.
- Online play needs an account; Supabase anonymous sign-in would remove that requirement.
