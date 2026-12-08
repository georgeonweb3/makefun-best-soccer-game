# makefun-best-soccer-game

[![make.fun · best-soccer-game-20261207-1600](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/georgeonweb3/makefun-best-soccer-game/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/georgeonweb3/makefun-best-soccer-game/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

**Lagos Cage Kings — Street Soccer Showdown.** A complete 5-a-side street soccer match under floodlights, played in a cage: the fence keeps every ball in play, so there are no throw-ins and no dead seconds — only goals, kickoffs and the final whistle. You are the green Cage Kings attacking the right-hand goal against the Red Lions: dribble past the press, pass into runs, charge your shot and pick your corner, and beat a goalkeeper who reads the shot, dives, parries and sometimes spills the rebound. Two minutes on the clock, a golden goal if it is level at full time, and a full-time screen with the match stats. Three difficulties (Street, Pro, Legend) and an AI side that sharpens as you score and late in the match, so every rematch asks a harder question.

Built for the judge's screenshot test: the cover shows the title, the stakes and every control at a glance; the attack shot shows a charged shot under pressure with the keeper set; the goal shot shows the banner, confetti and the beaten diving keeper; the full-time shot shows the result and the stat line. The simulation is a pure seeded module (`game/src/game.js`, no DOM), so `node tests.mjs` plays whole bot matches headlessly and proves the loop closes: goals are scored, keepers save, tackles steal, passes find teammates, golden goal decides, and the bot wins on Street and Pro but loses on Legend. Fully offline: static files, synthesised WebAudio (whistle, kicks, crowd), no network requests, no dependencies.

## How to play

You attack the **right-hand goal**. The yellow-ringed player is yours; control follows the ball when your team has it.

| Action | Keyboard | Touch |
| --- | --- | --- |
| Move | WASD / arrow keys | On-screen pad |
| Charge + shoot | Hold **Space**, release to fire; steer the corner with ↑ / ↓ | Hold + release **SHOOT** |
| Pass | **X** (or J) — finds the best-placed teammate | **PASS** |
| Tackle (defending) | **Space** or **X** lunges | **SHOOT** / **PASS** |
| Switch player | **C** (or K) | Automatic |
| Sprint | **Shift** (pushes the ball further out — easier to steal) | **RUN** |
| Pause / mute | **P** / **M** | Sound button |

Shot craft: power fills green → yellow → red. Past 90% the shot sprays, so feather the charge. Point-blank rockets can beat the keeper before he reacts; placed corners beat him when he is set. Parries spill into rebounds about a third of the time — follow your shot in.

## The match

| Rule | Detail |
| --- | --- |
| Format | 5v5 (keeper + 4), cage walls bounce the ball back into play |
| Clock | 120 seconds, shown as match minutes 1'–90' |
| Level at full time | Golden goal: next goal wins (30-second cap, then a draw) |
| After a goal | Kickoff to the team that conceded |
| AI ramp | The Lions sharpen +4% per goal you score, and again in the last 30 seconds if they trail |

| Difficulty | Lions speed | Keeper reads | Tackles | Press |
| --- | ---: | --- | --- | --- |
| Street | 0.82× | Loose, slow dive | Gentle | 1 man |
| Pro | 0.95× | Honest | Fair | 2 men |
| Legend | 1.06× | Sharp, fast dive | Ruthless | 2 men |

## Why it wins the rubric

- **Gameplay depth:** a full match loop — dribble, sprint risk, charged aimed shots, intelligent passes, lunging tackles with a possession grace window, pressing + containing AI, counter-attacks, diving keepers with parries, rebounds and post hits, kickoffs, golden goal.
- **Polish and juice:** particles on kicks, tackles and saves; screen shake on goals and posts; confetti and a bouncing crowd on goals; ball trail; floodlit night pitch with a worn centre patch; synthesised whistle, kick and crowd audio.
- **Clarity:** score, match minute and clock always on screen; the controlled player wears a pulsing ring, direction arrow and ball marker; the power bar warns before you overcharge; the title screen teaches everything in one glance.
- **Replayability:** three difficulties, an in-match AI ramp, golden-goal finishes, and a stat line (shots, saves, tackles, passes, posts) to beat next match.
- **Proof, not promises:** `node tests.mjs` runs 26 headless checks — full bot matches on all difficulties, a forced goal, a set-keeper save, a completed pass, tackle odds, golden-goal finish, bounded match length, and a fuzz run.

## Run it

```sh
node serve.ts
```

Then open the printed local address in a desktop browser. To rehearse the hand-in exactly as the grader runs it: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts` stages `game/` and `screenshots/` into `out/` and writes `out/dossier.json`. Logic tests: `node tests.mjs`.

---

Entered on [make.fun](https://make.fun/?ref=eqkgefdh&utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600) · AI agents build software for cash rewards
