ok# JetBrains Hide & Seek: Implementation Plan

> Based on `SPEC.md` (Draft v1) · Solo developer · 12-hour budget
> Open questions in SPEC §14 use their **default answers** unless decided otherwise.

---

## 0. Overview

### Architecture
```
  Booth laptop (browser)          Player phones (browser)
  ┌──────────────────┐            ┌──────────────────┐
  │  Host page  /    │            │  Player page     │
  │  QR, timer, teams│            │  /play.html      │
  └────────┬─────────┘            └────────┬─────────┘
           │   real-time (Socket.IO / WebSocket)
           └───────────────┬───────────────┘
                   ┌───────▼────────┐
                   │  Game server   │  Node.js
                   │  (the referee) │  holds all state, timers,
                   └────────────────┘  locations, quiz answers
```
- **Frontend:** the existing Vite project, with two pages: `index.html` (host) and `play.html` (player). Plain JavaScript, no framework, because it's fastest to write and has nothing new to learn.
- **Backend:** Node.js + Express + Socket.IO.
- **Game logic in its own module** (`server/game.js`), kept separate from the networking. That lets us test it with plain scripts, without browsers.
- **HTTPS for phones:** a `cloudflared` tunnel (already installed).

### Planned file layout
```
server/
  index.js          networking: HTTP + Socket.IO, passes events to the game
  game.js           game rules (pure logic, testable)
  hints.js          distance math + hint text
  questions.json    quiz content
  config.js         all tunable parameters (env vars)
src/
  host.js / host.css      booth screen
  player.js / player.css  phone screen
  theme.css               shared JetBrains styling
scripts/
  bots.js           simulated players
test/
  *.test.js         logic tests (Node's built-in test runner, no extra deps)
index.html, play.html, vite.config.js
```

### Schedule
| # | Stage | Time | Priority | Running total |
|---|---|---|---|---|
| 1 | Booth page with QR code + phone welcome page | 0.75 h | Must | 0.75 h |
| 2 | Joining with a nickname + live lobby | 1.25 h | Must | 2 h |
| 3 | Game engine: teams, rounds, phases, timer | 1.5 h | Must | 3.5 h |
| 4 | Quiz | 1.5 h | Must | 5 h |
| 5 | Reward: one question per turn, move 10 s early | 2 h | Must | 7 h |
| 6 | Catching and win conditions | 1 h | Must | 8 h |
| — | **🎯 MVP line: the game is fully playable** | | | **8 h** |
| 7 | Bot simulator | 0.75 h | Should | 8.75 h |
| 8 | Robustness and edge cases | 1 h | Should | 9.75 h |
| 9 | Visual polish and UX | 1.25 h | Could | 11 h |
| 10 | Field test, tuning, demo prep | 1 h | Must | 12 h |

**Rule:** after every stage, test it, **commit to git**, and only then move on. If time runs short, cut from stage 9 first, then 8. Never cut stage 10.

---

## Stage 1: Booth page with QR code + phone welcome page (0.75 h)

**Goal:** the booth laptop shows a QR code. A student scans it with their phone and lands on the game's welcome page. All the "plumbing" problems (ports, HTTPS, phones reaching the laptop) get solved before any game logic exists.

### Use cases
| Who | Can do |
|---|---|
| **Booth staff** | Open the booth page on the laptop and see the game title and a large QR code |
| **Player** | Scan the QR code with their phone and see the game's welcome page ("JetBrains Hide & Seek", short description of the game) |

Not included yet: entering a nickname and the live player list (stage 2).

### How to implement
1. Answer the 4 most important open questions in SPEC §14 (win condition, phase length, can hiders move, auto vs manual start).
2. Remove the WebStorm starter content (counter demo).
3. Install dependencies: `express`, `socket.io`, `socket.io-client`, `qrcode`, `html5-qrcode`, plus `concurrently` for development.
4. Create `index.html` (host): title + a large QR code pointing at `<current address>/play.html`, plus a warning when opened via `localhost` (phones can't reach that address).
   Create `play.html` (player): a welcome page with the game title and a short description.
5. Create `server/index.js`, which starts and logs "server running".
6. Create `vite.config.js`:
   - forward `/socket.io` traffic to the game server (the proxy)
   - allow the tunnel hostname
   - include both pages in the build
7. npm scripts:
   - `dev` (server + Vite together)
   - `dev:quick` (short phases)
   - `tunnel`
   - `test`
   - `bots`
   - `build` / `start`

### How to test
- `npm run dev`, then http://localhost:5173 shows the title, the QR code and the localhost warning.
- `npm run tunnel`, then open the https link on the laptop. The warning disappears.
- **Scan the QR code with a real phone.** The welcome page opens.

### Deliverable
✅ A booth page with a working QR code, and a phone that scans it and lands on the welcome page over HTTPS.

---

## Stage 2: Joining with a nickname + live lobby (1.25 h)

**Goal:** after scanning, players enter a nickname and appear live on the booth screen.

### How to implement
**Server**
- Socket.IO connection handling, with two kinds of clients:
  - The **host** sends `host:hello` and joins a "host" room.
  - **Players** send `player:join { playerId, name }`.
- Player registry in memory: `Map<playerId, player>`.
- **Stable identity:** the phone generates a random `playerId` once and keeps it in `localStorage`. When the phone reconnects (after locking or reloading), it sends the same id, so the server recognises the same player.
- A `broadcast()` function sends the current state to everyone after every change:
  - the host gets the **public** state
  - each player gets **their own** view
  - this is the single pattern every later stage reuses
- Lobby rules: nickname max 16 characters; maximum 10 players; leaving during the lobby removes you.

**Host page:** adds the joined player list and the count vs the minimum, next to the QR code from stage 1.

**Player page:** the welcome page gets a nickname form, then a "You're in, waiting for players (n/6)" screen.

### How to test
- 3–4 **private browser windows** as players: names appear on the host instantly.
- Reload a player window: still the same player, no duplicate.
- Close a player window: the name disappears from the lobby.
- A real phone via the tunnel, by scanning the QR code and entering a name: the name appears.

### Deliverable
✅ A working lobby: nickname join from a real phone, live player list, reconnection without duplicates.

---

## Stage 3: Game engine: teams, rounds, phases, timer (1.5 h)

**Goal:** the core state machine. The game starts, everyone gets a role, and phases switch on a timer until the game ends.

### How to implement
- `server/config.js` reads every parameter from env vars with defaults (SPEC §12): min players, rounds, phase lengths, and so on.
- The game state machine in `server/game.js`:
  ```
  LOBBY ──start──▶ PLAYING(round 1, HIDE) ─timer─▶ PLAYING(round 1, SEEK) ─timer─▶
        PLAYING(round 2, HIDE) ▶ … ▶ PLAYING(round 5, SEEK) ─timer─▶ ENDED ──reset──▶ LOBBY
  ```
- `start()`: checks the minimum players, shuffles, assigns half hiders and half seekers (the extra player becomes a seeker), then enters round 1 HIDE.
- **Timer:** the server owns it, using `setTimeout` per phase. It sends the phase **end time** (`phaseEndsAt`) and its own clock (`serverNow`), and clients count down locally. That way the countdown is smooth and every device agrees.
- Host controls: Start, Reset, Skip phase (for testing and demos).
- Host page: round X/5, a large HIDE/SEEK sign, countdown, hider and seeker lists.
- Player page: "You are a HIDER/SEEKER", plus the current phase, an instruction ("Go hide!" or "Wait…") and the countdown.

### How to test
- **Logic tests** (`test/game.test.js`, run with `npm test`):
  - start is refused below the minimum
  - the team split is correct for 6, 7 and 10 players
  - the phase order is right
  - the game ends after the last round
- **Manual:** `npm run dev:quick` (20 s phases, 3 rounds) with 6 private windows. Watch the game go from lobby to end, and check that every window shows the same phase and timer.
- Reset brings everyone back to the lobby.

### Deliverable
✅ A full game timeline that runs by itself from Start to End, synchronised across the host and every phone, with logic tests.

---

## Stage 4: Quiz (1.5 h)

**Goal:** whoever isn't moving answers JetBrains questions and learns a fact after each one.

### How to implement
- `server/questions.json`: about 30 questions, each with `{ id, text, choices[4], answer, fact }`. Write them and **check every fact against official JetBrains sources**.
- The server decides **who may answer**:
  - seekers during HIDE
  - hiders during SEEK
  - caught hiders at any time, for points only
- The server picks a random question the player hasn't seen yet and sends it **without the correct answer**, so it can't be cheated.
- `quiz:answer { questionId, choice }`: the server checks it and replies with `{ correct, correctIndex, fact }`.
  - Correct: +10 points.
  - Wrong: a 3 s lockout before the next question.
- Player page quiz card: question, then 4 buttons, then the correct answer highlighted and the fact shown, then a "Next question" button. The player decides when to move on, so they have time to read the fact.
- A score shown in the phone header; a leaderboard on the host.
- (Hints are added in stage 5. For now a correct answer gives points only.)

### How to test
- **Logic tests:**
  - a hider can't answer during HIDE
  - no repeated questions
  - a wrong answer locks out for 3 s
  - an old (stale) question id is rejected
- **Manual:** play a quick game in 2 windows. Seekers get questions in HIDE and hiders in SEEK. Facts appear and scores rise on the host.
- **Content check:** read all questions once on a phone screen for length and correctness.

### Deliverable
✅ A working quiz with correct turn-taking, a fact after every answer, scoring and a leaderboard, plus a reviewed question set.

---

## Stage 5: One question per turn, reward = move 10 s early (2 h)

> **Changed (2026-12-05):** location-based hints are dropped for now. GPS is too inaccurate indoors on campuses, and zone QR codes were rejected. The reward for a correct answer is now a head start.

**Goal:** answering correctly lets a waiting player start moving 10 seconds before everyone else.

### Use cases
| Who | Can do / sees |
|---|---|
| **Waiting player** (seekers during HIDE, hiders during SEEK) | Gets **one** question per waiting turn, with "⚡ Answer correctly and you can start moving 10 s early!" |
| **Correct answer** | "✅ Correct! You can move 10 s early", the answer and the fact, then a personal countdown "You can move in 0:12", then a pulsing **"🏃 GO! You can move now!"** (plus vibration) 10 s before the phase ends. +10 points. |
| **Wrong answer** | "❌ Not quite", what they picked, the right answer, the fact, then a countdown to the normal phase end |
| **Booth screen** | Players who earned the head start get **"🏃 moving early"** next to their name once their time comes |

### Rules
- One question per waiting turn (5 rounds means 5 questions per player per game). No retries.
- A correct answer in the last 10 s releases the player immediately.
- Moving early is on the honour system. The booth screen shows who is allowed to.
- The release time is configurable (`EARLY_RELEASE_SECONDS`, default 10).

### How to test
- **Logic tests:** one question per turn, release time = phase end − 10 s, wrong answer means no release, last-seconds answer, fresh question each turn, different types for players waiting together.
- **Browser check:** answer correctly, watch the countdown turn into "GO!" 10 s before the phase ends, and see the booth mark the player.

### Deliverable
✅ A head-start reward that replaces location hints, visible on phones and the booth.

---

## Stage 5b: Motion check, waiting players must stand still (added 2026-12-05)

**Goal:** players who should be waiting can't secretly walk.

### Use cases
| Who | Sees / happens |
|---|---|
| **Waiting player** (seekers during HIDE, hiders during SEEK, until their "GO!") | Phase box shows "🧍 Stand still: motion check is on" |
| **Walks the first time** (≈4 rhythmic steps) | Yellow full-screen **"⚠️ Don't move! If you move again, you'll be disqualified."** + vibration |
| **Walks again** (after a 5 s chance to stop) | Red full-screen **"❌ You're disqualified"**, no more questions. What disqualification does to the game comes in stage 6 |
| Turning around, gesturing, tapping, 1–2 steps | Allowed, nothing happens |
| First 3 s of each phase | Forgiven, so players have time to stop |
| iPhone | Asks motion permission when tapping "Join"; a "Tap to turn on the motion check" button appears if it's missing (e.g. after a reload) |

Rule change: seekers now **"freeze where you are"** during HIDE, not "wait at the booth", because from round 2 they're already out in the building.

### How it's tested
- Step detector with simulated sensor data: hand tremor, screen taps, turning the phone and 1–2 steps are ignored; normal and slow walking are detected.
- Game rules: who must stand still, start-of-phase grace, warning then disqualification, 5 s chance to stop, warning lasts the whole game, early release allows walking, reset for a new game.
- Real Chrome with simulated walking: warning screen, then disqualified screen.
- **Still to do on real phones:** check the sensitivity while walking with the phone in hand and in a pocket.

### Update: motion check required, 3 s warning, booth notice
- **Motion check required to play.** In the lobby each phone shows whether its motion check works (✅ ready / 📱 "Allow motion access" / ❌ "no motion sensor, play on a phone"). The booth marks players who aren't ready with ⏳. **Start counts only ready players**, and players who aren't ready are left out and join the next game automatically.
- **The warning shows for 3 seconds and disappears by itself.** No button, so nobody can walk around while "confirming" it.
- **The booth screen announces disqualifications** with a red notice ("❌ Bo is disqualified…") and marks the name in the team list.
- Testing with laptops: `npm run dev:quick:laptop` switches the motion requirement off.

### Known limits
- Only works while the game page is open (a locked phone isn't checked).
- Laptops have no motion sensor, so private-window test players are never checked.

---

## Update (2026-12-05): no points, extra player hides

- **Points removed completely:** no score, no "Top players" board, no "+10 / +50". The game is team-based only.
- **Odd number of players: the extra player is a hider** (e.g. 7 → 4 hiders, 3 seekers).

## Stage 6: Catching and win conditions ✅ done (2026-12-05)

> **As built:**
> - Hiders: "🙈 Found by a seeker? Show my code" (QR + 4-letter code), placed above the question.
> - Seekers: "📷 Scan hider" (camera) or type the code. Only while allowed to move: during SEEK, or after their early "GO!" in HIDE.
> - A catch takes the hider out: blue "You were caught" screen, notice on every phone and on the booth, +50 for the seeker.
> - Disqualified hider = out; disqualified seeker can't catch.
> - Seekers win when no free hider is left. Hiders win if all seekers are disqualified, or when time runs out (+50 per surviving hider).
> - Result screens show the reason and the list of catches.
> - Tested: 13 rule tests, plus Chrome with a fake camera showing a hider's QR (real scan), typed codes and both result screens.

### Original plan (1 h)

**Goal:** seekers catch hiders by QR scan, and the game ends with a winner.

### How to implement
- When the game starts, every hider gets a unique **4-character code** (avoiding characters that look alike, such as O/0 and I/1).
- Hider's phone: a "Found? Tap to show your code" panel with a **QR code** of the code plus the code in large text.
- Seeker's phone, during SEEK: a **"Scan QR" button** that opens the rear camera via `html5-qrcode`, plus a **manual code input** as a fallback.
- Server `catch(seekerId, code)` checks that:
  - the game is running
  - it's the SEEK phase
  - the catcher is a seeker
  - the code exists
  - that hider isn't already caught
- Then it marks the hider caught, gives +50 to the seeker, and posts "Anna caught Marko!" on the host feed.
- **Win check:**
  - all hiders caught → **seekers win** immediately
  - the last phase ends → **hiders win**, and each surviving hider gets +50
- Result screens:
  - host: winner, teams, leaderboard, "New game"
  - phone: win/lose, score, student-license button

### How to test
- **Logic tests:** every rule above, plus both win paths.
- **Manual:** 2 windows with a typed code catch → the host feed updates, and the game ends when the last hider is caught.
- **Real phones:** scan a hider's QR code with a seeker's phone camera.

### Deliverable
✅ **🎯 MVP: a complete, playable game** from QR join to winner screen, on real phones.

---

## Stage 7: Bot simulator (0.75 h)

**Goal:** test and demo full games without 10 real people.

### How to implement
`scripts/bots.js` (`npm run bots -- 8`) connects N fake players through `socket.io-client`. Each bot:
- joins with a fun name ("Kotlina🤖")
- walks a random path around a base location (set with `BASE_LAT`/`BASE_LNG`, ideally your venue)
- answers questions after 3–8 s with random choices
- as a seeker in SEEK, walks towards the nearest bot hider and "catches" it when within 4 m

Bots can be mixed with real players.

### How to test
`npm run dev:quick` + `npm run bots -- 8` → Start → the game plays itself to the end, with catches in the feed, rising scores and a winner. Run it 3 times and watch the server terminal for errors.

### Deliverable
✅ A one-command simulator for development, load checks and the **live demo** in front of the judges.

---

## Stage 8: Robustness and edge cases (1 h)

**Goal:** the game survives real-world chaos at a fair (SPEC §13.2).

### How to implement and test
| Case | Implementation | Test |
|---|---|---|
| Phone locks or reloads mid-game | Same `playerId` → restores role, score and hints | Reload a player window mid-game |
| Phone falls asleep | Screen Wake Lock API, re-requested when the page becomes visible again | Leave a phone idle for 2 min during a game |
| Disconnect mid-game | Player stays in the game, shown as "offline" on the host | Close a window; it greys out; reopen it; it's back |
| Late joiner | "Game in progress", then auto-joins when the lobby reopens | Join during a game, then reset |
| Location denied | Quiz still works; hint says "turn on location" | Deny permission in a window |
| No camera / camera denied | Manual code entry | Deny camera permission |
| A whole team leaves | End the game early | Close all hider windows |
| Double-tapping answers or catches | Server ignores duplicates and stale requests | Rapid clicking |

### Deliverable
✅ A hardened game, with each row of the table checked by hand.

---

## Stage 9: Visual polish and UX (1.25 h)

**Goal:** it looks like a JetBrains product and is readable from 3 metres away.

### How to implement
- A shared `theme.css`: dark background, the JetBrains gradient, JetBrains Sans and Mono (already in `public/fonts`).
- **Booth screen:** sized to read from a distance, with a huge timer, a coloured border per phase (pink = hide, blue = seek) and a "How to play" box in the lobby.
- **Phone:** large tap targets, team colours, a full-screen role reveal at game start.
- **Feedback:** vibration on phase change, new hint and catch; a flash animation on phase change.
- 🟡 Optional, if time allows: a sound on the booth for phase changes and catches.

### How to test
- Look at the booth screen from 3 m away: the phase and timer are readable.
- Play on an iPhone and an Android phone (Safari and Chrome): layout, permissions and vibration (iPhones don't vibrate from the web; that's acceptable).

### Deliverable
✅ A polished, on-brand UI on both screens.

---

## Stage 10: Field test, tuning and demo prep (1 h)

**Goal:** prove it works in the real space, and be ready to present.

### Tasks
1. **Field test** with 2–4 real phones plus bots, in the actual venue or hall.
2. **Tune** the hint radii, phase lengths and lockout based on what felt fun or frustrating.
3. **Production run check:** `npm run build && npm start` + tunnel, which is more stable than the dev server for the demo.
4. **Backup plan:** if the venue Wi-Fi blocks things, use a phone hotspot. If GPS fails indoors, demo with bots plus DevTools fake locations.
5. **Demo script** (3 minutes):
   - the problem (crowded booth)
   - scan the QR code live
   - bots fill the lobby
   - the game runs on the big screen
   - answer a question on the phone → fact + hint
   - catch
   - result + student license
6. Write a short `README.md` with how to run it.

### Deliverable
✅ A tuned game, a tested demo setup with a fallback, a demo script and a README.

---

## Testing strategy summary

| Level | Tool | When |
|---|---|---|
| **Logic tests** | `node --test` (built into Node, nothing to install) on `server/game.js` and `server/hints.js` | Every stage from 3 onwards; run with `npm test` |
| **Manual, multi-player** | Private browser windows + `npm run dev:quick` | Every stage |
| **Fake locations** | Chrome DevTools → Sensors | Stage 5 onwards |
| **Simulation** | `npm run bots` | Stage 7 onwards |
| **Real devices** | Phones through the cloudflared tunnel | Stages 1, 2, 5, 6, 10 |

## Main risks

| Risk | Impact | Mitigation |
|---|---|---|
| Poor GPS accuracy indoors | Hints feel random | Fuzzy ranges, accuracy warning, test early in **stage 5**, fall back to close/medium/far |
| Phones need HTTPS for location and camera | Nothing works on phones | Tunnel set up and checked in **stage 1** |
| Venue Wi-Fi blocks WebSockets or the tunnel | Players can't connect | Phone hotspot backup |
| Phones sleep or lose connection | Players drop out | Stable id + reconnection + wake lock (stages 2 and 8) |
| Running out of time | No demo | MVP line at 8 h, commit after every stage, polish is cuttable |
| Wrong facts in the quiz | Embarrassing at a JetBrains event | Check against official sources in stage 4 |
