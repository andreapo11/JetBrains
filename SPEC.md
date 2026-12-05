# JetBrains Hide & Seek: Product Specification

> **Status:** Draft v1 · 2026-12-05
> **Context:** JetBrains hackathon, solo developer, 12-hour build
>
> Labels used in this document:
> - ✅ **Decided**: agreed with the product owner
> - 🟡 **Assumption**: a proposed default; confirm or change it
> - ❓ **Open question**: needs a decision before or during implementation (all listed in §14)

---

## 1. Background and problem

At job fairs and student events the JetBrains booth is always crowded. Staff can't talk to everyone, so many students wait, get bored, and leave without learning anything about JetBrains.

## 2. Goal

A **self-service multiplayer game** that students start and play **without staff help**, which:

1. **Entertains**: a short, social, physical game that's fun to play and to watch.
2. **Educates**: players learn about JetBrains products, the company, and the student offering while playing.
3. **Takes pressure off the booth**: groups of players are busy for about 10 minutes, and part of the game happens away from the booth.

### Success criteria
- A student can go from scanning the QR code to playing in **under 30 seconds**, with no app install and no account.
- A full game runs from start to finish **without staff intervention**.
- Each player sees **several JetBrains facts** during one game.
- The game works reliably enough to **demo live** at the end of the hackathon.

### Non-goals (for the hackathon)
- Native mobile apps
- User accounts, login, or saved history
- Running multiple games in parallel at one booth
- Precise indoor positioning (UWB, BLE beacons)
- Anti-cheat beyond basic server-side rule checks
- Translations (English only)

## 3. Target users

| User | Description | Needs |
|---|---|---|
| **Player** | A university student at a job fair, on their own phone | Instant start, clear instructions, fun, short |
| **Booth staff** | A JetBrains employee at the booth | Zero or minimal effort: at most press "Start" or "Reset" |
| **Spectators** | People queuing or passing by | Can follow the game on the booth screen |

## 4. Glossary

| Term | Meaning |
|---|---|
| **Booth screen / host** | The single laptop at the JetBrains booth that shows the QR code and the game status |
| **Player device** | A participant's phone, running the game in the browser |
| **Hider** | A player whose goal is to stay uncaught until the game ends |
| **Seeker** | A player whose goal is to catch every hider |
| **Game** | One full session, from lobby to result (~10 minutes) |
| **Round** | One hide phase followed by one seek phase |
| **Phase** | Part of a round: **Hide** or **Seek** |
| **Hint** | Distance-based information about the opposing team, earned by answering a quiz question correctly |
| **Catch** | A seeker scanning a hider's personal QR code, which removes the hider from play |

## 5. Devices and setup

- ✅ **One laptop** at the booth acts as the host and shows the booth screen.
- ✅ Players join **by scanning a QR code** shown on the booth screen with their own phone.
- ✅ The game runs **in the phone's web browser**, with no installation.
- Device location is needed for hints, so the game must be served over **HTTPS**, which browsers require for location access.
- 🟡 A phone's camera is used to scan other players' QR codes, with manual code entry as a fallback.

## 6. Game flow

### 6.1 Lobby
1. The booth screen shows a large **QR code** and the list of players who have joined.
2. A player scans the QR code and the game page opens on their phone.
3. The player enters a **nickname** (max 16 characters) and grants **location permission**.
4. The player appears on the booth screen's list.
5. Once **at least the minimum number of players** have joined, the game can start.
   - ✅ The minimum is **configurable**. Default **6**; the ideal group is **10**.
   - ❓ Does the game start **automatically** when the minimum or target is reached (with a countdown), or does someone press **Start**? See §14.
   - 🟡 Maximum players per game: **10**. Anyone who joins after that waits for the next game.

### 6.2 Team assignment
- ✅ When the game starts, players are randomly split into **hiders** and **seekers**, half each (5 + 5 with 10 players).
- 🟡 With an odd number, the extra player becomes a **seeker**.
- ✅ **Roles never swap** during a game.
- Each player's phone clearly shows their role.

### 6.3 Rounds and phases
- ✅ A game lasts **10 minutes** in total, split into **5 rounds**.
- ✅ Each round has two phases in this order:

| Phase | Hiders | Seekers |
|---|---|---|
| **Hide** | Move and hide | Answer quiz questions to earn hints about hiders |
| **Seek** | Answer quiz questions to earn hints about seekers | Search for hiders using their hints, and catch them |

- 🟡 Phase lengths: each round is 2 minutes, so **1 minute hide + 1 minute seek**. ❓ Or is it 2 min + 2 min per round (20-minute game)? See §14.
- ✅ The purpose of short rounds is to **stop players from simply running away** and to keep the game near the booth area.
- ❓ Can hiders **move during the seek phase**, or must they stay where they are? See §14.
- Every phase change is announced clearly on the booth screen and on every phone (big banner, vibration).

### 6.4 End of game
- ✅ **Seekers win** as soon as **every hider is caught**.
- ✅ **Hiders win** if at least one hider is still uncaught when time runs out.
- 🟡 This reading is based on "hiders win if they catch all seekers, and vice versa". **Confirm that hiders don't catch seekers.**
- The booth screen shows the winning team, the final teams, and a leaderboard.
- Each phone shows the result and a **call to action**: get the free JetBrains student license, and visit the booth.
- 🟡 After the result screen, the lobby reopens for the next group (automatically or with one tap by staff).

## 7. Quiz

### 7.1 When players answer
- ✅ Players answer questions **while it's not their turn to move**: seekers during the hide phase, hiders during the seek phase.
- 🟡 Caught hiders may keep answering for points (to keep learning), but they no longer get hints.

### 7.2 Question format
- Multiple choice, **4 options**, exactly one correct answer.
- Each question has a **short fact** (1–2 sentences) shown after answering, whether the answer was right or wrong. **This is the main way players learn.**
- Questions are stored in an editable data file, so staff can change them without touching code.

### 7.3 Question topics
| Topic | Examples |
|---|---|
| IDEs | Which IDE is for Python / Go / Rust / .NET… |
| Kotlin | Created by JetBrains, named after an island, Android "Kotlin-first", Multiplatform |
| Productivity and shortcuts | Search Everywhere (Shift Shift), Alt+Enter, Rename (Shift+F6) |
| Other products | TeamCity, YouTrack, Qodana, Junie (AI agent), JetBrains Mono |
| Company | Founded in 2000 in Prague |
| Students | Free educational license, JetBrains Academy |

- 🟡 About **30 questions** in the first version. A player shouldn't get the same question twice in one game.
- 🟡 After a **wrong answer**, the player waits **3 seconds** before the next question, to stop random guessing.

## 8. Reward for a correct answer (replaces location hints)

> **Changed (2026-12-05):** location-based hints are **out of scope for now**. Indoors on campuses GPS is too inaccurate (±20–50 m, no floors), and zone QR codes were rejected. The original hint design is kept below for reference.

- ✅ A waiting player gets **one question per waiting turn**.
- ✅ **Correct answer:** the player may **start moving 10 seconds before the phase ends** (configurable). Their phone shows a personal countdown and then "🏃 GO!". The booth marks them "moving early".
- ✅ **Wrong answer:** the player waits the full phase. They still see the right answer and the fact.
- Correct answers also give +10 points for the leaderboard.

### Original hint design (not implemented)

### 8.1 Principle
- ✅ Each **correct answer** gives the player **one hint** about the **opposing team**.
- ✅ Hints are **distance-based**. Examples from the product owner:
  - Seeker: *"A hider is within 20 m of you."* / *"There's no one near you."*
  - Hider: *"2 chasers are close."* / *"One chaser is 59 m from you."*

### 8.2 Hint types
| Type | Example (seeker) | Example (hider) |
|---|---|---|
| **Nearest distance** | "Nearest hider is about 30 m away." | "Nearest seeker is about 60 m away." |
| **Count in radius** | "2 hiders within 50 m of you!" | "No seekers within 20 m of you." |
| **Direction** 🟡 | "Nearest hider is to the north-east, ~40 m." | "Nearest seeker is to the south, ~20 m." |

- Radii used for the "count" hints: 🟡 **20 m, 50 m, 100 m**.
- Only **uncaught** players of the opposing team count.
- Hints are based on the **latest known location** of everyone involved at the moment the hint is generated (a snapshot, not live tracking).
- A player's hints are listed on their phone with how old each one is ("12 s ago").

### 8.3 Accuracy and fairness
- GPS inside fair halls is inaccurate (±5–30 m or worse), so distances are **rounded** (to the nearest 10 m) and given as **ranges**, never exact coordinates.
- If the player's own location accuracy is poor, the hint says so ("weak GPS, so treat this as rough").
- **No player ever sees another player's exact position.** Locations are only used on the server to calculate hints.

### 8.4 Location technology
- ✅ Must use real distance information.
- 🟡 **Browser geolocation (GPS / Wi-Fi positioning)**, chosen because:
  - It works in mobile browsers on iOS and Android with no install.
  - Bluetooth and UWB proximity aren't available to web pages on iPhones, so they'd need a native app, which doesn't fit 12 hours.
- Fallback if location isn't available: the player still gets the quiz and facts, and the hint says location is needed.

## 9. Catching

- ✅ A catch happens by **scanning a QR code**: every hider has a **personal QR code** on their phone, and the seeker scans it with their phone.
- 🟡 Each hider also has a short **4-character code** under the QR, which the seeker can type if the camera doesn't work.
- 🟡 Catches only count during the **seek phase**.
- 🟡 A caught hider is out: they're marked "caught" on the booth screen, and they keep the quiz for points (see §7.1).
- The booth screen and the seeker's phone confirm the catch ("Anna caught Marko!").

## 10. Scoring 🟡

The win condition is team-based (§6.4). Individual points feed the leaderboard and give a sense of progress:

| Action | Points |
|---|---|
| Correct quiz answer | +10 |
| Catching a hider | +50 |
| Hider surviving to the end | +50 |

❓ Is an individual leaderboard wanted at all, or team result only? See §14.

## 11. Screens

### 11.1 Booth screen (laptop, large display)
| State | Content |
|---|---|
| **Lobby** | Title, large join QR code, joined players with count vs minimum, Start button (if manual start), short "how to play" |
| **In game** | Current round (e.g. 3/5), phase (**HIDE** / **SEEK**) in large type, countdown, hider and seeker lists (caught hiders crossed out), live event feed (catches, phase changes), leaderboard |
| **Result** | Winning team, teams, leaderboard, student-license call to action, "New game" |
| **Staff controls** (unobtrusive) | Start, reset game, skip phase (for demos) |

### 11.2 Player phone
| State | Content |
|---|---|
| **Join** | Nickname input, short explanation, location-privacy note, "Let's play" |
| **Waiting in lobby** | "You're in", player count, "keep this page open" |
| **Game in progress (late joiner)** | "Game in progress, you'll join the next one" |
| **Role reveal** | Big "You are a HIDER/SEEKER" with a one-line goal |
| **Hider, hide phase** | "Go hide now!", plus access to their own catch QR code |
| **Seeker, seek phase** | "Go find them!", Scan QR button, manual code entry, hints list |
| **Quiz (whoever's turn)** | Question, 4 answers, then correct/wrong + fact + new hint, then "Next question" |
| **Caught** | "You were caught", quiz continues for points |
| **Result** | Win/lose, personal score, student-license link |

Always visible during a game: role, round/phase, countdown, score, location status.

### 11.3 UX requirements
- **Mobile-first**, readable in one hand, large tap targets.
- **JetBrains visual style**: dark theme, JetBrains gradient, JetBrains Sans and Mono fonts.
- Phones **vibrate** on phase changes, new hints, and catches.
- The screen stays on during a game (Wake Lock), so phones don't sleep and drop out.

## 12. Configuration

All parameters can be changed without code changes:

| Parameter | Default | Note |
|---|---|---|
| Minimum players | 6 | ✅ configurable |
| Maximum players | 10 | 🟡 |
| Rounds | 5 | ✅ |
| Hide phase length | 60 s | 🟡 see §6.3 |
| Seek phase length | 60 s | 🟡 see §6.3 |
| Wrong-answer lockout | 3 s | 🟡 |
| Hint radii | 20 / 50 / 100 m | 🟡 |
| Points | 10 / 50 / 50 | 🟡 |

A **quick test preset** (e.g. 20 s phases, 3 rounds) should be available for development and demos.

## 13. Non-functional requirements

### 13.1 Technical
- **Web only**: a host page and a player page, plus one game server that keeps everyone in sync **in real time**.
- The **server is the referee**: it holds the authoritative game state, the timers, every location, and the quiz answers. Clients only show what the server sends them, so players can't cheat by inspecting the page.
- Served over **HTTPS** (a tunnel such as cloudflared, or a deployment).
- Starting point: the existing Vite project in this repository.

### 13.2 Reliability and edge cases
| Situation | Expected behaviour |
|---|---|
| Phone locks or the page reloads | The player **reconnects as the same player** automatically |
| A player leaves during the lobby | They're removed from the list |
| A player disconnects during a game | They stay in the game, shown as offline, and can rejoin |
| Someone joins mid-game | Shown "game in progress", then joins the next lobby automatically |
| Location denied or unavailable | The player can still play; hints explain that location is needed |
| Camera unavailable | Manual code entry |
| Everyone on one team leaves | 🟡 The game ends early |
| Server restarts | The current game is lost (acceptable for the hackathon) |

### 13.3 Privacy
- No account, no personal data beyond a nickname.
- Locations are used **only during the game**, **never shown** to other players, and **never stored** after the game.
- The join page tells players this before asking for location access.

### 13.4 Testing and demo
- A **bot simulator** that adds fake players who walk around, answer questions, and catch each other, so the game can be tested and demoed without 10 real people.
- Must be demoable on one laptop plus 1–2 real phones.

## 14. Open questions

| # | Question | Default if not answered |
|---|---|---|
| 1 | **Win condition:** confirm that seekers win by catching all hiders, and hiders win by surviving until time runs out. Hiders don't catch seekers. | As described |
| 2 | **Phase length:** 1 min hide + 1 min seek per round (10-minute game), or 2 + 2 (20-minute game)? | 1 + 1 |
| 3 | **Seek phase:** can hiders move while seekers are hunting, or must they stay put? | May move |
| 4 | **Starting the game:** automatic countdown when enough players join, or staff presses Start? | Staff presses Start |
| 5 | **Play area:** is there a boundary (e.g. "stay inside hall B")? Shown in the instructions? | Told verbally / in the instructions |
| 6 | **Leaderboard:** individual points, or team result only? | Both |
| 7 | **Hint types:** is the direction hint OK, or distance only? | Include direction |
| 8 | **Reward:** do winners get anything physical (stickers, swag)? | None in software, just a CTA |
| 9 | **Caught hiders:** keep answering for points, or do they just watch? | Keep answering |
| 10 | **Number of games:** one game at a time at the booth? | Yes |

## 15. Out of scope / future ideas
- Bluetooth or UWB proximity through a native app, for accurate indoor distances
- Several games running at once, with game codes
- Photo hints ("here's what I see")
- Power-ups (fake hint, freeze a seeker for 10 s)
- Admin panel for editing questions
- Analytics: questions answered, % correct, conversions to student-license sign-ups
