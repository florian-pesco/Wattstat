# Watten rules spec (research basis)

> Research report behind `src/engine/rules.ts`, compiled from watten.org/hilfe, watten-suedtirol.com, Wikipedia (de), and pagat.com.
> Where sources disagree, the engine uses the defaults below, **except** for the gestrichen rule, which defaults to the Wattstat house rule from the original Wattblock (table option `gestrichenRule: "house"`). The watten.org rule is option `"vier"`.
> Not implemented yet: Schlagtausch, "nichts" announcements, Kritische, Deuten (signals), series/Bummerl/Schneider scoring.


Researched 2026-12-11. Scope: 4 players, 2 teams of 2, partners sit opposite each other.

**Source keys** (full URLs at the end):
- **[WO]** watten.org Hilfe/Spielregeln. This is the primary source. The site has no separate "Regeln" or FAQ page; the rules sit on `/hilfe`.
- **[WS]** watten-suedtirol.com rules PDF (Raffl Manuel, also behind watten.online). It explicitly follows the "traditionelle Südtiroler Grundregeln des Blindwatten".
- **[WP]** German Wikipedia, "Watten (Kartenspiel)".
- **[PG]** pagat.com, Watten (covers the Tyrolean and South Tyrolean sections).
- **[GT]** A North Tyrol (Igls) tournament rules sheet (golf.at PDF). This is the only written tournament rulebook found.
- **[ME]** Merano/Naturns tourism page.

I found no official rulebook from a "Südtiroler Watt-Verband" or a "Watt-Ordnung" online. The Südtiroler Wattkönig tournament (HGV/Forst) publishes its rules only on its own page, which I could not reach. Statements labelled "Recommend" are my own design decisions where the sources disagree or say nothing.

---

## 1. Implementable rules spec (South Tyrol default = "Blindwatten")

### 1.1 Deck
1. **33 cards.** Four suits: Herz, Schell (Schellen), Eichel, Laub (= Blatt/Grün). Each suit has 7, 8, 9, 10, Unter, Ober, König, Ass. The 33rd card is the **Weli** (Schell 6). [WO][WS][WP][PG][ME]
2. **No Kritische** (Max/Maxi, Belli, Spitz) in standard South Tyrolean Watten. WP says South Tyrol is "mostly unkritisch, 33 cards". WS lists "Kritisch Watten" only as a variant. See 2.1.
3. Natural rank order inside a suit, low to high: (Weli=6, Schell only) < 7 < 8 < 9 < 10 < Unter < Ober < König < Ass. [WO][WS]

### 1.2 Seating, dealing, rotation
1. Seats 0–3 play in a fixed order; teams are {0,2} and {1,3}. **Clockwise** is the default [WS]. WO supports either direction as a table setting.
2. The **dealer (Geber, Mischer)** shuffles. The player to the dealer's **right** cuts (abheben) and **sees the bottom card**. That card is never dealt this round. [WS][WP]
3. Each player gets **5 cards**. The packet scheme (3+2, 2+3, or all at once after a fist bump on the deck [WP]) makes no difference online. 20 cards are dealt and 13 stay undealt. They are not used and there is no drawing. [WS]
4. Option, default ON per [WO]: the dealer (who is also the Trumpf announcer) may look at the **top and bottom card of the undealt stack**. WS says this applies "in manchen Regionen". Online: show the dealer 2 undealt cards and the cutter 1 different undealt card.
5. Kritische cut rules ("Schlecken", keeping a Kritischer seen at the cut) are Bavarian/Austrian only and do not apply. [WP]
6. **Next round:** the dealer, announcer, and lead positions all move one seat on in the play direction. [WS]

### 1.3 Announcing (Ansage)
1. The player **after the dealer** (Vorhand, the left neighbour when playing clockwise) announces the **Schlag**, a rank. The **dealer** announces the **Trumpf**, a suit. The two announcers are always opponents. [WO][WS][ME][WP]
2. **Order:** Schlag first, then Trumpf. The Trumpf announcer therefore knows the Schlag when choosing. [WP][ME]
3. **Secrecy (Blindwatten, the South Tyrol standard):** the announcers show each other a matching card **face down**. The two partners ("die Blinden") do not learn Schlag or Trumpf and must deduce them from play. [WO]: "dürfen die anderen 2 Spieler diese Karten nicht sehen". [WS][PG][WP]. The **"Offen"** variant announces both to everyone and is recommended for beginners [WS]. Make it a table option. **Implemented:** at a blind table the two partners receive no hand in their view until the Ansage is complete (`round.handHidden`), as at the real table where the blind players pick up only after the announcement.
4. **Restriction** (Recommend: enforce it): an announcer may only name a rank or suit of which they hold a card, because the announcement is made by showing that card [WO][WS][PG]. Online: the announcer picks a card from their hand. For the Schlag announcer that card fixes the rank; for the Trumpf announcer it fixes the suit.
5. **The Weli may be announced as Schlag.** It is then the only Schlag and also the Rechter. Default: it has **no Guter**. [WO][WS][GT]
6. Optional house rules:
   - **Schlagtausch:** before announcing, the announcers swap roles. The original Schlag announcer still leads the first card. [WO][WS][WP]
   - **Schönere:** an announcer asks the opposing announcer for new cards before announcing. If accepted, the announcers' hands are reshuffled with the stock and redealt [WS]; WO says "the round restarts with new cards". WO also allows the request during play, decided by the opposing team, with no points awarded.
   - **"Nichts ansagen":** WO allows "no Schlag" and/or "no Trumpf". WS: "sofern es die Hausregeln erlauben".
   - Recommend for v1: Schlagtausch and Schönere ON (only before the first card), Nichts OFF.
   - **Implemented (engine 2026.12.11-2): Schönere**, always on. The announcer whose announcement is due (Schlag announcer in the Schlag phase, Trumpf announcer in the Trumpf phase) may ask the opposing announcer once per round. While asked, nothing else can happen. Accepted: both announcers' hands are shuffled back with the 13 undealt cards and each gets 5 new ones; partners keep their hands, the cut/deal peeks are cleared (the stock was reshuffled), and the round restarts at the Schlag. Declined: the round continues. Not offered during play. Events: `schoenere`, `schoenere_accept` / `schoenere_decline` (decisions, replayed) and `redeal` (derived).
7. **The Schlag announcer leads the first trick.** [WO][WS]

### 1.4 Card ranking within a trick (highest first)
Let S = the Schlag rank and T = the Trumpf suit.
1. **Guter / Guate / Gueter:** the card of suit T with rank S+1. [WO][WS][WP][PG]
   - S = Ass → Guter = T 7 [WS][PG]. WO leaves this to agreement: if T = Schell, it is "usually Schell 7, sometimes the Weli".
   - S = Weli → no Guter (default) [WO][WS][GT]. Variant: Guter = T 7 [WS].
2. **Rechter (Hauptschlag):** the card T+S. [WO][WS][WP]
3. **Blinde (the other Schläge, "Linke" in Austria):** the other three cards of rank S. They are **equal among themselves; the first one played wins**. [WO][WS][PG]
4. **Trumps:** the remaining T cards, by natural rank (Ass > König > Ober > Unter > 10 > 9 > 8 > 7 > Weli if T = Schell). [WO][WS]
5. **Cards of the led suit**, by natural rank. [WS]
6. **All other cards** cannot win.

Notes:
- The Weli is a Schell card (Schell 6, lowest Schell) by default [WO][WS]. In variant "Weli = lowest trump everywhere" [GT][PG][WS], the Weli counts as the lowest trump whatever T is, and as a trump for the follow rules. **Implemented** as table option `weli: "trumpf"` (default `"schell"`; older tables without the field replay as `"schell"`). A Weli led as trump leads the trump suit.
- If a Blinde is led, the led suit for rule 5 is that card's suit. A Blinde still beats every plain trump.
- If "nichts" was announced for Trumpf, there is no Guter and no Rechter, and all 4 S cards are Blinde. If "nichts" was announced for Schlag, there are only trumps.

Engine pseudo-code:
```
power(card) =
  isGuter ? 500 : isRechter ? 400 : isSchlag ? 300 - playIndex   // first-played Blinde wins
  : suit==T || (weliIsTrump && card==Weli) ? 200 + rank
  : suit==ledSuit ? 100 + rank : 0
```

### 1.5 Following rules (Zugeben)
1. **No general Farbzwang and no Stichzwang.** Any card may be played except as in 2. [WO][WS][WP][PG]
2. **Trumpfzwang ("Trumpf zugeben"):** applies in **every trick, not only the first** [WO][WS][PG], when the **led card is a trump**. A trump here is any T card, including the Rechter and the Weli when it counts as trump.
   - **Who:** only the players who know the trump, i.e. **the two announcers** in Blindwatten. WO: "müssen Schlag- und Trumpfansager ebenfalls einen Trumpf werfen (zugeben)". WS: "alle nicht blinden Spieler". In Offen mode it applies to all players [PG].
   - **Engine note:** never apply this rule to blind players. Their legal-move set would reveal the trump.
   - **How to satisfy it:** play any trump, or "stechen" with a higher card (a Blinde, the Rechter, or the Guter) [WO][PG].
   - **What triggers the duty (implemented decision):** holding a *plain* trump (a trump that is neither Rechter nor Guter). A player whose hand holds no plain trump may play any card. Holding only a Blinde does not create the duty; a Blinde is an alternative, never an obligation. (The independent review flagged the first implementation, which forced a lone Blinde out.)
   - **Exemption:** the **Rechter and the Guter cannot be forced out**. A player whose only trumps are the Rechter and/or Guter may play anything. [WS]: "Rechter und Gueter unterliegen keinem Zwang zum Zugeben". [WP] South Tyrol section agrees: "except for the Rechte and Guate".
   - **When the Guter is led:** whether trump must be followed is regional [WO][WS]. WS says it is "in der Regel vorgesehen". **Default: yes, the Guter counts as a trump lead.**
   - A **Blinde lead** (a non-trump Schlag card) does **not** trigger Trumpfzwang [PG].
3. Online: block illegal plays. Physical play punishes "Trumpf verleugnen" instead: the opponents score 2, or the current stake [GT].

### 1.6 Tricks and round end
1. The trick winner leads the next trick. [WO]
2. **The round ends as soon as a team has 3 tricks.** The remaining cards are not played. [WO][WS]
3. **Base value: 2 points.** [WO][WS][WP][PG]
4. **First trick stays open (Blindwatten):** the cards of trick 1 stay face up for everyone until trick 2 is finished, then they are turned over. Later tricks go face down at once. [WS][GT] Recommend: display trick 1 until the end of trick 2, and only the current trick after that.

### 1.7 Bieten (raising)
State per round: `stake` (starts at 2), `lastBidder` (none, A, or B), `pendingBid`.
1. **When:** at any time during the round ("jederzeit, sofern nichts anderes vereinbart" [WS]; WO: "zu jedem beliebigen Zeitpunkt"), by **any player** for their team [PG]. Recommend: allowed from the end of the Ansage until the round ends, at any moment, not only on one's own turn. Play pauses while a bid is pending.
2. **Size:** always **+1**: "Drei", "Vier", "Fünf", and so on [WO][WS].
3. **Alternation:** a team may only bid if `lastBidder != thisTeam`. Either team may open. [WO][WS][PG]
4. **Response** (the opposing team; first response by either partner binds):
   - **Halten** (accept): `stake += 1`, `lastBidder = bidder`, play continues. The accepting team may now raise.
   - **Gehen** (fold / "schmeißen"): the round ends immediately and the **bidding team scores the stake before the raise**. Example: folding against "Drei" gives the bidders 2. [WO][WS][PG][ME]
5. **Maximum:** none in any source. Recommend: no hard cap, or a cap at the points the leading team still needs. Mark as configurable.
6. **Aufgeben:** a team may throw in its cards at any time. The opponents get the **current** stake. [WO]
7. **Bidding when the round is already decided** is harmless: the opponents fold and the bidders get the old value. Allow it.
8. **Optional Tyrolean rule [PG], default OFF:** a bid made during the last trick is valid only if the bidder's card follows the led suit or is a trump or Schlag. Otherwise the opponents may call "Farbe" for a penalty.

### 1.8 Gestrichen ("es gehen die Vier")
Let `G = target` (default 15). A team is **gestrichen** when `score >= G - 2`, i.e. 13 or 14 of 15, 9 or 10 of 11, 16 or 17 of 18. [WO][WS][WP][PG][GT]
1. **A gestrichen team may not bid**, neither open nor raise. [WS][WP][PG]. It may still halten or gehen. Physical play penalises an illegal bid with 2 points [innsbruck.info via search] or 3 points [WP]; online, block the bid.
2. **Automatic Vier:** applies if exactly one team is gestrichen and the other team trails by **at least 4** (`gestrichenScore - otherScore >= 4`). [WO]: "nur dann eine Auswirkung, wenn der Punkteunterschied … größer gleich 4 ist". [WS]: "nur … wenn nicht beide Teams gestrichen sind und das nicht gestrichene Team mindestens vier Punkte Rückstand hat".
   - At the start of the round the trailing team has automatically bid Vier: `stake = 4` pending, `lastBidder = trailing`.
   - The gestrichen team decides (WO: its announcer). **Implemented (engine 2026.12.15-1, option `autoBidAnswer: "first_turn"`, set on every new table):** only the gestrichen team's announcer answers, on their first own turn of the round. The Schlag announcer therefore decides before leading; the Trumpf announcer (dealer, plays last) decides at the end of trick 1 after seeing three cards. Until then the bid is parked as `round.deferredBid`; the derived event `auto_bid_due` moves it to `pendingBid`. Tables without the option (older logs) keep the earlier behaviour: either player of the gestrichen team answers right after the Ansage.
     - **Halten:** play for 4.
     - **Not hold:** the trailing team scores **2** (default) or 3 by house rule [WO][WS].
   - No further bids are possible: the gestrichen team is banned, and the trailing team bid last.
3. **Exactly one team gestrichen, gap < 4:** a normal round at stake 2. The other team may bid Drei. The gestrichen team can only halten or gehen, so the maximum is 3.
4. **Both teams gestrichen:** stake 2, no one may bid.
5. "3 gestrichen" and "4 gestrichen" are not attested as fixed terms. They most likely mean "es geht die Drei" (round worth 3) and "es gehen die Vier" (the automatic 4 above).
6. **Variant [WP]:** with a team gespannt, nobody may raise. The gespannt team wins 2 per round and the other team automatically 3; the gespannt team may raise to 4.
7. **Variant [GT] (North Tyrol tournament):** no automatic Drei. If a gestrichen team bids anyway, the opponents choose: play it out plus 2 penalty points, or a redeal plus 2 penalty points.

### 1.9 Game end and series
1. The **first team to reach ≥ target wins** the game (overshoot allowed). **Default 15.** 18 is also common in South Tyrol; 11 is common in North Tyrol and Bavaria. WO lets the table choose 11/15/18. [WO][WS][WP][PG]
2. **Bummerl / Bohne:** a mark per game won, kept across games (the series score). [WP][PG]
3. **Schneider:** the loser has 0 points, and the game counts double [PG][GT]. **Retourschneider:** a team wins after being gestrichen while the other team had 0; [PG] counts it quadruple, [GT] gives 2 points. Recommend: track a series score with Schneider = 2 and Retourschneider configurable.

### 1.10 Penalties (Strafe)
Online, prevent illegal actions instead of penalising them. Sources for physical play:
- **3 points** is the common penalty for game errors, e.g. bidding while gespannt [WP].
- **2 points** for bidding while gestrichen [innsbruck.info]; also for holding too many or too few cards that were not reported right after pick-up, with a redeal [GT].
- **Trumpf verleugnen** by an announcer: the opponents score 2 or the current stake [GT].
- **Deuten / cheating** in a tournament: the game is lost [GT].
- A played card cannot be taken back [GT].
- Online use cases: timeouts or abandonment → auto-forfeit of the round (opponents get the current stake, the same as Aufgeben).

### 1.11 Deuten (signals)
- **Disagreement.** WP: "In Südtirol jedoch ist das Deuten untersagt", and it is forbidden in Blindwatten. GT: "Andeutungen jeder Art sind verboten". WS: "Erlaubt ist nur, was vor dem Spiel eindeutig vereinbart wurde". Elsewhere (Bavaria/Austria, open Kritisch-Watten) it is part of the game, and it is not allowed before Schlag and Trumpf are fixed [WP].
- **Recommend:** a table option, OFF by default in Blind mode, as a fun emote feature for Offen/Kritisch modes.

Standard signals [WP][PG]:

| Meaning | Gesture |
|---|---|
| Max (Herz König) | pursed lips, "Bussl" / kiss |
| Belli / Weli | wink with the right eye |
| Spitz (Eichel 7) | wink with the left eye |
| Rechter | kiss with the lips [PG]; right shoulder shrug [WP] |
| Linke / Blinde | 1 wink = one, eyes shut = two, shut + wink = three [PG]; left shoulder shrug = holds a Schlag [WP] |
| Trump Ass | thumb, or a fist [WP] |
| Trump König / Ober / Unter | index / middle / ring finger |
| Small trump (7–10) | little finger |
| Suit (left hand) | one finger per suit: Eichel, Laub, Schell, Herz [PG] |
| Nothing / blank | glance at the ceiling |

No source gives a gesture for the **Guter**. Suggestion: a double kiss or a raised eyebrow.

---

## 2. Variants and disagreements

| Topic | South Tyrol default (recommended) | Alternatives |
|---|---|---|
| Weli | Schell 6, lowest Schell; a Schlag candidate [WO][WS][WP] | Lowest trump in every suit [GT][PG][WS]; the Belli of Bavarian Kritisch is Schell 7, Austrian Schell 6 [WP] |
| Weli as Schlag | Sole Schlag = Rechter, highest card, no Guter [WO][WS][GT] | Guter = trump 7 [WS] |
| Guter when S = Ass | Trump 7 [WS][PG] | Weli (when Schell is trump) [WO] |
| Guter at all | Yes, in South Tyrol (Guate) [all ST sources] | Tirol/Bavaria: none; the Rechter is top [PG][WP] |
| Kritische | Not used | Kritisch-Watten: Max > Belli > Spitz above everything; "Maschine" = all three wins outright [WP] |
| Announcements | Blind (secret) [WO][WS] | Offen [WS]; Ladinisch: Schlag and Trumpf set by chance from the announcers' cards [WS][GT] |
| Trumpfzwang on Guter lead | Yes [WS] | No (agreed before play) [WO] |
| Trumpfzwang in Bavaria | – | Only when the Hauptschlag is led in trick 1 ("Trumpf oder Kritisch") [WP][PG] |
| Fold against auto-Vier | Trailing team gets 2 | 3 [WO][WS] |
| Target | 15 | 18 (South Tyrol, also common), 11 (Tirol/Bayern, gestrichen at 9) |
| Strict Farbzwang | No | Böhmisch Watten: always follow suit [WS] |
| Deuten | Disputed (see 1.11) | – |
| Cut | Cutter sees bottom card | Bavaria: keep a seen Kritischer ("Schlecken"), dealer looks at the top 3 [WP][wikibooks] |

---

## 3. Glossary

- **Geber / Mischer:** the dealer, who is also the Trumpf announcer.
- **Vorhand:** the player after the dealer; announces the Schlag and leads trick 1.
- **Abheben:** cutting. Done by the player right of the dealer, who sees the bottom card.
- **Schlag:** the announced rank. The four cards of that rank beat ordinary trumps.
- **Trumpf / Farbe:** the announced suit.
- **Ansager:** the two announcers (Schlag and Trumpf). They are opponents.
- **Blinde (players):** the two non-announcers, who don't know Schlag and Trumpf. *Blinde (cards):* the three Schlag cards outside the trump suit.
- **Rechter / Hauptschlag:** the Schlag rank in the trump suit.
- **Guter / Guate / Gueter:** the trump card one rank above the Schlag. It is the top card in South Tyrol.
- **Linke:** Austrian term for the non-trump Schläge (= Blinde).
- **Haube:** Bavarian/Austrian term for the Schlag+Trumpf card (= Rechter).
- **Weli / Welli / Welle:** Schell 6, the 33rd card.
- **Kritische:** Max/Maxi (Herz König), Belli (Schell 7, or 6 in Austria), Spitz (Eichel 7).
- **Zugeben:** having to play trump when trump is led. **Verleugnen:** illegally failing to do so.
- **Stechen:** to beat a card or win a trick.
- **Bieten / Ausschaffen / "Gehst?":** raising the stake by 1.
- **Halten / Schauen:** accepting a raise.
- **Gehen / Schmeißen / Aufgeben:** folding the round.
- **Gestrichen / gespannt:** within 2 points of the target. Such a team may not bid. The score is crossed out on the sheet.
- **"Es gehen die Vier":** the automatic 4-point round when one team is gestrichen and leads by 4 or more.
- **Schönere:** a request for new cards before announcing.
- **Schlagtausch:** the announcers swap roles.
- **Partnerstich:** tactic in which the announcers let the blind partner take trick 2.
- **Bummerl / Bohne:** the mark for a lost or won game in a series.
- **Schneider / Retourschneider:** winning while the opponent has 0 / winning from a gestrichen-vs-0 position. Both score extra.
- **Maschine:** holding all three Kritische (Kritisch variant only).
- **Deuten:** secret signalling to the partner.
- **Packeln:** secret collusion or cheating; regional.
- **Wattblock:** the score pad.

---

## 4. Culture (short)

Watten is the South Tyrolean pub game ("Wirtshauskultur"), passed down orally, with house rules that differ from village to village. Weli and Guate rules can change across a valley [WP][WS]. Blindwatten is described as the most popular and "ursprünglichste" South Tyrolean form [WS][klausen.it]. Its draw is bluffing: bids and confident play make opponents fold, and the "Partnerstich" brings the blind partner in. Tournaments such as the Südtiroler Wattkönig (HGV + Forst brewery, regional qualifiers with around 100 players each) are big social events [stol.it]. Talking, joking, and loud "Drei!" calls are part of the atmosphere [ME]. Tournaments usually forbid all talking and Deuten [GT].

**watten.org as a product** [WO]: a free browser site aimed at South Tyrol.
- **Lobby:** a game list with live counters for games, players, and visitors. Games are public, password-private, or registered-only. You pick a team/seat when joining. The creator sets the rules, which appear in each game's "Spielinfos".
- **Social:** spectators are always allowed and the host can hide chat from them. There is a "Pinnwand" message board and social-network-style profiles (location, interests, friends).
- **Accounts and ranking:** "Highscores" plus per-profile wins, losses, games, and rounds. Anonymous play is possible; registration reserves a name and adds stats.
- **Moderation:** 3 votes kick a player; admins remove blockers. One session per account is allowed.
- **Reception:** I found no public reviews. The help page itself points to pain points: freezes ("F5 drücken"), being dropped after about 1 minute stuck, and griefers who block play, which is why the vote-kick exists.
- **Competitor:** watten.online (from WS's author) adds bots, mobile apps, and a "Wattblock" score app.
- **Implications:** reconnect handling, turn timers, anti-griefing, and a choice of rule variants per table are the obvious areas to beat it on.

---

## 5. Sources
- [WO] watten.org Hilfe / Spielregeln: https://www.watten.org/hilfe (homepage https://www.watten.org)
- [WS] watten-suedtirol.com, "Watten Spielregeln als PDF" (Raffl Manuel): https://watten-suedtirol.com/content/uploads/full/watten-spielregeln-als-pdf.pdf
- [WP] Wikipedia (de), Watten (Kartenspiel): https://de.wikipedia.org/wiki/Watten_(Kartenspiel)
- [PG] pagat.com, Watten: https://pagat.com/trumps/watten.html
- [GT] Watterturnier REGELN (Olympia Golf Igls, North Tyrol): https://golf.at/_img/tournamentdocs/717/2024-231/Watterturnier_REGELN.pdf
- [ME] Merano/Naturns, "The South Tyrolean card game Watten": https://www.merano-suedtirol.it/en/naturns/nature-culture/history-tradition/the-south-tyrolean-card-game-watten.html
- klausen.it, Watten: https://www.klausen.it/en/discover/traditions-customs/watten.html (via search snippet only)
- innsbruck.info blog, "Watten – Tirols liebstes Kartenspiel": https://www.innsbruck.info/blog/de/kunst-kultur/watten-tirols-liebstes-kartenspiel/ (via search snippet only; the page returned 403)
- Wikibooks, Kartenspiele: Watten: https://de.wikibooks.org/wiki/Kartenspiele:_Watten (Bavarian stub)
- stol.it Südtiroler Wattkönig reports: https://www.stol.it/artikel/panorama/suedtiroler-wattkoenig-vorausscheidung-in-sterzing
