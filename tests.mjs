// Headless playtest: proves the match loop closes without a human.
// A bot plays team A against the AI on every difficulty; unit checks force
// a goal, a keeper save, a pass, a tackle and a golden-goal finish.
// Run: node tests.mjs

import { newMatch, step, botInput, playerById, FIELD, MATCH_SECONDS } from './game/src/game.js';

let passed = 0;
function check(name, cond) {
  if (!cond) { console.error(`FAIL ${name}`); process.exitCode = 1; }
  else { passed += 1; console.log(`pass ${name}`); }
}
const DT = 1 / 60;

function runBotMatch(seed, difficulty, maxSeconds = 240) {
  const s = newMatch(seed, difficulty);
  const seen = new Set();
  let steps = 0;
  while (s.phase !== 'fulltime' && steps < maxSeconds * 60) {
    const input = s.phase === 'play' ? botInput(s) : undefined;
    for (const e of step(s, input, DT)) seen.add(e.type);
    steps += 1;
    for (const p of s.players) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error(`non-finite player ${p.id}`);
    }
    if (!Number.isFinite(s.ball.x) || !Number.isFinite(s.ball.y)) throw new Error('non-finite ball');
  }
  return { s, seen, steps };
}

// Full matches on all three difficulties reach a decided full-time.
for (const diff of ['street', 'pro', 'legend']) {
  const { s, seen } = runBotMatch(7, diff);
  check(`${diff}: match reaches fulltime`, s.phase === 'fulltime');
  check(`${diff}: winner or draw recorded`, s.winner === 'A' || s.winner === 'B' || s.winner === null);
  check(`${diff}: shots were taken`, s.stats.shotsA + s.stats.shotsB > 0);
  check(`${diff}: goals happened`, s.scoreA + s.scoreB > 0);
  check(`${diff}: whistle + goal events fired`, seen.has('whistle') && seen.has('goal'));
  console.log(`  ${diff}: A ${s.scoreA} - ${s.scoreB} B, shots ${s.stats.shotsA}/${s.stats.shotsB}, saves ${s.stats.savesA}/${s.stats.savesB}, tackles ${s.stats.tackles}, passes ${s.stats.passes}`);
}

// The bot can win on Street — the game is beatable, not a wall.
{
  let wins = 0;
  for (const seed of [7, 21, 99]) {
    const { s } = runBotMatch(seed, 'street');
    if (s.winner === 'A') wins += 1;
  }
  check('bot wins at least one Street match in three seeds', wins >= 1);
}

// Forced goal: a shot placed past the keeper scores for A.
{
  const s = newMatch(3, 'pro');
  s.phase = 'play';
  s.ball.owner = null;
  s.ball.x = FIELD.right - 60;
  s.ball.y = FIELD.centerY - 40;
  s.ball.vx = 700;
  s.ball.vy = 0;
  s.ball.shotBy = 'A';
  const gk = playerById(s, 'B0');
  gk.x = FIELD.right - 16; gk.y = FIELD.centerY + 50; gk.dive = 0;
  let goal = false;
  for (let i = 0; i < 30 && !goal; i++) {
    for (const e of step(s, undefined, DT)) if (e.type === 'goal' && e.team === 'A') goal = true;
  }
  check('forced shot scores for A', goal && s.scoreA === 1);
}

// Keeper save: a shot straight at a set keeper is saved, not a goal.
{
  const s = newMatch(5, 'pro');
  s.phase = 'play';
  s.ball.owner = null;
  s.ball.x = FIELD.right - 190;
  s.ball.y = FIELD.centerY;
  s.ball.vx = 640;
  s.ball.vy = 0;
  s.ball.shotBy = 'A';
  const gk = playerById(s, 'B0');
  gk.x = FIELD.right - 16; gk.y = FIELD.centerY;
  let saved = false;
  let goal = false;
  for (let i = 0; i < 60; i++) {
    for (const e of step(s, undefined, DT)) {
      if (e.type === 'save' && e.team === 'B') saved = true;
      if (e.type === 'goal') goal = true;
    }
  }
  check('set keeper saves a straight shot', saved && !goal && s.stats.savesB >= 1);
}

// Pass transfers possession to a teammate.
{
  const s = newMatch(11, 'pro');
  s.phase = 'play';
  const fw = playerById(s, 'A4');
  fw.x = 480; fw.y = FIELD.centerY;
  s.ball.owner = 'A4';
  s.ball.x = fw.x + 14; s.ball.y = fw.y;
  s.controlled = 'A4';
  step(s, { mx: 0, my: 0, pass: true }, DT);
  check('pass releases the ball', s.ball.owner === null);
  let received = false;
  for (let i = 0; i < 240 && !received; i++) {
    step(s, undefined, DT);
    if (s.ball.owner && s.ball.owner.startsWith('A') && s.ball.owner !== 'A4') received = true;
    if (s.ball.owner === 'A4') break;
  }
  check('pass reaches a teammate', received);
  check('control follows the pass', s.controlled !== 'A4');
}

// Tackle: a lunging defender can steal from the carrier.
{
  let steals = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = newMatch(seed, 'pro');
    s.phase = 'play';
    const carrier = playerById(s, 'B4');
    carrier.x = 480; carrier.y = FIELD.centerY;
    s.ball.owner = 'B4';
    s.ball.x = carrier.x - 14; s.ball.y = carrier.y;
    const me = playerById(s, s.controlled);
    me.x = carrier.x - 16; me.y = carrier.y;
    step(s, { mx: 0, my: 0, shootHeld: true }, DT);
    if (s.ball.owner === me.id) steals += 1;
  }
  check('player tackle steals sometimes (not never, not always)', steals >= 1 && steals <= 11);
}

// Golden goal: level at full time, next goal wins.
{
  const s = newMatch(13, 'street');
  s.phase = 'play';
  s.clock = 0.05;
  s.scoreA = 1; s.scoreB = 1;
  let golden = false;
  for (let i = 0; i < 20 && !golden; i++) {
    for (const e of step(s, undefined, DT)) if (e.type === 'golden') golden = true;
  }
  check('level score triggers golden goal', golden && s.golden);
  s.ball.owner = null;
  s.ball.x = FIELD.right - 40; s.ball.y = FIELD.centerY;
  s.ball.vx = 800; s.ball.vy = 0; s.ball.shotBy = 'A';
  const gk = playerById(s, 'B0');
  gk.x = FIELD.right - 16; gk.y = FIELD.centerY - 52;
  for (let i = 0; i < 300 && s.phase !== 'fulltime'; i++) step(s, undefined, DT);
  check('golden goal ends the match for the scorer', s.phase === 'fulltime' && s.winner === 'A');
}

// Clock: a match cannot run forever.
{
  const { steps } = runBotMatch(42, 'pro');
  check('match length is bounded', steps < (MATCH_SECONDS + 40) * 60);
}

// Fuzz: random inputs never break the sim.
{
  const s = newMatch(1234, 'legend');
  let ok = true;
  for (let i = 0; i < 60 * 60; i++) {
    const input = {
      mx: Math.sin(i * 0.37), my: Math.cos(i * 0.53),
      sprint: i % 3 === 0, shootHeld: i % 50 < 20, shootReleased: i % 50 === 20,
      pass: i % 77 === 0, switchPlayer: i % 91 === 0,
    };
    step(s, input, DT);
    if (!Number.isFinite(s.ball.x) || !Number.isFinite(s.clock)) { ok = false; break; }
    if (s.phase === 'fulltime') break;
  }
  check('fuzz inputs stay finite', ok);
}

console.log(`${passed} checks passed`);
