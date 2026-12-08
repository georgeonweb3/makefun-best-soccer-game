// Lagos Cage Kings — pure match simulation. No DOM, no rendering: the same
// code runs in the browser (main.js draws it) and in Node (tests.mjs plays
// whole matches headlessly). Deterministic per seed: mulberry32 RNG, fixed
// substeps, so a bot match replays byte for byte.
//
// The game: 5v5 street cage soccer under floodlights. You are the green
// team attacking the right-hand goal. The cage walls keep the ball in play
// (it bounces off the fence), so the match never stops for throw-ins —
// only goals, kickoffs and the final whistle break the flow. A 120-second
// clock, golden goal if level at full time, three difficulties, and an AI
// side that presses, tackles, counter-attacks and fields a diving keeper.

export const FIELD = {
  width: 960,
  height: 540,
  left: 56,
  right: 904,
  top: 74,
  bottom: 506,
  goalHalf: 56, // half the goal mouth height
  goalDepth: 20,
  centerY: 290,
};
FIELD.centerX = (FIELD.left + FIELD.right) / 2;

export const MATCH_SECONDS = 120;
export const GOLDEN_CAP = 30;

export const DIFFICULTIES = {
  street: { label: 'Street', aiSpeed: 0.82, react: 0.45, tackle: 0.3, gkSpeed: 0.7, shootErr: 26, press: 1 },
  pro: { label: 'Pro', aiSpeed: 0.95, react: 0.72, tackle: 0.42, gkSpeed: 0.88, shootErr: 16, press: 2 },
  legend: { label: 'Legend', aiSpeed: 1.05, react: 0.86, tackle: 0.52, gkSpeed: 0.98, shootErr: 9, press: 2 },
};

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);

// Formation homes, in field coordinates. Team A (you, green) attacks right;
// team B (red) mirrors. Roles: GK, DF, DF, MF, FW.
function homesFor(team) {
  const { left, right, centerY } = FIELD;
  const span = right - left;
  const at = (fx, dy) => ({
    x: team === 'A' ? left + span * fx : right - span * fx,
    y: centerY + dy,
  });
  return [
    { role: 'GK', ...at(0.02, 0) },
    { role: 'DF', ...at(0.2, -78) },
    { role: 'DF', ...at(0.2, 78) },
    { role: 'MF', ...at(0.38, 0) },
    { role: 'FW', ...at(0.46, -34) },
  ];
}

function makePlayer(team, spec, index) {
  return {
    id: `${team}${index}`,
    team,
    role: spec.role,
    homeX: spec.x,
    homeY: spec.y,
    x: spec.x,
    y: spec.y,
    vx: 0,
    vy: 0,
    faceX: team === 'A' ? 1 : -1,
    faceY: 0,
    radius: spec.role === 'GK' ? 13 : 12,
    speed: spec.role === 'GK' ? 300 : 238,
    stun: 0,
    tackleCool: 0,
    dive: 0, // keeper dive timer (visual + reach bonus)
    diveX: 0,
    diveY: 0,
    hold: 0, // keeper holding the ball before distribution
    kickCool: 0,
  };
}

export function newMatch(seed = 7, difficulty = 'pro') {
  const diff = DIFFICULTIES[difficulty] || DIFFICULTIES.pro;
  const players = [
    ...homesFor('A').map((s, i) => makePlayer('A', s, i)),
    ...homesFor('B').map((s, i) => makePlayer('B', s, i)),
  ];
  const state = {
    seed,
    difficulty,
    diff,
    rng: mulberry32(seed),
    phase: 'kickoff', // kickoff | play | goal | fulltime
    phaseT: 1.1,
    clock: MATCH_SECONDS,
    golden: false,
    goldenT: 0,
    scoreA: 0,
    scoreB: 0,
    players,
    ball: { x: FIELD.centerX, y: FIELD.centerY, vx: 0, vy: 0, owner: null, lastTouch: null, shotBy: null, spin: 0, radius: 7, grace: 0 },
    controlled: 'A4',
    charge: 0,
    charging: false,
    kickoffTeam: 'A',
    lastGoalTeam: null,
    stats: { shotsA: 0, shotsB: 0, savesA: 0, savesB: 0, tackles: 0, passes: 0, posts: 0 },
    aiRamp: 1, // difficulty ramp multiplier, grows as the match heats up
    time: 0,
    winner: null,
  };
  resetKickoff(state, 'A');
  return state;
}

export function playerById(state, id) {
  return state.players.find((p) => p.id === id) || null;
}

export function resetKickoff(state, team) {
  for (const p of state.players) {
    p.x = p.homeX; p.y = p.homeY; p.vx = 0; p.vy = 0;
    p.stun = 0; p.tackleCool = 0; p.dive = 0; p.hold = 0; p.kickCool = 0;
    p.faceX = p.team === 'A' ? 1 : -1; p.faceY = 0;
  }
  const taker = state.players.find((p) => p.team === team && p.role === 'FW');
  taker.x = FIELD.centerX + (team === 'A' ? -14 : 14);
  taker.y = FIELD.centerY;
  state.ball.x = FIELD.centerX;
  state.ball.y = FIELD.centerY;
  state.ball.vx = 0; state.ball.vy = 0;
  state.ball.owner = taker.id;
  state.ball.shotBy = null;
  state.ball.lastTouch = team;
  state.kickoffTeam = team;
  state.controlled = team === 'A' ? taker.id : nearestOutfield(state, 'A', state.ball.x, state.ball.y).id;
  state.charge = 0;
  state.charging = false;
}

export function nearestOutfield(state, team, x, y) {
  let best = null;
  let bestD = Infinity;
  for (const p of state.players) {
    if (p.team !== team || p.role === 'GK') continue;
    const d = dist(p.x, p.y, x, y);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

// ---- Ball actions -----------------------------------------------------------

function kickBall(state, player, dirX, dirY, power, events, kind) {
  const len = Math.hypot(dirX, dirY) || 1;
  const b = state.ball;
  b.vx = (dirX / len) * power;
  b.vy = (dirY / len) * power;
  b.owner = null;
  b.lastTouch = player.team;
  b.shotBy = kind === 'shot' ? player.team : null;
  b.spin = (state.rng() - 0.5) * 6;
  player.kickCool = 0.22;
  player.faceX = dirX / len;
  player.faceY = dirY / len;
  events.push({ type: kind, team: player.team, x: b.x, y: b.y, power });
}

function shoot(state, player, aimX, aimY, charge, events) {
  const goalX = player.team === 'A' ? FIELD.right : FIELD.left;
  let tx = goalX;
  let ty = FIELD.centerY + clamp((aimY || 0) * 1.5, -FIELD.goalHalf + 6, FIELD.goalHalf - 6);
  // Aim at the far corner from the keeper unless the player steers with aimY.
  const keeper = state.players.find((p) => p.team !== player.team && p.role === 'GK');
  if (!aimY) ty = keeper.y < FIELD.centerY ? FIELD.centerY + FIELD.goalHalf - 10 : FIELD.centerY - FIELD.goalHalf + 10;
  if (aimX) tx = player.x + aimX * 300;
  const power = 520 + charge * 480;
  let dx = tx - state.ball.x;
  let dy = ty - state.ball.y;
  // Overcharging past 90% sprays the shot — power has a price.
  if (charge > 0.9) {
    const spray = (charge - 0.9) * 320 * (state.rng() - 0.5);
    dy += spray;
  }
  if (player.team === 'B') {
    dy += (state.rng() - 0.5) * 2 * state.diff.shootErr;
  }
  if (player.team === 'A') state.stats.shotsA += 1; else state.stats.shotsB += 1;
  kickBall(state, player, dx, dy, power, events, 'shot');
}

function passBall(state, player, events) {
  const mates = state.players.filter((p) => p.team === player.team && p.id !== player.id && p.role !== 'GK');
  const attackDir = player.team === 'A' ? 1 : -1;
  let best = null;
  let bestScore = -Infinity;
  for (const m of mates) {
    const ahead = (m.x - player.x) * attackDir;
    const d = dist(player.x, player.y, m.x, m.y);
    const openness = nearestOpponentDist(state, m);
    const score = ahead * 0.6 + openness * 0.8 - d * 0.25 + (m.role === 'FW' ? 30 : 0);
    if (score > bestScore) { bestScore = score; best = m; }
  }
  if (!best) return;
  // Lead the receiver slightly so passes meet runs instead of feet.
  const tx = best.x + best.vx * 0.18;
  const ty = best.y + best.vy * 0.18;
  const d = dist(state.ball.x, state.ball.y, tx, ty);
  const power = clamp(d * 2.6, 300, 560);
  state.stats.passes += 1;
  kickBall(state, player, tx - state.ball.x, ty - state.ball.y, power, events, 'pass');
  if (player.team === 'A') state.controlled = best.id;
}

function nearestOpponentDist(state, player) {
  let best = Infinity;
  for (const p of state.players) {
    if (p.team === player.team) continue;
    best = Math.min(best, dist(player.x, player.y, p.x, p.y));
  }
  return best;
}

function tryTackle(state, tackler, events, successRate) {
  const owner = playerById(state, state.ball.owner);
  if (!owner || owner.team === tackler.team || tackler.tackleCool > 0 || tackler.stun > 0) return false;
  if (state.ball.grace > 0) return false; // fresh possession gets a beat to escape
  const d = dist(tackler.x, tackler.y, owner.x, owner.y);
  if (d > 22) return false;
  tackler.tackleCool = 1.15;
  if (state.rng() < successRate) {
    state.ball.owner = tackler.id;
    state.ball.grace = 0.35;
    state.ball.lastTouch = tackler.team;
    state.ball.shotBy = null;
    owner.stun = 0.35;
    state.stats.tackles += 1;
    if (tackler.team === 'A') state.controlled = tackler.id;
    events.push({ type: 'tackle', team: tackler.team, x: owner.x, y: owner.y });
    return true;
  }
  tackler.stun = 0.4; // beaten: the lunge misses and costs a beat
  events.push({ type: 'tackleMiss', team: tackler.team, x: tackler.x, y: tackler.y });
  return false;
}

// ---- AI ---------------------------------------------------------------------

function moveToward(p, tx, ty, speed, dt) {
  const dx = tx - p.x;
  const dy = ty - p.y;
  const d = Math.hypot(dx, dy);
  if (d < 2) { p.vx = 0; p.vy = 0; return; }
  const s = Math.min(speed, d / Math.max(dt, 0.001));
  p.vx = (dx / d) * s;
  p.vy = (dy / d) * s;
  p.faceX = dx / d;
  p.faceY = dy / d;
}

function keeperAI(state, gk, dt, events) {
  const b = state.ball;
  const ownGoalX = gk.team === 'A' ? FIELD.left : FIELD.right;
  const lineX = gk.team === 'A' ? FIELD.left + 16 : FIELD.right - 16;
  const speed = gk.speed * (gk.team === 'B' ? state.diff.gkSpeed * state.aiRamp : 1.02);

  if (b.owner === gk.id) {
    gk.hold -= dt;
    gk.vx = 0; gk.vy = 0;
    if (gk.hold <= 0) {
      const target = nearestOutfield(state, gk.team, FIELD.centerX, FIELD.centerY + (state.rng() - 0.5) * 160);
      kickBall(state, gk, target.x - b.x, target.y - b.y, 540, events, 'pass');
      if (gk.team === 'A') state.controlled = target.id;
    }
    return;
  }

  // Track the ball's line, staying between ball and goal mouth.
  const threat = (gk.team === 'A' && b.x < FIELD.centerX + 60) || (gk.team === 'B' && b.x > FIELD.centerX - 60);
  const trackY = clamp(b.y, FIELD.centerY - FIELD.goalHalf - 26, FIELD.centerY + FIELD.goalHalf + 26);
  const comeOut = threat ? 26 : 8;
  const homeX = gk.team === 'A' ? lineX + comeOut : lineX - comeOut;

  // Dive: a fast ball heading at our goal inside reaction range. Keepers
  // read the shot imperfectly (more so on lower difficulties), and a rocket
  // from point-blank range is simply too fast to react to.
  const towardGoal = gk.team === 'A' ? b.vx < -160 : b.vx > 160;
  const distToGoal = Math.abs(b.x - ownGoalX);
  const ballSpeed = Math.hypot(b.vx, b.vy);
  const react = gk.team === 'B' ? state.diff.react : 0.8;
  const tooFast = ballSpeed > 820 && distToGoal < 110;
  if (!b.owner && towardGoal && distToGoal < 205 && gk.dive <= 0 && !tooFast) {
    const tHit = distToGoal / Math.max(Math.abs(b.vx), 1);
    const readError = (state.rng() - 0.5) * 2 * (1 - react) * 52;
    const predY = b.y + b.vy * tHit + readError;
    if (Math.abs(predY - FIELD.centerY) < FIELD.goalHalf + 30) {
      gk.dive = 0.42;
      gk.diveX = ownGoalX + (gk.team === 'A' ? 22 : -22);
      gk.diveY = clamp(predY, FIELD.centerY - FIELD.goalHalf - 8, FIELD.centerY + FIELD.goalHalf + 8);
      events.push({ type: 'dive', team: gk.team, x: gk.x, y: gk.y });
    }
  }

  if (gk.dive > 0) {
    moveToward(gk, gk.diveX, gk.diveY, speed * 1.7, dt);
  } else {
    moveToward(gk, homeX, trackY, speed * (threat ? 1 : 0.7), dt);
  }
}

function outfieldAI(state, p, dt, events) {
  const b = state.ball;
  const owner = playerById(state, b.owner);
  const attackGoalX = p.team === 'A' ? FIELD.right : FIELD.left;
  const ownGoalX = p.team === 'A' ? FIELD.left : FIELD.right;
  const isAI = p.team === 'B';
  const baseSpeed = p.speed * (isAI ? state.diff.aiSpeed * state.aiRamp : 0.94);

  if (owner && owner.id === p.id) {
    // Carrier: drive at goal, shoot in range, pass when pressed.
    const dGoal = dist(p.x, p.y, attackGoalX, FIELD.centerY);
    const pressed = nearestOpponentDist(state, p) < 46;
    if (dGoal < 250 && p.kickCool <= 0) {
      shoot(state, p, 0, 0, 0.55 + state.rng() * 0.3, events);
      return;
    }
    if (pressed && p.kickCool <= 0 && state.rng() < 0.02) {
      passBall(state, p, events);
      return;
    }
    const weave = Math.sin(state.time * 2.2 + p.homeY) * 26;
    moveToward(p, attackGoalX, FIELD.centerY + weave, baseSpeed * 0.92, dt);
    return;
  }

  const myTeamHasBall = owner && owner.team === p.team;
  const loose = !owner;
  const chaser = nearestOutfield(state, p.team, b.x, b.y);
  const second = secondNearestOutfield(state, p.team, b.x, b.y);

  if (loose && chaser && chaser.id === p.id) {
    moveToward(p, b.x + b.vx * 0.12, b.y + b.vy * 0.12, baseSpeed, dt);
    return;
  }
  if (!myTeamHasBall && owner && owner.team !== p.team) {
    const pressCount = isAI ? state.diff.press : 1;
    if (chaser && chaser.id === p.id) {
      moveToward(p, owner.x, owner.y, baseSpeed, dt);
      if (isAI) tryTackle(state, p, events, state.diff.tackle * state.aiRamp);
      return;
    }
    if (pressCount > 1 && second && second.id === p.id) {
      // Contain: goal-side of the carrier, cut the shot lane.
      moveToward(p, (owner.x + ownGoalX) / 2, owner.y * 0.7 + FIELD.centerY * 0.3, baseSpeed * 0.9, dt);
      return;
    }
  }
  if (myTeamHasBall) {
    // Support run: push up into a lane ahead of the ball.
    const laneY = clamp(p.homeY + (b.y - FIELD.centerY) * 0.25, FIELD.top + 30, FIELD.bottom - 30);
    const pushX = clamp(p.homeX + (p.team === 'A' ? 90 : -90), FIELD.left + 40, FIELD.right - 40);
    moveToward(p, pushX, laneY, baseSpeed * 0.85, dt);
    return;
  }
  // Default: home position shifted toward the ball (team shape breathes).
  const shiftX = (b.x - FIELD.centerX) * 0.22;
  const shiftY = (b.y - FIELD.centerY) * 0.18;
  moveToward(p, p.homeX + shiftX, p.homeY + shiftY, baseSpeed * 0.8, dt);
}

function secondNearestOutfield(state, team, x, y) {
  let first = null; let second = null; let d1 = Infinity; let d2 = Infinity;
  for (const p of state.players) {
    if (p.team !== team || p.role === 'GK') continue;
    const d = dist(p.x, p.y, x, y);
    if (d < d1) { second = first; d2 = d1; first = p; d1 = d; }
    else if (d < d2) { second = p; d2 = d; }
  }
  return second;
}

// ---- Step -------------------------------------------------------------------

const EMPTY_INPUT = { mx: 0, my: 0, sprint: false, shootHeld: false, shootReleased: false, pass: false, switchPlayer: false };

export function step(state, input = EMPTY_INPUT, dt = 1 / 60) {
  const events = [];
  if (state.phase === 'fulltime') return events;
  state.time += dt;

  if (state.phase === 'kickoff') {
    state.phaseT -= dt;
    if (state.phaseT <= 0) {
      state.phase = 'play';
      events.push({ type: 'whistle', x: FIELD.centerX, y: FIELD.centerY });
    }
    return events;
  }
  if (state.phase === 'goal') {
    state.phaseT -= dt;
    driftCelebration(state, dt);
    if (state.phaseT <= 0) {
      if (state.golden) { endMatch(state, state.lastGoalTeam, events); return events; }
      resetKickoff(state, state.lastGoalTeam === 'A' ? 'B' : 'A');
      state.phase = 'kickoff';
      state.phaseT = 0.9;
    }
    return events;
  }

  // Clock + golden goal.
  if (!state.golden) {
    state.clock -= dt;
    if (state.clock <= 0) {
      state.clock = 0;
      if (state.scoreA === state.scoreB) {
        state.golden = true;
        state.goldenT = GOLDEN_CAP;
        events.push({ type: 'golden', x: FIELD.centerX, y: FIELD.centerY });
      } else {
        endMatch(state, state.scoreA > state.scoreB ? 'A' : 'B', events);
        return events;
      }
    }
  } else {
    state.goldenT -= dt;
    if (state.goldenT <= 0) { endMatch(state, null, events); return events; }
  }

  // Difficulty ramp: the AI sharpens as you score and late in the match.
  state.aiRamp = 1 + state.scoreA * 0.04 + (state.clock < 30 && state.scoreB <= state.scoreA ? 0.06 : 0);
  state.ball.grace = Math.max(0, state.ball.grace - dt);

  handlePlayerInput(state, input, dt, events);

  for (const p of state.players) {
    p.stun = Math.max(0, p.stun - dt);
    p.tackleCool = Math.max(0, p.tackleCool - dt);
    p.kickCool = Math.max(0, p.kickCool - dt);
    p.dive = Math.max(0, p.dive - dt);
    if (p.stun > 0) { p.vx *= 0.8; p.vy *= 0.8; continue; }
    if (p.id === state.controlled && p.team === 'A') continue; // input-driven
    if (p.role === 'GK') keeperAI(state, p, dt, events);
    else outfieldAI(state, p, dt, events);
  }

  integratePlayers(state, dt);
  integrateBall(state, dt, events);
  resolvePossession(state, dt, events);
  return events;
}

function driftCelebration(state, dt) {
  // Players mill toward the scorer's half during the goal banner.
  for (const p of state.players) {
    const celebrate = p.team === state.lastGoalTeam;
    const tx = celebrate ? state.ball.x + (p.homeY - FIELD.centerY) * 0.4 : p.homeX;
    const ty = celebrate ? state.ball.y + Math.sin(state.time * 6 + p.homeX) * 22 : p.homeY;
    moveToward(p, tx, ty, 120, dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
}

function endMatch(state, winner, events) {
  state.phase = 'fulltime';
  state.winner = winner;
  events.push({ type: 'fulltime', team: winner, x: FIELD.centerX, y: FIELD.centerY });
}

function handlePlayerInput(state, input, dt, events) {
  const me = playerById(state, state.controlled);
  if (!me) return;
  const b = state.ball;
  const owner = playerById(state, b.owner);

  if (input.switchPlayer && !(owner && owner.team === 'A')) {
    const next = nearestOutfield(state, 'A', b.x, b.y);
    if (next) state.controlled = next.id;
  }

  const speed = me.speed * (input.sprint ? 1.28 : 1) * (owner && owner.id === me.id ? 0.94 : 1);
  const mag = Math.hypot(input.mx, input.my);
  if (mag > 0.12) {
    me.vx = (input.mx / Math.max(mag, 1)) * speed * Math.min(mag, 1);
    me.vy = (input.my / Math.max(mag, 1)) * speed * Math.min(mag, 1);
    me.faceX = input.mx / Math.max(mag, 1);
    me.faceY = input.my / Math.max(mag, 1);
  } else {
    me.vx *= 0.7;
    me.vy *= 0.7;
  }

  const iOwn = owner && owner.id === me.id;
  if (iOwn && me.kickCool <= 0) {
    if (input.pass) {
      passBall(state, me, events);
      state.charge = 0;
      state.charging = false;
      return;
    }
    if (input.shootHeld) {
      state.charging = true;
      state.charge = clamp(state.charge + dt * 1.5, 0.15, 1);
    }
    if (input.shootReleased && state.charging) {
      const aimY = mag > 0.12 ? input.my * 70 : 0;
      shoot(state, me, 0, aimY, state.charge, events);
      state.charge = 0;
      state.charging = false;
      return;
    }
  } else {
    state.charging = false;
    state.charge = 0;
    // Defending: the shoot button lunges into a tackle.
    if ((input.shootHeld || input.pass) && owner && owner.team === 'B') {
      tryTackle(state, me, events, 0.62);
    }
  }
}

function integratePlayers(state, dt) {
  for (const p of state.players) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.x = clamp(p.x, FIELD.left + 8, FIELD.right - 8);
    p.y = clamp(p.y, FIELD.top + 8, FIELD.bottom - 8);
  }
  // Soft separation so players do not stack into one blob.
  const ps = state.players;
  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i]; const c = ps[j];
      const dx = c.x - a.x; const dy = c.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = a.radius + c.radius - 2;
      if (d > 0.01 && d < min) {
        const push = ((min - d) / d) * 0.5;
        a.x -= dx * push; a.y -= dy * push;
        c.x += dx * push; c.y += dy * push;
      }
    }
  }
}

function integrateBall(state, dt, events) {
  const b = state.ball;
  const owner = playerById(state, b.owner);
  if (owner) {
    // Dribble: the ball rides just ahead of the owner's feet, nudged by
    // touches as he runs; sprinting pushes it a little further out.
    const speed = Math.hypot(owner.vx, owner.vy);
    const lead = 14 + speed * 0.045;
    const tx = owner.x + owner.faceX * lead;
    const ty = owner.y + owner.faceY * lead;
    b.x += (tx - b.x) * Math.min(1, dt * 18);
    b.y += (ty - b.y) * Math.min(1, dt * 18);
    b.vx = owner.vx;
    b.vy = owner.vy;
    b.spin += speed * dt * 0.04;
    return;
  }

  b.x += b.vx * dt;
  b.y += b.vy * dt;
  const decay = Math.exp(-0.55 * dt);
  b.vx *= decay;
  b.vy *= decay;
  if (Math.hypot(b.vx, b.vy) < 6) { b.vx = 0; b.vy = 0; }
  b.spin += Math.hypot(b.vx, b.vy) * dt * 0.03;

  // Cage walls: top and bottom always bounce.
  if (b.y < FIELD.top + b.radius) { b.y = FIELD.top + b.radius; b.vy = Math.abs(b.vy) * 0.72; events.push({ type: 'wall', x: b.x, y: b.y }); }
  if (b.y > FIELD.bottom - b.radius) { b.y = FIELD.bottom - b.radius; b.vy = -Math.abs(b.vy) * 0.72; events.push({ type: 'wall', x: b.x, y: b.y }); }

  // End walls bounce except through the goal mouth; posts are solid.
  const inMouth = Math.abs(b.y - FIELD.centerY) < FIELD.goalHalf;
  const nearPost = Math.abs(Math.abs(b.y - FIELD.centerY) - FIELD.goalHalf) < b.radius + 3;
  if (b.x < FIELD.left + b.radius) {
    if (inMouth && !nearPost) { scoreGoal(state, 'B', events); return; }
    if (nearPost && Math.abs(b.vx) > 200) { state.stats.posts += 1; events.push({ type: 'post', x: b.x, y: b.y }); }
    b.x = FIELD.left + b.radius;
    b.vx = Math.abs(b.vx) * 0.72;
  }
  if (b.x > FIELD.right - b.radius) {
    if (inMouth && !nearPost) { scoreGoal(state, 'A', events); return; }
    if (nearPost && Math.abs(b.vx) > 200) { state.stats.posts += 1; events.push({ type: 'post', x: b.x, y: b.y }); }
    b.x = FIELD.right - b.radius;
    b.vx = -Math.abs(b.vx) * 0.72;
  }
}

function scoreGoal(state, team, events) {
  if (team === 'A') state.scoreA += 1; else state.scoreB += 1;
  state.lastGoalTeam = team;
  state.phase = 'goal';
  state.phaseT = 1.9;
  state.ball.owner = null;
  state.ball.vx *= 0.2;
  state.ball.vy *= 0.2;
  events.push({ type: 'goal', team, x: state.ball.x, y: state.ball.y });
}

function resolvePossession(state, dt, events) {
  const b = state.ball;
  if (b.owner) return;
  const speed = Math.hypot(b.vx, b.vy);
  for (const p of state.players) {
    if (p.stun > 0) continue;
    const reach = p.radius + b.radius + (p.dive > 0 ? 6 : 0);
    const d = dist(p.x, p.y, b.x, b.y);
    if (d > reach) continue;

    if (p.role === 'GK') {
      const isShot = b.shotBy && b.shotBy !== p.team;
      if (speed > 260) {
        // Parry: punch it away from goal, wide where possible — but a third
        // of parries spill back into the danger zone for a rebound chance.
        const awayX = p.team === 'A' ? 1 : -1;
        if (state.rng() < 0.32) {
          b.vx = awayX * 190;
          b.vy = (state.rng() - 0.5) * 160;
        } else {
          const wideY = b.y < FIELD.centerY ? -0.7 : 0.7;
          b.vx = awayX * 320;
          b.vy = wideY * 260 + (state.rng() - 0.5) * 120;
        }
        b.shotBy = null;
        if (isShot) {
          if (p.team === 'A') state.stats.savesA += 1; else state.stats.savesB += 1;
          events.push({ type: 'save', team: p.team, x: b.x, y: b.y });
        } else {
          events.push({ type: 'clear', team: p.team, x: b.x, y: b.y });
        }
      } else {
        b.owner = p.id;
        b.shotBy = null;
        p.hold = 0.85;
        if (isShot) {
          if (p.team === 'A') state.stats.savesA += 1; else state.stats.savesB += 1;
          events.push({ type: 'save', team: p.team, x: b.x, y: b.y });
        }
      }
      return;
    }

    if (p.kickCool > 0 && b.lastTouch === p.team) continue; // just kicked it
    if (speed > 430) {
      // Too hot to control: deflects off the body.
      const ang = Math.atan2(b.y - p.y, b.x - p.x);
      b.vx = Math.cos(ang) * speed * 0.45;
      b.vy = Math.sin(ang) * speed * 0.45;
      b.lastTouch = p.team;
      events.push({ type: 'deflect', team: p.team, x: b.x, y: b.y });
      return;
    }
    b.owner = p.id;
    b.grace = 0.45;
    b.lastTouch = p.team;
    const wasShot = b.shotBy && b.shotBy !== p.team;
    b.shotBy = null;
    if (p.team === 'A') state.controlled = p.id;
    events.push({ type: wasShot ? 'block' : 'touch', team: p.team, x: b.x, y: b.y });
    return;
  }
}

// A simple bot that plays team A like a decent human: chase, dribble at
// goal, pass when pressed, shoot in range. Used by tests.mjs to prove the
// match loop closes, and handy as a demo autopilot.
export function botInput(state) {
  const me = playerById(state, state.controlled);
  const b = state.ball;
  if (!me) return { ...EMPTY_INPUT };
  const owner = playerById(state, b.owner);
  const input = { ...EMPTY_INPUT };
  const aim = (tx, ty) => {
    const dx = tx - me.x; const dy = ty - me.y;
    const d = Math.hypot(dx, dy) || 1;
    input.mx = dx / d; input.my = dy / d;
  };
  if (owner && owner.id === me.id) {
    const dGoal = dist(me.x, me.y, FIELD.right, FIELD.centerY);
    if (dGoal < 205) {
      input.shootHeld = state.charge < 0.62;
      input.shootReleased = state.charge >= 0.62;
      // Steer into the far corner from the keeper, like a human would.
      const gk = playerById(state, 'B0');
      input.my = gk.y < FIELD.centerY ? 0.9 : -0.9;
      input.mx = 0.3;
      return input;
    }
    if (nearestOpponentDist(state, me) < 40 && state.rng() < 0.05) { input.pass = true; return input; }
    aim(FIELD.right, FIELD.centerY + Math.sin(state.time * 1.7) * 40);
    input.sprint = nearestOpponentDist(state, me) > 70;
    return input;
  }
  if (!owner) { aim(b.x + b.vx * 0.15, b.y + b.vy * 0.15); input.sprint = true; return input; }
  if (owner.team === 'B') {
    aim(owner.x, owner.y);
    input.sprint = true;
    if (dist(me.x, me.y, owner.x, owner.y) < 30) input.shootHeld = true;
    return input;
  }
  aim(me.homeX + 80, me.homeY);
  return input;
}

export function matchMinute(state) {
  const played = MATCH_SECONDS - state.clock;
  return clamp(Math.floor((played / MATCH_SECONDS) * 90) + 1, 1, 90);
}
