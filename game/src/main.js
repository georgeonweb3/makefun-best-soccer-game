// Lagos Cage Kings — presentation layer. Draws the pure simulation from
// game.js on a canvas, reads keyboard + touch input, plays synthesised
// WebAudio, and stages deterministic scenes for the judge screenshots
// (?shot=cover|attack|goal|fulltime&seed=7).

import { newMatch, step, botInput, playerById, FIELD, matchMinute, DIFFICULTIES } from './game.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = FIELD.width;
const H = FIELD.height;

const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
const seed = Number(params.get('seed') || 7);
let difficulty = params.get('diff') || 'pro';
if (!DIFFICULTIES[difficulty]) difficulty = 'pro';

let state = newMatch(seed, difficulty);
let running = false;
let paused = false;
let shake = 0;
let banner = null; // { text, sub, t, color }
let particles = [];
let trail = [];
let crowdBounce = 0;
let lastEvents = [];
window.__gameState = () => state;

// Crowd: fixed dots in the top stand, seeded so screenshots are stable.
const crowd = [];
{
  let s = seed * 7919 + 13;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const skins = ['#8d5524', '#a9713f', '#c68642', '#e0ac69', '#f1c27d', '#ffdbac'];
  const kits = ['#1db954', '#ffffff', '#ffd23f', '#2f9e44', '#e03131', '#4dabf7'];
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 92; i++) {
      crowd.push({
        x: 30 + i * 9.8 + rnd() * 4,
        y: 14 + row * 13 + rnd() * 3,
        skin: skins[Math.floor(rnd() * skins.length)],
        kit: kits[Math.floor(rnd() * kits.length)],
        phase: rnd() * Math.PI * 2,
      });
    }
  }
}

// ---- Audio (all synthesised, no assets) -------------------------------------

let audioCtx = null;
let muted = false;
function ensureAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { audioCtx = null; }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}
function tone(freq, dur, type = 'sine', gain = 0.12, slideTo = null) {
  if (!audioCtx || muted) return;
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(g).connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + dur);
}
function noiseBurst(dur, gain = 0.2, freq = 900) {
  if (!audioCtx || muted) return;
  const t = audioCtx.currentTime;
  const len = Math.floor(audioCtx.sampleRate * dur);
  const buffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = audioCtx.createBufferSource();
  src.buffer = buffer;
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(filter).connect(g).connect(audioCtx.destination);
  src.start(t);
}
const sfx = {
  kick(power) { tone(120, 0.09, 'sine', 0.16, 55); if (power > 700) noiseBurst(0.06, 0.08, 1400); },
  whistle(n = 1) { for (let i = 0; i < n; i++) setTimeout(() => tone(2350, 0.14, 'square', 0.05), i * 170); },
  goal() { noiseBurst(1.4, 0.3, 800); tone(523, 0.16, 'triangle', 0.12); setTimeout(() => tone(659, 0.16, 'triangle', 0.12), 110); setTimeout(() => tone(784, 0.3, 'triangle', 0.14), 220); },
  post() { tone(1180, 0.22, 'triangle', 0.14, 900); },
  save() { tone(180, 0.1, 'sine', 0.15, 90); noiseBurst(0.08, 0.1, 600); },
  tackle() { noiseBurst(0.07, 0.12, 500); },
  wall() { tone(200, 0.05, 'sine', 0.05, 140); },
};

// ---- Input -------------------------------------------------------------------

const keys = new Set();
const touch = { mx: 0, my: 0, shoot: false, pass: false, sprint: false };
let shootWasHeld = false;
let passQueued = false;
let switchQueued = false;

function readInput() {
  let mx = touch.mx;
  let my = touch.my;
  if (keys.has('arrowleft') || keys.has('a')) mx -= 1;
  if (keys.has('arrowright') || keys.has('d')) mx += 1;
  if (keys.has('arrowup') || keys.has('w')) my -= 1;
  if (keys.has('arrowdown') || keys.has('s')) my += 1;
  const mag = Math.hypot(mx, my);
  if (mag > 1) { mx /= mag; my /= mag; }
  const shootHeld = keys.has(' ') || touch.shoot;
  const input = {
    mx,
    my,
    sprint: keys.has('shift') || touch.sprint,
    shootHeld,
    shootReleased: shootWasHeld && !shootHeld,
    pass: passQueued || touch.pass,
    switchPlayer: switchQueued,
  };
  shootWasHeld = shootHeld;
  passQueued = false;
  switchQueued = false;
  return input;
}

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(k)) e.preventDefault();
  ensureAudio();
  if (k === 'x' || k === 'j') passQueued = true;
  if (k === 'c' || k === 'k') switchQueued = true;
  if (k === 'p') paused = !paused;
  if (k === 'm') toggleMute();
  if (k === 'enter') primaryAction();
  keys.add(k);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

function bindHold(id, on, off) {
  const el = document.getElementById(id);
  if (!el) return;
  const start = (e) => { e.preventDefault(); ensureAudio(); el.classList.add('active'); on(); };
  const end = (e) => { e.preventDefault(); el.classList.remove('active'); off(); };
  el.addEventListener('pointerdown', start);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointerleave', end);
  el.addEventListener('pointercancel', end);
}
bindHold('t-left', () => { touch.mx = -1; }, () => { if (touch.mx < 0) touch.mx = 0; });
bindHold('t-right', () => { touch.mx = 1; }, () => { if (touch.mx > 0) touch.mx = 0; });
bindHold('t-up', () => { touch.my = -1; }, () => { if (touch.my < 0) touch.my = 0; });
bindHold('t-down', () => { touch.my = 1; }, () => { if (touch.my > 0) touch.my = 0; });
bindHold('t-shoot', () => { touch.shoot = true; }, () => { touch.shoot = false; });
bindHold('t-pass', () => { touch.pass = true; }, () => { touch.pass = false; });
bindHold('t-sprint', () => { touch.sprint = true; }, () => { touch.sprint = false; });

// ---- Particles, banners, event juice ----------------------------------------

function spawnParticles(x, y, count, colors, speed = 160, life = 0.6, gravity = 300) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.3 + Math.random() * 0.9);
    particles.push({
      x, y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - 40,
      life: life * (0.5 + Math.random()),
      maxLife: life,
      color: colors[Math.floor(Math.random() * colors.length)],
      size: 2 + Math.random() * 3,
      gravity,
    });
  }
}
function confetti(x, y) {
  spawnParticles(x, y, 90, ['#1db954', '#ffd23f', '#ffffff', '#4dabf7', '#ff8787'], 320, 1.5, 240);
}
function showBanner(text, sub, color = '#ffd23f', seconds = 1.9) {
  banner = { text, sub, color, t: seconds, max: seconds };
}

function handleEvents(events) {
  lastEvents = events;
  for (const e of events) {
    if (e.type === 'goal') {
      shake = 14;
      crowdBounce = 1;
      confetti(e.x, e.y);
      confetti(FIELD.centerX, FIELD.centerY - 60);
      sfx.goal();
      sfx.whistle(1);
      if (e.team === 'A') showBanner('GOAL!', `Cage Kings ${state.scoreA} — ${state.scoreB} Red Lions`, '#2f9e44');
      else showBanner('CONCEDED', `Cage Kings ${state.scoreA} — ${state.scoreB} Red Lions`, '#e03131');
    } else if (e.type === 'shot') {
      sfx.kick(e.power);
      spawnParticles(e.x, e.y, 8, ['#ffffff', '#d3f9d8'], 120, 0.3, 120);
    } else if (e.type === 'pass') {
      sfx.kick(e.power * 0.7);
    } else if (e.type === 'save') {
      sfx.save();
      shake = Math.max(shake, 5);
      spawnParticles(e.x, e.y, 12, ['#ffe066', '#ffffff'], 180, 0.4, 200);
      showBanner('SAVED!', e.team === 'A' ? 'Your keeper keeps it out' : 'The Lions keeper denies you', '#fab005', 1.1);
    } else if (e.type === 'post') {
      sfx.post();
      shake = Math.max(shake, 7);
      showBanner('OFF THE POST!', 'So close', '#e7f5ff', 1.1);
    } else if (e.type === 'tackle') {
      sfx.tackle();
      spawnParticles(e.x, e.y, 7, ['#ced4da', '#ffffff'], 110, 0.35, 260);
    } else if (e.type === 'wall') {
      sfx.wall();
    } else if (e.type === 'whistle') {
      sfx.whistle(1);
    } else if (e.type === 'golden') {
      sfx.whistle(2);
      showBanner('GOLDEN GOAL', 'Next goal wins the match', '#ffd23f', 2.2);
    } else if (e.type === 'fulltime') {
      sfx.whistle(3);
      showFulltime();
    }
  }
}

// ---- Drawing -----------------------------------------------------------------

function drawPitch() {
  // Night surround + stands.
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0b1026');
  sky.addColorStop(0.16, '#14213d');
  sky.addColorStop(1, '#0a1f14');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Crowd stand.
  ctx.fillStyle = '#1b2a4a';
  ctx.fillRect(0, 4, W, 52);
  for (const c of crowd) {
    const bounce = crowdBounce * Math.abs(Math.sin(state.time * 7 + c.phase)) * 3;
    ctx.fillStyle = c.kit;
    ctx.fillRect(c.x - 3, c.y + 4 - bounce, 6, 5);
    ctx.fillStyle = c.skin;
    ctx.beginPath();
    ctx.arc(c.x, c.y - bounce, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,210,63,0.92)';
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('★ LAGOS CAGE KINGS ★ STREET CUP FINAL ★', W / 2, 66);

  // Floodlight glows.
  for (const [gx, gy] of [[70, 60], [W - 70, 60], [70, H - 26], [W - 70, H - 26]]) {
    const glow = ctx.createRadialGradient(gx, gy, 4, gx, gy, 150);
    glow.addColorStop(0, 'rgba(255,246,200,0.20)');
    glow.addColorStop(1, 'rgba(255,246,200,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(gx - 150, gy - 150, 300, 300);
  }

  // Pitch stripes.
  const pw = FIELD.right - FIELD.left;
  const ph = FIELD.bottom - FIELD.top;
  const stripes = 12;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#2b8a3e' : '#257a35';
    ctx.fillRect(FIELD.left + (pw / stripes) * i, FIELD.top, pw / stripes + 1, ph);
  }
  // Worn center patch (street pitch character).
  const worn = ctx.createRadialGradient(FIELD.centerX, FIELD.centerY, 10, FIELD.centerX, FIELD.centerY, 130);
  worn.addColorStop(0, 'rgba(210,180,120,0.16)');
  worn.addColorStop(1, 'rgba(210,180,120,0)');
  ctx.fillStyle = worn;
  ctx.fillRect(FIELD.centerX - 130, FIELD.centerY - 130, 260, 260);

  // Lines.
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(FIELD.left, FIELD.top, pw, ph);
  ctx.beginPath();
  ctx.moveTo(FIELD.centerX, FIELD.top);
  ctx.lineTo(FIELD.centerX, FIELD.bottom);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(FIELD.centerX, FIELD.centerY, 58, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.arc(FIELD.centerX, FIELD.centerY, 3.5, 0, Math.PI * 2);
  ctx.fill();
  // Boxes.
  ctx.strokeRect(FIELD.left, FIELD.centerY - 104, 104, 208);
  ctx.strokeRect(FIELD.right - 104, FIELD.centerY - 104, 104, 208);
  ctx.strokeRect(FIELD.left, FIELD.centerY - 56, 44, 112);
  ctx.strokeRect(FIELD.right - 44, FIELD.centerY - 56, 44, 112);

  drawGoal(FIELD.left, -1);
  drawGoal(FIELD.right, 1);

  // Cage fence: dashed perimeter + posts, the street-cage signature.
  ctx.strokeStyle = 'rgba(190,210,230,0.5)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([7, 6]);
  ctx.strokeRect(FIELD.left - 7, FIELD.top - 7, pw + 14, ph + 14);
  ctx.setLineDash([]);
  ctx.fillStyle = '#9db8d2';
  for (let x = FIELD.left - 7; x <= FIELD.right + 7; x += 106) {
    ctx.fillRect(x - 1.5, FIELD.top - 11, 3, 8);
    ctx.fillRect(x - 1.5, FIELD.bottom + 3, 3, 8);
  }
}

function drawGoal(lineX, dir) {
  const top = FIELD.centerY - FIELD.goalHalf;
  const depth = FIELD.goalDepth;
  const x0 = dir < 0 ? lineX - depth : lineX;
  // Net.
  ctx.fillStyle = 'rgba(240,248,255,0.16)';
  ctx.fillRect(x0, top, depth, FIELD.goalHalf * 2);
  ctx.strokeStyle = 'rgba(240,248,255,0.35)';
  ctx.lineWidth = 0.8;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(x0 + (depth / 4) * i, top);
    ctx.lineTo(x0 + (depth / 4) * i, top + FIELD.goalHalf * 2);
    ctx.stroke();
  }
  for (let i = 1; i < 8; i++) {
    ctx.beginPath();
    ctx.moveTo(x0, top + (FIELD.goalHalf * 2 / 8) * i);
    ctx.lineTo(x0 + depth, top + (FIELD.goalHalf * 2 / 8) * i);
    ctx.stroke();
  }
  // Frame + posts.
  ctx.strokeStyle = '#f8f9fa';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(lineX, top);
  ctx.lineTo(lineX + dir * depth, top);
  ctx.lineTo(lineX + dir * depth, top + FIELD.goalHalf * 2);
  ctx.lineTo(lineX, top + FIELD.goalHalf * 2);
  ctx.stroke();
  ctx.fillStyle = '#ffd23f';
  ctx.beginPath();
  ctx.arc(lineX, top, 4, 0, Math.PI * 2);
  ctx.arc(lineX, top + FIELD.goalHalf * 2, 4, 0, Math.PI * 2);
  ctx.fill();
}

const SKIN = { A0: '#8d5524', A1: '#a9713f', A2: '#6b4226', A3: '#c68642', A4: '#7a4a21', B0: '#e0ac69', B1: '#8d5524', B2: '#f1c27d', B3: '#a9713f', B4: '#c68642' };
const NUMBERS = { GK: '1', DF: '4', MF: '8', FW: '9' };

function drawPlayer(p) {
  const controlled = p.id === state.controlled && state.phase === 'play';
  const bob = Math.hypot(p.vx, p.vy) > 20 ? Math.sin(state.time * 14 + p.homeX) * 1.4 : 0;
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y + p.radius - 1, p.radius * 0.95, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  // Controlled ring + direction arrow.
  if (controlled) {
    const pulse = 3 + Math.sin(state.time * 6) * 1.6;
    ctx.strokeStyle = '#ffd23f';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius + pulse, 0, Math.PI * 2);
    ctx.stroke();
    const ax = p.x + p.faceX * (p.radius + 12);
    const ay = p.y + p.faceY * (p.radius + 12);
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.moveTo(ax + p.faceX * 6, ay + p.faceY * 6);
    ctx.lineTo(ax - p.faceY * 4.5, ay + p.faceX * 4.5);
    ctx.lineTo(ax + p.faceY * 4.5, ay - p.faceX * 4.5);
    ctx.closePath();
    ctx.fill();
  }
  // Body: kit disc, diving keepers stretch toward the dive.
  const diving = p.dive > 0;
  const stretch = diving ? 1.55 : 1;
  const ang = diving ? Math.atan2(p.diveY - p.y, p.diveX - p.x) : Math.atan2(p.faceY, p.faceX);
  ctx.save();
  ctx.translate(p.x, p.y + bob * 0.3);
  ctx.rotate(ang);
  ctx.scale(stretch, 1);
  const kit = p.role === 'GK' ? (p.team === 'A' ? '#fab005' : '#845ef7') : (p.team === 'A' ? '#1db954' : '#e03131');
  ctx.fillStyle = kit;
  ctx.beginPath();
  ctx.arc(0, 0, p.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // Kit stripe.
  ctx.fillStyle = p.team === 'A' ? '#e6fcf5' : '#212529';
  ctx.fillRect(-p.radius * 0.75, -2.4, p.radius * 1.5, 4.8);
  ctx.restore();
  // Head + number.
  ctx.fillStyle = SKIN[p.id] || '#c68642';
  ctx.beginPath();
  ctx.arc(p.x, p.y - 1 + bob * 0.3, 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = '700 9px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(p.role === 'DF' && p.id.endsWith('2') ? '5' : NUMBERS[p.role], p.x, p.y + p.radius + 9);
  if (p.stun > 0) {
    ctx.fillStyle = '#ffe066';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('✦ ✦', p.x, p.y - p.radius - 5);
  }
  if (state.ball.owner === p.id && p.team === 'A') {
    ctx.fillStyle = 'rgba(255,210,63,0.9)';
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.fillText('▼', p.x, p.y - p.radius - 12);
  }
}

function drawBall() {
  const b = state.ball;
  // Trail.
  for (let i = 0; i < trail.length; i++) {
    const t = trail[i];
    ctx.fillStyle = `rgba(255,255,255,${0.05 + (i / trail.length) * 0.13})`;
    ctx.beginPath();
    ctx.arc(t.x, t.y, b.radius * (0.5 + (i / trail.length) * 0.5), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(b.x, b.y + b.radius - 1, b.radius, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8f9fa';
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#212529';
  for (let i = 0; i < 5; i++) {
    const a = b.spin + (i / 5) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(b.x + Math.cos(a) * 3.6, b.y + Math.sin(a) * 3.6, 1.7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawHUD() {
  // Score bar.
  ctx.fillStyle = 'rgba(5,10,24,0.82)';
  const bw = 430;
  ctx.beginPath();
  ctx.roundRect(W / 2 - bw / 2, 8, bw, 34, 9);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,210,63,0.5)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.fillStyle = '#69db7c';
  ctx.fillText(`CAGE KINGS ${state.scoreA}`, W / 2 - 118, 31);
  ctx.fillStyle = '#ffd23f';
  ctx.font = '800 15px system-ui, sans-serif';
  const clockText = state.golden ? 'GOLDEN GOAL' : `${matchMinute(state)}'`;
  ctx.fillText(clockText, W / 2, 31);
  ctx.fillStyle = '#ff8787';
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.fillText(`${state.scoreB} RED LIONS`, W / 2 + 118, 31);
  // Match clock + difficulty under the bar.
  const mm = Math.floor(state.clock / 60);
  const ss = String(Math.floor(state.clock % 60)).padStart(2, '0');
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(231,245,255,0.85)';
  ctx.fillText(state.golden ? `next goal wins · ${Math.ceil(state.goldenT)}s` : `${mm}:${ss} · ${DIFFICULTIES[state.difficulty].label}`, W / 2, 54);

  // Shot power bar.
  if (state.charging) {
    const me = playerById(state, state.controlled);
    if (me) {
      const wbar = 64;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(me.x - wbar / 2, me.y - 34, wbar, 8);
      const grad = ctx.createLinearGradient(me.x - wbar / 2, 0, me.x + wbar / 2, 0);
      grad.addColorStop(0, '#2f9e44');
      grad.addColorStop(0.7, '#ffd23f');
      grad.addColorStop(1, '#e03131');
      ctx.fillStyle = grad;
      ctx.fillRect(me.x - wbar / 2 + 1, me.y - 33, (wbar - 2) * state.charge, 6);
      ctx.fillStyle = '#fff';
      ctx.font = '700 9px system-ui, sans-serif';
      ctx.fillText(state.charge > 0.9 ? 'TOO MUCH!' : 'POWER', me.x, me.y - 38);
    }
  }

  // Kickoff countdown (only while a match is actually running, so the
  // title screen stays clean).
  if (state.phase === 'kickoff' && running) {
    ctx.font = '900 44px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,210,63,0.95)';
    ctx.fillText('KICKOFF', W / 2, FIELD.centerY - 70);
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillText(state.kickoffTeam === 'A' ? 'Your ball — attack right →' : 'Lions ball — win it back', W / 2, FIELD.centerY - 48);
  }

  // Banner.
  if (banner) {
    const fade = Math.min(1, banner.t / 0.35, (banner.max - banner.t) / 0.15 + 0.2);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, fade));
    ctx.fillStyle = 'rgba(5,10,24,0.72)';
    ctx.beginPath();
    ctx.roundRect(W / 2 - 210, FIELD.centerY - 78, 420, 96, 14);
    ctx.fill();
    ctx.strokeStyle = banner.color;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.font = '900 46px system-ui, sans-serif';
    ctx.fillStyle = banner.color;
    ctx.fillText(banner.text, W / 2, FIELD.centerY - 28);
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillStyle = '#e7f5ff';
    ctx.fillText(banner.sub, W / 2, FIELD.centerY + 2);
    ctx.restore();
  }

  if (paused && running) {
    ctx.fillStyle = 'rgba(5,10,24,0.55)';
    ctx.fillRect(0, 0, W, H);
    ctx.font = '900 40px system-ui, sans-serif';
    ctx.fillStyle = '#ffd23f';
    ctx.fillText('PAUSED', W / 2, H / 2);
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText('Press P to resume', W / 2, H / 2 + 28);
  }
}

function render() {
  ctx.save();
  if (shake > 0.2) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  }
  drawPitch();
  const sorted = [...state.players].sort((a, b) => a.y - b.y);
  for (const p of sorted) drawPlayer(p);
  drawBall();
  for (const pt of particles) {
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  drawHUD();
}

// ---- Screens, loop, shot staging --------------------------------------------

const titleEl = document.getElementById('title-screen');
const fulltimeEl = document.getElementById('fulltime-screen');
const resultTitle = document.getElementById('result-title');
const resultStats = document.getElementById('result-stats');
const muteBtn = document.getElementById('mute');

function toggleMute() {
  muted = !muted;
  muteBtn.textContent = muted ? 'Sound: off' : 'Sound: on';
}
muteBtn.addEventListener('click', () => { ensureAudio(); toggleMute(); });

function startMatch() {
  ensureAudio();
  state = newMatch(seed + Math.floor(Math.random() * 100000), difficulty);
  particles = [];
  trail = [];
  banner = null;
  running = true;
  paused = false;
  titleEl.hidden = true;
  fulltimeEl.hidden = true;
  sfx.whistle(1);
}
function primaryAction() {
  if (!running || state.phase === 'fulltime') startMatch();
}
document.getElementById('start').addEventListener('click', startMatch);
document.getElementById('again').addEventListener('click', startMatch);
for (const btn of document.querySelectorAll('[data-diff]')) {
  btn.addEventListener('click', () => {
    difficulty = btn.dataset.diff;
    for (const b of document.querySelectorAll('[data-diff]')) b.classList.toggle('active', b === btn);
    state = newMatch(seed, difficulty);
  });
}

function showFulltime() {
  running = false;
  const won = state.winner === 'A';
  const drew = state.winner === null;
  resultTitle.textContent = won ? '🏆 CAGE KINGS WIN!' : drew ? '🤝 HONOURS EVEN' : '🦁 RED LIONS WIN';
  resultTitle.className = won ? 'win' : drew ? 'draw' : 'lose';
  const st = state.stats;
  resultStats.innerHTML =
    `<span>Final score</span><b>${state.scoreA} — ${state.scoreB}</b>` +
    `<span>Shots</span><b>${st.shotsA} · ${st.shotsB}</b>` +
    `<span>Saves</span><b>${st.savesA} · ${st.savesB}</b>` +
    `<span>Tackles won</span><b>${st.tackles}</b>` +
    `<span>Passes</span><b>${st.passes}</b>` +
    `<span>Off the post</span><b>${st.posts}</b>`;
  fulltimeEl.hidden = false;
}

let accumulator = 0;
let lastTs = 0;
let frameCount = 0;
window.__diag = () => ({ running, paused, phase: state.phase, phaseT: state.phaseT, clock: state.clock, frames: frameCount, visibility: document.visibilityState });
function frame(ts) {
  requestAnimationFrame(frame);
  frameCount += 1;
  const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0.016);
  lastTs = ts;
  if (running && !paused) {
    accumulator += dt;
    while (accumulator >= 1 / 60) {
      accumulator -= 1 / 60;
      const input = shotMode === 'demo' ? botInput(state) : readInput();
      handleEvents(step(state, input, 1 / 60));
    }
  }
  // Juice updates run even on menus so banners/confetti settle.
  shake *= Math.pow(0.001, dt);
  if (shake < 0.2) shake = 0;
  crowdBounce = Math.max(0, crowdBounce - dt * 0.5);
  if (banner) { banner.t -= dt; if (banner.t <= 0) banner = null; }
  particles = particles.filter((pt) => {
    pt.life -= dt;
    pt.vy += pt.gravity * dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    return pt.life > 0;
  });
  trail.push({ x: state.ball.x, y: state.ball.y });
  if (trail.length > 14) trail.shift();
  render();
}

// Deterministic scenes for the judge screenshots.
function stageShot() {
  if (!shotMode) return;
  titleEl.hidden = true;
  if (shotMode === 'cover') {
    titleEl.hidden = false;
    running = false;
  } else if (shotMode === 'attack') {
    state.phase = 'play';
    state.scoreA = 1; state.scoreB = 1; state.clock = 63;
    const fw = playerById(state, 'A4');
    fw.x = 692; fw.y = 252; fw.faceX = 1; fw.faceY = -0.2;
    state.ball.owner = 'A4';
    state.ball.x = fw.x + 15; state.ball.y = fw.y - 3;
    state.controlled = 'A4';
    state.charging = true;
    state.charge = 0.66;
    const mf = playerById(state, 'A3'); mf.x = 596; mf.y = 356;
    const d1 = playerById(state, 'B1'); d1.x = 762; d1.y = 206;
    const d2 = playerById(state, 'B2'); d2.x = 770; d2.y = 338;
    const gk = playerById(state, 'B0'); gk.x = FIELD.right - 20; gk.y = 262;
    for (let i = 0; i < 10; i++) step(state, { mx: 0.9, my: -0.25, shootHeld: true }, 1 / 60);
    // Re-stage the hero moment after the warm-up steps: ball at the
    // striker's feet, shot charging, keeper set, defenders closing.
    fw.x = 706; fw.y = 248; fw.faceX = 1; fw.faceY = -0.18; fw.vx = 120; fw.vy = -22;
    state.ball.owner = 'A4';
    state.ball.x = fw.x + 15; state.ball.y = fw.y - 3;
    state.controlled = 'A4';
    state.charging = true;
    state.charge = 0.66;
    trail = [{ x: fw.x - 26, y: fw.y + 4 }, { x: fw.x - 12, y: fw.y + 1 }, { x: state.ball.x, y: state.ball.y }];
    spawnParticles(fw.x - 8, fw.y + 8, 10, ['#d3f9d8', '#ffffff'], 90, 0.5, 160);
    running = false;
  } else if (shotMode === 'goal') {
    state.phase = 'goal';
    state.phaseT = 1.6;
    state.scoreA = 2; state.scoreB = 1; state.clock = 41;
    state.lastGoalTeam = 'A';
    state.ball.owner = null;
    state.ball.x = FIELD.right - 8; state.ball.y = FIELD.centerY - 18;
    const fw = playerById(state, 'A4'); fw.x = 800; fw.y = 250;
    const mf = playerById(state, 'A3'); mf.x = 748; mf.y = 316;
    const gk = playerById(state, 'B0'); gk.x = FIELD.right - 24; gk.y = 322; gk.dive = 0.3; gk.diveX = gk.x; gk.diveY = 300;
    confetti(state.ball.x - 20, state.ball.y);
    confetti(FIELD.centerX, 180);
    showBanner('GOAL!', 'Cage Kings 2 — 1 Red Lions', '#2f9e44', 1.9);
    crowdBounce = 1;
    running = false;
  } else if (shotMode === 'fulltime') {
    state.phase = 'fulltime';
    state.winner = 'A';
    state.scoreA = 3; state.scoreB = 1; state.clock = 0;
    state.stats = { shotsA: 14, shotsB: 9, savesA: 5, savesB: 7, tackles: 11, passes: 38, posts: 2 };
    confetti(FIELD.centerX, 200);
    showFulltime();
    running = false;
  }
  render();
  requestAnimationFrame(() => requestAnimationFrame(() => { window.__shotReady = true; }));
}

stageShot();
requestAnimationFrame(frame);
