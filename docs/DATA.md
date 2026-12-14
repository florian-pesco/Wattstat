# Data collected by Wattstat

The long-term goal is to analyse real Watten games and perhaps train a model. There are two sources of data, and they differ a lot in quality.

| Source | Table(s) | Granularity | Hidden information |
|---|---|---|---|
| Wattblock (games played at a real table) | `games`, `rounds` | per round: who won and how many points, plus the optional Schlag/Trumpf seats of round 1 | none: no cards |
| Online games | `match_events` (plus `match_states`, `games`/`rounds` per human) | **every decision**: deal, announcements, bids, responses, every card | **complete**: all hands, Schlag and Trumpf |

## `match_events`: the training data

One row per event, ordered by `seq` within each `match_id`. `actor_seat` is 0–3, or null for derived events. Seats 0 and 2 form team A; seats 1 and 3 form team B. Play goes clockwise, so `seat + 1` plays next.

| `type` | payload | notes |
|---|---|---|
| `match_start` | `targetScore, options{blind,gestrichenRule}, engineVersion, seed, firstDealer, startedAt, seats[{name,isBot,userId}]` | `isBot` = bot-controlled at start |
| `deal` | `round, dealer, hands[4][5], peeks[4][], scores` | **full information**. `peeks`: the cutter sees the bottom card; the dealer sees the top and bottom of the stock |
| `schoenere` | `to, controller` | an announcer (before announcing) asks the opposing announcer `to` for new cards |
| `schoenere_accept` / `schoenere_decline` | `by, controller` | the asked announcer's answer |
| `redeal` | `round, hands{seat: cards[5]}` | derived, after an accepted Schönere: the two announcers' new hands (**full information**); peeks are cleared |
| `schlag` | `rank, controller` | announced by `dealer+1` |
| `trumpf` | `suit, controller` | announced by the dealer |
| `auto_bid` | `team, to` | gestrichen rule |
| `bid` | `to, controller` | a raise by `actor_seat`'s team |
| `hold` / `fold` | `stake` / `pointsToBidder`, `controller` | response to the pending bid |
| `give_up` | `stake, controller` | |
| `play` | `card ("suit:rank"), trick, controller` | `rank` ∈ `6,7,8,9,10,U,O,K,A`; `6` is the Weli |
| `trick` | `index, winner` | derived |
| `round_end` | `round, winner, points, reason(tricks/fold/give_up), schlag, trumpf, stake, tricksWon, scores` | derived |
| `game_end` | `winner, scores` | derived |
| `bot_takeover` / `reclaim` | `by` (seat that triggered it) | a human seat was handed to or taken back from a bot. Leaving mid-game = takeover with `by` = own seat |

`controller` is `"human"` or `"bot"` on every decision event. Filter on `controller = 'human'` to train only on human decisions.

### Exact replay
The engine is deterministic for a given `seed`, so the decisions alone reproduce the game:

```ts
import { replayMatch } from './src/engine/index.ts';
const state = replayMatch(rows); // rows from match_events ordered by seq
```

`src/engine/engine.test.ts` ("replay from event log") checks this property.

### Useful queries (Supabase SQL editor, service role)

```sql
-- All human card plays with the hand the player held at the start of that round
select e.match_id, e.seq, e.actor_seat, e.payload->>'card' as card,
       (d.payload->'hands'->e.actor_seat) as start_hand,
       (d.payload->>'round')::int as round
from match_events e
join lateral (
  select payload from match_events d
  where d.match_id = e.match_id and d.type = 'deal' and d.seq < e.seq
  order by d.seq desc limit 1
) d on true
where e.type = 'play' and e.payload->>'controller' = 'human';

-- Round outcomes with Schlag/Trumpf and stakes
select match_id, (payload->>'round')::int as round, payload->>'winner' as winner,
       (payload->>'points')::int as points, payload->>'reason' as reason,
       payload->>'schlag' as schlag, payload->>'trumpf' as trumpf
from match_events where type = 'round_end' order by match_id, seq;

-- Export a whole match as JSON lines
select jsonb_build_object('seq', seq, 'seat', actor_seat, 'type', type, 'payload', payload)
from match_events where match_id = '<uuid>' order by seq;
```

## Privacy
- `match_events` and `match_states` have RLS enabled and **no policies**, so no client can read them. Only the service role (the edge function and the SQL editor) can.
- `deal` payloads contain user IDs indirectly, via `match_start.seats`. Pseudonymise them before sharing a dataset.
- Online games are also copied into each human player's `games`/`rounds` (with `source = 'online'` and `rounds.details`), so the existing stats include them.

## Known gaps
- Every payload carries `at` (server time of the request). A human decision's `at` minus the previous event's `at` approximates thinking time; bot moves in the same request share one `at`.
- Events are written in the same transaction as the state (`commit_match_state`), so the log has no holes and `seq` is contiguous.
- Interpret games by `match_start.engineVersion`: bump `ENGINE_VERSION` in `src/engine/rules.ts` whenever rules or bots change.
- Wattblock games have no card-level data by nature.
- Games against bots are logged like any other game. Use `match_start.seats[].isBot` and `controller` to separate them.
