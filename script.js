/* =====================================================================
   TRAFFIC CONTROL  (G0279)
   2D traffic-signal management simulation - HTML5 Canvas + Vanilla JS
   ===================================================================== */
'use strict';

/* ---------------------------------------------------------------------
   1. CONSTANTS, GEOMETRY AND HELPERS
   --------------------------------------------------------------------- */
const W = 1000, H = 700;          // logical canvas size
const CX = 500, CY = 350;         // intersection centre
const LW = 28;                    // lane width
const HALF = 2 * LW;              // half width of each road (2 lanes / direction)
const WALK = 24;                  // crosswalk depth
const STOP_GAP = 30;              // stop line distance before the intersection box
const SIDEWALK = 14;

// Directions of travel: index -> vector.  0=East 1=South 2=West 3=North
const DIRS = [
  { name: 'E', x: 1, y: 0,  from: 'West'  },
  { name: 'S', x: 0, y: 1,  from: 'North' },
  { name: 'W', x: -1, y: 0, from: 'East'  },
  { name: 'N', x: 0, y: -1, from: 'South' }
];
// Distance from the centre to the spawn point (just outside the screen)
const EXT = [560, 410, 560, 410];

const rightOf = d => ({ x: -DIRS[d].y, y: DIRS[d].x });
const axisOf  = d => (d === 1 || d === 3) ? 'NS' : 'EW';
const oppDir  = d => (d + 2) % 4;
const AXIS_NAME = { NS: 'North-South', EW: 'East-West' };
const laneOffset = lane => lane === 0 ? 1.5 * LW : 0.5 * LW;   // 0 = curb lane, 1 = inner lane

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
function weightedPick(table) {
  let total = 0;
  for (const k in table) total += table[k];
  let r = Math.random() * total;
  for (const k in table) { r -= table[k]; if (r <= 0) return k; }
  return Object.keys(table)[0];
}
function mulberry32(seed) {          // deterministic RNG for scenery
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const fmtTime = s => {
  s = Math.max(0, Math.ceil(s));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
const $ = id => document.getElementById(id);

/* ---------------------------------------------------------------------
   2. CANVAS SETUP
   --------------------------------------------------------------------- */
const canvas = $('game');
const ctx = canvas.getContext('2d');

function resizeCanvas() {
  // Keep logical resolution fixed; scale for sharpness on high-DPI screens.
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = canvas.clientWidth || W;
  const scale = Math.max(1, Math.min(2, (cw * dpr) / W));
  const nw = Math.round(W * scale), nh = Math.round(H * scale);
  if (canvas.width !== nw) { canvas.width = nw; canvas.height = nh; }
  G.renderScale = canvas.width / W;
}
window.addEventListener('resize', resizeCanvas);

/* ---------------------------------------------------------------------
   3. LEVEL CONFIGURATION
   --------------------------------------------------------------------- */
const LEVELS = [
  {
    id: 1,
    name: 'City Training Junction',
    difficulty: 'Easy',
    night: false,
    objective: 'Learn the basics of signal control. Keep the training junction flowing, avoid crashes and hit the vehicle and score targets before the clock runs out.',
    time: 150,
    targetVehicles: 28,
    targetScore: 320,
    minEfficiency: 35,
    maxAccidents: 3,
    emergencyRequired: 0,
    baseSpawn: 0.16,          // vehicles per second per arm
    rampUp: 0.45,             // extra density as time passes
    speedScale: 0.75,
    mix: { car: 66, moto: 12, bus: 11, truck: 11 },
    turnChance: { R: 0.14, L: 0 },
    aggressive: 0,
    yellow: 2.4, allRed: 1.6, minGreen: 2.5,
    autoSwitch: 0,            // no forced switching: the player is fully in control
    patience: 34,
    hazards: false,
    challenges: [
      'Four-way junction with slow, light traffic',
      'Longer yellow and all-red clearance times',
      'On-screen tips teach the signal controls',
      'No environmental hazards'
    ]
  },
  {
    id: 2,
    name: 'Metropolitan Rush Hour',
    difficulty: 'Hard',
    night: true,
    objective: 'Evening rush hour. Heavy, faster traffic, construction closures, wet roads and emergency vehicles. Keep the city moving under pressure.',
    time: 180,
    targetVehicles: 62,
    targetScore: 1100,
    minEfficiency: 40,
    maxAccidents: 3,
    emergencyRequired: 2,
    baseSpawn: 0.30,
    rampUp: 0.5,
    speedScale: 1.05,
    mix: { car: 46, moto: 12, bus: 20, truck: 22 },
    turnChance: { R: 0.14, L: 0.13 },
    aggressive: 0.10,
    yellow: 1.7, allRed: 1.1, minGreen: 3.5,
    autoSwitch: 18,           // signals force a change after this many seconds
    patience: 24,
    hazards: true,
    challenges: [
      'Temporary lane closures and construction zones',
      'Emergency vehicles that need a safe, clear path (press E)',
      'Auto-change countdown and shorter yellow phases',
      'Rain makes stopping distances longer',
      'Traffic surges and red-light runners'
    ]
  }
];

/* ---------------------------------------------------------------------
   4. VEHICLE TYPES, GAME STATE, AUDIO, TOASTS
   --------------------------------------------------------------------- */
const VT = {
  car:       { len: 34, w: 18, vmax: 92,  acc: 55, brk: 120, pts: 10, name: 'Car' },
  moto:      { len: 20, w: 10, vmax: 112, acc: 85, brk: 140, pts: 8,  name: 'Motorcycle' },
  bus:       { len: 62, w: 22, vmax: 70,  acc: 32, brk: 85,  pts: 25, name: 'Bus' },
  truck:     { len: 54, w: 21, vmax: 74,  acc: 30, brk: 80,  pts: 20, name: 'Truck' },
  emergency: { len: 40, w: 19, vmax: 128, acc: 75, brk: 125, pts: 50, name: 'Emergency' }
};
const CAR_COLORS = ['#e24a4a', '#3d8bfd', '#f2f2f2', '#f0c040', '#38b27a', '#9b6bd6', '#ff8c42', '#8a96a5'];
const BUS_COLORS = ['#e8a317', '#2f9e6b', '#c4452d'];

const G = { state: 'menu', level: 0, unlocked: 1, renderScale: 1, sound: true, vol: 0.6, bg: null, lamps: [],
            totals: { score: 0, vehicles: 0, accidents: 0 } };
let S = null;                     // current level session

let AC = null;
function ensureAudio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
  if (AC && AC.state === 'suspended') AC.resume();
}
function tone(f, dur, type, gain, slide) {
  if (!G.sound || !AC) return;
  const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  o.type = type || 'sine'; o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
  g.gain.setValueAtTime(Math.max(.0002, (gain || .2) * G.vol), t);
  g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g); g.connect(AC.destination); o.start(t); o.stop(t + dur + .02);
}
const SFX = {
  click: () => tone(520, .08, 'square', .12),
  switch: () => tone(660, .12, 'sine', .22),
  pass: () => tone(880, .06, 'triangle', .08),
  crash: () => { tone(160, .5, 'sawtooth', .35, 40); tone(90, .6, 'square', .25, 30); },
  warn: () => tone(300, .18, 'square', .15),
  good: () => { tone(660, .1, 'triangle', .18); setTimeout(() => tone(990, .15, 'triangle', .18), 90); },
  siren: a => tone(a ? 780 : 620, .28, 'sine', .1),
  horn: () => tone(240, .25, 'square', .14)
};
const sfx = (n, a) => { try { SFX[n](a); } catch (e) { /* ignore audio errors */ } };

function toast(msg, cls) {
  const el = document.createElement('div');
  el.className = 'toast ' + (cls || ''); el.textContent = msg;
  const box = $('toasts'); box.appendChild(el);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => el.classList.add('fade'), 2000);
  setTimeout(() => el.remove(), 2500);
}
const flash = el => { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 400); };

/* ---------------------------------------------------------------------
   5. VEHICLE PATHS AND CREATION
   --------------------------------------------------------------------- */
const base = (d, s, off) => {
  const D = DIRS[d], R = rightOf(d);
  return { x: CX + D.x * s + R.x * off, y: CY + D.y * s + R.y * off };
};
const bez = (A, C, B, t) => {
  const u = 1 - t;
  return { x: u * u * A.x + 2 * u * t * C.x + t * t * B.x, y: u * u * A.y + 2 * u * t * C.y + t * t * B.y };
};

// Sets turn, lane and all path geometry of a vehicle (approach + turn/cross + exit)
function assign(v, turn, lane) {
  v.turn = turn; v.lane = lane;
  v.d2 = turn === 'R' ? (v.d + 1) % 4 : turn === 'L' ? (v.d + 3) % 4 : v.d;
  v.exitLane = turn === 'S' ? lane : (turn === 'R' ? 0 : 1);
  const A = base(v.d, -HALF, laneOffset(lane)), B = base(v.d2, HALF, laneOffset(v.exitLane));
  let C;
  if (turn === 'S') C = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
  else { const D = DIRS[v.d], k = (B.x - A.x) * D.x + (B.y - A.y) * D.y; C = { x: A.x + D.x * k, y: A.y + D.y * k }; }
  v.A = A; v.B = B; v.C = C;
  v.L1 = EXT[v.d] - HALF;
  let La = 0, p = A;
  for (let i = 1; i <= 12; i++) { const q = bez(A, C, B, i / 12); La += Math.hypot(q.x - p.x, q.y - p.y); p = q; }
  v.La = La; v.L3 = EXT[v.d2] - HALF; v.total = v.L1 + La + v.L3;
}
function posAt(v, s) {
  if (s < v.L1) {
    const D = DIRS[v.d], R = rightOf(v.d), q = -EXT[v.d] + s;
    return { x: CX + D.x * q + R.x * v.offCur, y: CY + D.y * q + R.y * v.offCur };
  }
  s -= v.L1;
  if (s < v.La) return bez(v.A, v.C, v.B, s / v.La);
  s -= v.La;
  const D = DIRS[v.d2], R = rightOf(v.d2), off = laneOffset(v.exitLane), q = HALF + s;
  return { x: CX + D.x * q + R.x * off, y: CY + D.y * q + R.y * off };
}
function setPos(v) {
  const p = posAt(v, v.dist), q = posAt(v, v.dist + 2);
  const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  v.x = p.x; v.y = p.y; v.hx = (q.x - p.x) / l; v.hy = (q.y - p.y) / l; v.ang = Math.atan2(v.hy, v.hx);
}

function closedLane(d) {
  if (!S) return -1;
  for (const cl of S.closures) if (cl.active && cl.d === d) return cl.lane;
  return -1;
}
const barrierDist = d => EXT[d] - (HALF + 170);

function trySpawn(d, type) {
  const cfg = S.cfg, closed = closedLane(d);
  let turn = 'S';
  const r = Math.random();
  if (type !== 'emergency') { if (r < cfg.turnChance.R) turn = 'R'; else if (r < cfg.turnChance.R + cfg.turnChance.L) turn = 'L'; }
  let lane;
  if (turn === 'R') lane = 0;
  else if (turn === 'L') lane = 1;
  else {
    const cnt = [0, 0];
    for (const o of S.vehicles) if (o.d === d && !o.crossed) cnt[o.lane]++;
    lane = cnt[0] === cnt[1] ? randInt(0, 1) : (cnt[0] < cnt[1] ? 0 : 1);
  }
  if (closed >= 0) { lane = 1 - closed; if ((turn === 'R' && lane !== 0) || (turn === 'L' && lane !== 1)) turn = 'S'; }
  const t = VT[type];
  for (const o of S.vehicles) if (o.d === d && o.lane === lane && o.dist < o.len / 2 + t.len / 2 + 24) return null;
  const aggr = type !== 'emergency' && Math.random() < cfg.aggressive;
  const v = {
    id: ++S.uid, type, d, len: t.len, w: t.w, dist: 0, speed: t.vmax * cfg.speedScale * 0.6,
    offCur: laneOffset(lane), crossed: false, counted: false, runner: false, aggr,
    stopT: 0, wait: 0, pen: false, crashed: 0, braking: false, x: 0, y: 0, hx: 1, hy: 0, ang: 0,
    color: type === 'bus' ? pick(BUS_COLORS) : type === 'truck' ? pick(CAR_COLORS) : pick(CAR_COLORS)
  };
  assign(v, turn, lane); setPos(v);
  S.vehicles.push(v);
  return v;
}

/* ---------------------------------------------------------------------
   6. TRAFFIC SIGNALS
   --------------------------------------------------------------------- */
const otherAxis = a => a === 'NS' ? 'EW' : 'NS';
function sigState(axis) {
  const s = S.sig;
  if (axis !== s.active) return 'R';
  return s.phase === 'G' ? 'G' : s.phase === 'Y' ? 'Y' : 'R';
}
function inBox(v) { return v.dist + v.len / 2 > v.L1 && v.dist - v.len / 2 < v.L1 + v.La; }
function boxClear(axis) {
  for (const v of S.vehicles) if (axisOf(v.d) === axis && inBox(v)) return false;
  return true;
}
function requestSwitch(axis, force) {
  const s = S.sig;
  if (s.phase !== 'G') { toast('Signal is already changing...', 'warn'); return false; }
  if (axis === s.active) return false;
  if (!force && s.green < S.cfg.minGreen) { toast('Wait - the light just turned green', 'warn'); return false; }
  s.phase = 'Y'; s.t = 0; s.next = axis; sfx('click');
  return true;
}
function updateSignals(dt) {
  const s = S.sig, c = S.cfg;
  s.t += dt;
  if (s.phase === 'G') {
    s.green += dt;
    if (!S.priority && c.autoSwitch && s.green >= c.autoSwitch) { if (requestSwitch(otherAxis(s.active), true)) toast('Signals auto-changed', 'warn'); }
  } else if (s.phase === 'Y') {
    if (s.t >= c.yellow) { s.phase = 'R'; s.t = 0; }
  } else if (s.t >= c.allRed && (boxClear(s.active) || s.t >= c.allRed + 2.5)) {
    s.active = s.next; s.phase = 'G'; s.t = 0; s.green = 0; s.changed = S.t; sfx('switch');
  }
}
function userSwitch(axis) {
  if (G.state !== 'playing') return;
  if (S.priority) { toast('Emergency priority is active', 'warn'); return; }
  if (requestSwitch(axis, false)) flash($('btnSwitch'));
}
function nearestEmergency() {
  let best = null, bd = 1e9;
  for (const v of S.vehicles) {
    if (v.type !== 'emergency' || v.crashed > 0 || v.dist > v.L1 + v.La) continue;
    const r = v.L1 - v.dist;
    if (r < bd) { bd = r; best = v; }
  }
  return best;
}
function activatePriority() {
  if (G.state !== 'playing') return;
  flash($('btnEmergency'));
  if (!S.cfg.hazards && !nearestEmergency()) { toast('No emergency vehicle on the road', 'warn'); return; }
  if (S.priority) { toast('Priority already active', 'warn'); return; }
  if (!nearestEmergency()) { toast('No emergency vehicle approaching', 'warn'); return; }
  S.priority = true; sfx('warn'); toast('Emergency priority ON - clearing a path', 'good');
}
function sigPos(d) { return base(d, -HALF - STOP_GAP - 4, HALF + 9); }

/* ---------------------------------------------------------------------
   7. LEVEL HAZARDS (rain, closures, emergency, surges)
   --------------------------------------------------------------------- */
function updateHazards(dt) {
  if (!S.cfg.hazards) return;
  for (const r of S.rain) { r.y += r.s * dt; r.x -= r.s * 0.18 * dt; if (r.y > H) { r.y = -10; r.x = rand(0, W + 100); } }
  if (S.t >= S.nextEm) {
    const v = trySpawn(randInt(0, 3), 'emergency');
    if (v) { S.nextEm = S.t + rand(38, 50); toast('Emergency vehicle entering from the ' + DIRS[v.d].from, 'warn'); } else S.nextEm = S.t + 1.5;
  }
  if (S.t >= S.nextClosure) {
    const d = randInt(0, 3);
    if (S.closures.length < 2 && !S.closures.some(c => c.d === d)) {
      S.closures.push({ d, lane: randInt(0, 1), start: S.t + 3, end: S.t + 3 + rand(14, 20), active: false });
      toast('Road works ahead on the ' + DIRS[d].from + ' approach!', 'warn');
    }
    S.nextClosure = S.t + rand(24, 32);
  }
  for (let i = S.closures.length - 1; i >= 0; i--) {
    const cl = S.closures[i];
    if (!cl.active && S.t >= cl.start) {
      cl.active = true;
      const r = 1 - cl.lane;
      for (const v of S.vehicles) {
        if (v.d === cl.d && v.lane === cl.lane && v.dist < barrierDist(cl.d) && !v.crossed) {
          let t = v.turn; if ((t === 'R' && r !== 0) || (t === 'L' && r !== 1)) t = 'S';
          assign(v, t, r);
        }
      }
      toast('Lane closed on the ' + DIRS[cl.d].from + ' approach', 'bad');
    } else if (cl.active && S.t >= cl.end) { S.closures.splice(i, 1); toast('Lane reopened', 'good'); }
  }
  if (S.t >= S.nextSurge) { S.surgeUntil = S.t + 9; S.nextSurge = S.t + rand(36, 46); toast('Traffic surge incoming!', 'warn'); sfx('warn'); }
}

/* ---------------------------------------------------------------------
   8. SIMULATION UPDATE
   --------------------------------------------------------------------- */
function overlap(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (dx * dx + dy * dy > 4900) return false;
  const ah = a.len / 2 - 2, aw = a.w / 2 - 2, bh = b.len / 2 - 2, bw = b.w / 2 - 2;
  const axes = [[a.hx, a.hy], [-a.hy, a.hx], [b.hx, b.hy], [-b.hy, b.hx]];
  for (const [ax, ay] of axes) {
    const ra = ah * Math.abs(ax * a.hx + ay * a.hy) + aw * Math.abs(ax * -a.hy + ay * a.hx);
    const rb = bh * Math.abs(ax * b.hx + ay * b.hy) + bw * Math.abs(ax * -b.hy + ay * b.hx);
    if (Math.abs(dx * ax + dy * ay) > ra + rb) return false;
  }
  return true;
}
function leftYield(v) {
  if (v.dist + v.len / 2 > v.L1 + 2) return false;       // already committed
  for (const o of S.vehicles) {
    if (o.d !== oppDir(v.d) || o.crashed > 0 || o.turn === 'L') continue;
    const r = o.dist - o.L1;
    if (r > -150 && r < 2 * HALF + o.len / 2 + 4 && (o.speed > 5 || r > -5)) return true;
  }
  return false;
}
function addText(x, y, txt, col) { S.texts.push({ x, y, txt, col, life: 1.3 }); }
function puff(x, y, n, cols) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, 6.28), sp = rand(20, 120);
    S.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(.4, 1), max: 1, col: pick(cols || ['#888', '#aaa', '#ff9d2e']), r: rand(2, 5) });
  }
}
function collide(a, b) {
  const fresh = a.crashed <= 0 && b.crashed <= 0;
  for (const v of [a, b]) if (v.crashed <= 0) { v.crashed = 4; v.speed = 0; }
  if (fresh) { S.accidents++; S.score = Math.max(0, S.score - 50); } else S.score = Math.max(0, S.score - 10);
  if (a.type === 'emergency' || b.type === 'emergency') S.score = Math.max(0, S.score - 100);
  puff((a.x + b.x) / 2, (a.y + b.y) / 2, 30, ['#ff9d2e', '#ffd34d', '#777', '#ddd']);
  addText((a.x + b.x) / 2, (a.y + b.y) / 2 - 14, fresh ? '-50 CRASH' : '-10', '#ff6b6b');
  S.shake = 14; sfx('crash');
  toast(fresh ? 'ACCIDENT! ' + S.accidents + ' / ' + S.cfg.maxAccidents : 'Vehicle hit the wreckage', 'bad');
}

function update(dt) {
  const c = S.cfg, V = S.vehicles;
  S.t += dt; S.left -= dt; S.shake = Math.max(0, S.shake - dt * 30);
  updateSignals(dt);
  // spawning
  const surge = S.t < S.surgeUntil ? 2.2 : 1;
  const rate = c.baseSpawn * (1 + c.rampUp * S.t / c.time) * surge;
  for (let d = 0; d < 4; d++) if (Math.random() < rate * dt) trySpawn(d, weightedPick(c.mix));
  updateHazards(dt);
  // priority handling
  if (S.priority) {
    const em = nearestEmergency();
    if (!em) { S.priority = false; toast('Priority complete', 'good'); }
    else { const ax = axisOf(em.d); if (ax !== S.sig.active && S.sig.phase === 'G' && S.sig.green >= 1) requestSwitch(ax, true); }
  }
  // blocked exit lanes (stops vehicles entering a jammed junction)
  const blocked = {};
  for (const v of V) if (v.dist > v.L1 + v.La && v.dist < v.L1 + v.La + 90 && v.speed < 6) blocked[v.d2 * 2 + v.exitLane] = true;

  for (const v of V) {
    if (v.crashed > 0) { v.crashed -= dt; v.speed = 0; if (Math.random() < dt * 8) puff(v.x, v.y, 1, ['#666', '#999']); continue; }
    const t = VT[v.type];
    const b = t.brk * (c.hazards ? 0.7 : 1) * 0.55;               // comfortable braking
    const sd = v.L1 - STOP_GAP - (v.dist + v.len / 2) - 2;          // distance to the stop line
    let hold = false;
    if (!v.crossed) {
      const sg = sigState(axisOf(v.d));
      if (sd < -5) {
        v.crossed = true;
        if (v.runner && sg !== 'G') { S.score = Math.max(0, S.score - 20); S.violations++; addText(v.x, v.y - 12, '-20 RED LIGHT', '#ffb02e'); toast('Red-light violation!', 'bad'); sfx('horn'); }
      } else {
        if (sg === 'R') hold = true;
        else if (sg === 'Y') hold = sd >= v.speed * v.speed / (2 * b) * 0.9;
        if (hold && !v.runner && (v.stopT > c.patience || (v.aggr && v.stopT > 3 && sg === 'R'))) { v.runner = true; sfx('horn'); }
        if (v.runner) hold = false;
        if (!hold && blocked[v.d2 * 2 + v.exitLane]) hold = true;
        if (!hold && v.turn === 'L' && leftYield(v)) hold = true;
      }
    }
    let d = hold ? Math.max(0, sd) : 1e9, gap = 1e9;
    for (const o of V) {
      if (o === v) continue;
      const dx = o.x - v.x, dy = o.y - v.y, f = dx * v.hx + dy * v.hy;
      if (f <= 0 || f > 160) continue;
      if (Math.abs(-dx * v.hy + dy * v.hx) > (v.w + o.w) / 2 + 3) continue;
      if (o.hx * v.hx + o.hy * v.hy < 0.5) continue;
      const g = f - (v.len + o.len) / 2;
      if (g < gap) gap = g;
    }
    d = Math.min(d, gap - 8);
    let vmax = t.vmax * c.speedScale * (c.hazards ? 0.95 : 1);
    if (v.turn !== 'S' && v.dist > v.L1 - 30 && v.dist < v.L1 + v.La) vmax *= 0.55;
    const target = Math.min(vmax, Math.sqrt(2 * b * Math.max(0, d)));
    const prev = v.speed;
    v.speed = v.speed < target ? Math.min(target, v.speed + t.acc * dt) : Math.max(target, v.speed - t.brk * dt);
    v.braking = v.speed < prev - 0.3 || (v.speed < 4 && (hold || gap < 30));
    if (v.speed < 2) { v.stopT += dt; v.wait += dt; } else v.stopT = 0;
    if (v.stopT > 20 && !v.pen) { v.pen = true; S.score = Math.max(0, S.score - 5); addText(v.x, v.y - 12, '-5 LONG WAIT', '#ffb02e'); }
    v.dist += v.speed * dt;
    v.offCur += clamp(laneOffset(v.lane) - v.offCur, -35 * dt, 35 * dt);
    setPos(v);
    if (!v.counted && v.dist - v.len / 2 > v.L1 + v.La) {              // cleared the junction
      v.counted = true; S.passed++;
      let pts = t.pts;
      if (v.type === 'emergency') {
        S.emergencyHandled++;
        const bonus = v.wait < 6 ? 60 : 0; pts += bonus;
        toast(bonus ? 'Emergency vehicle cleared fast! +' + pts : 'Emergency vehicle cleared (+' + pts + ')', 'good'); sfx('good');
      } else sfx('pass');
      S.score += pts; addText(v.x, v.y - 10, '+' + pts, '#7dffa5');
    }
  }
  // collisions
  for (let i = 0; i < V.length; i++) for (let j = i + 1; j < V.length; j++) {
    const a = V[i], b = V[j];
    if (a.crashed > 0 && b.crashed > 0) continue;
    if (a.d !== b.d && axisOf(a.d) === axisOf(b.d)) continue;
    if (overlap(a, b)) collide(a, b);
  }
  // removal
  S.vehicles = V.filter(v => v.crashed > 0 ? true : v.dist - v.len / 2 < v.total);
  S.vehicles = S.vehicles.filter(v => !(v.crashed <= 0 && v.wasCrashed));
  for (const v of S.vehicles) if (v.crashed > 0) v.wasCrashed = true;

  // statistics: waiting, queues, efficiency
  let waiting = 0, sumStop = 0, n = 0; const q = { NS: 0, EW: 0 };
  for (const v of S.vehicles) {
    if (v.crashed > 0) continue;
    n++; sumStop += Math.min(v.stopT, 20);
    if (!v.crossed) { q[axisOf(v.d)]++; if (v.speed < 3) waiting++; }
  }
  S.waiting = waiting;
  const sample = 100 * (1 - clamp((n ? sumStop / n : 0) / 12, 0, 1));
  S.eff += (sample - S.eff) * Math.min(1, dt * 0.5);
  for (const ax of ['NS', 'EW']) {
    if (q[ax] >= 6) S.peakQ[ax] = true;
    else if (q[ax] <= 1 && S.peakQ[ax]) { S.peakQ[ax] = false; S.score += 25; toast('Queue cleared on ' + AXIS_NAME[ax] + '! +25', 'good'); sfx('good'); }
  }
  // effects
  for (const p of S.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.96; p.vy *= 0.96; p.life -= dt; }
  S.parts = S.parts.filter(p => p.life > 0);
  for (const tx of S.texts) { tx.y -= 22 * dt; tx.life -= dt; }
  S.texts = S.texts.filter(tx => tx.life > 0);
  // siren sound
  S.sirenT -= dt;
  if (S.sirenT <= 0) { S.sirenT = 0.3; S.sirenFlip = !S.sirenFlip; if (S.vehicles.some(v => v.type === 'emergency' && v.crashed <= 0)) sfx('siren', S.sirenFlip); }
  updateHint(); updateHud(dt);
  // end conditions
  if (S.accidents > c.maxAccidents) return failLevel('Too many accidents - the junction was shut down.');
  if (unmet().length === 0 && S.accidents <= c.maxAccidents) return winLevel();
  if (S.left <= 0) return failLevel('Time is up: ' + unmet().join('; ') + '.');
}
function unmet() {
  const c = S.cfg, u = [];
  if (S.passed < c.targetVehicles) u.push('only ' + S.passed + '/' + c.targetVehicles + ' vehicles passed');
  if (S.score < c.targetScore) u.push('score ' + S.score + '/' + c.targetScore);
  if (S.eff < c.minEfficiency) u.push('efficiency ' + Math.round(S.eff) + '% (needs ' + c.minEfficiency + '%)');
  if (S.emergencyHandled < c.emergencyRequired) u.push('emergency vehicles handled ' + S.emergencyHandled + '/' + c.emergencyRequired);
  return u;
}

/* ---------------------------------------------------------------------
   9. HUD
   --------------------------------------------------------------------- */
const HINTS = [
  [1, 10, 'Welcome! Vehicles obey the lights. Press SPACE or click a signal to give the other road a green.'],
  [11, 21, 'Press 1 for North-South green, 2 for East-West green. Switch before drivers lose patience.'],
  [23, 33, 'A yellow and an all-red gap let vehicles clear first. A light must stay green for a short minimum time.'],
  [35, 46, 'Long queues hurt efficiency. Serve the busier road, but never leave a side road waiting too long.']
];
let hintShown = '';
function updateHint() {
  let txt = '';
  if (!S.cfg.hazards) for (const [a, b, t] of HINTS) if (S.t >= a && S.t < b) txt = t;
  if (txt !== hintShown) { hintShown = txt; $('hint').textContent = txt; $('hint').classList.toggle('hidden', !txt); }
}
function updateHud(dt) {
  S.hudT -= dt; if (S.hudT > 0) return; S.hudT = 0.08;
  const c = S.cfg, s = S.sig;
  $('score').textContent = S.score;
  $('timer').textContent = fmtTime(S.left);
  $('timer').className = 'v' + (S.left < 20 ? ' bad' : S.left < 45 ? ' warn' : '');
  $('passed').textContent = S.passed; $('target').textContent = c.targetVehicles;
  $('waiting').textContent = S.waiting; $('waiting').className = 'v' + (S.waiting > 12 ? ' bad' : S.waiting > 7 ? ' warn' : '');
  $('accidents').textContent = S.accidents; $('accLimit').textContent = c.maxAccidents;
  $('accidents').parentElement.className = 'v' + (S.accidents >= c.maxAccidents ? ' bad' : S.accidents > 0 ? ' warn' : '');
  const e = Math.round(S.eff);
  $('eff').textContent = e + '%'; $('eff').className = 'v' + (e < c.minEfficiency ? ' bad' : e < 60 ? ' warn' : ' good');
  $('effBar').style.width = e + '%';
  for (const [ax, id, tid] of [['NS', 'sigNS', 'nsState'], ['EW', 'sigEW', 'ewState']]) {
    const st = sigState(ax);
    $(id).dataset.state = st; $(id).classList.toggle('active', st === 'G');
    $(tid).textContent = st === 'G' ? 'GREEN' : st === 'Y' ? 'YELLOW' : 'RED';
  }
  $('phaseName').textContent = AXIS_NAME[s.phase === 'G' ? s.active : s.next] + (s.phase === 'G' ? '' : ' (next)');
  $('sigStatus').textContent = 'Signal status: ' + (s.phase === 'G' ? 'GREEN - ' + AXIS_NAME[s.active] : s.phase === 'Y' ? 'YELLOW - clearing' : 'ALL RED - junction clearing');
  $('countdown').textContent = S.priority ? 'Paused (priority)' : c.autoSwitch ? (s.phase === 'G' ? Math.max(0, Math.ceil(c.autoSwitch - s.green)) + 's' : 'switching') : 'Manual';
  const em = nearestEmergency();
  $('emWarn').classList.toggle('hidden', !em);
  if (em) $('emWarnDir').textContent = 'from the ' + DIRS[em.d].from + (S.priority ? ' (PRIORITY ON)' : ' - press E');
  const goals = [
    [S.passed >= c.targetVehicles, 'Vehicles passed', S.passed + '/' + c.targetVehicles],
    [S.score >= c.targetScore, 'Score', S.score + '/' + c.targetScore],
    [S.eff >= c.minEfficiency, 'Efficiency', e + '% / ' + c.minEfficiency + '%'],
    [S.accidents <= c.maxAccidents, 'Accidents', S.accidents + '/' + c.maxAccidents + ' max']
  ];
  if (c.emergencyRequired) goals.push([S.emergencyHandled >= c.emergencyRequired, 'Emergency vehicles', S.emergencyHandled + '/' + c.emergencyRequired]);
  $('goalList').innerHTML = goals.map(g => '<li class="' + (g[0] ? 'done' : '') + '">' + g[1] + '<span class="prog">' + g[2] + '</span></li>').join('');
}

/* ---------------------------------------------------------------------
   10. RENDERING
   --------------------------------------------------------------------- */
const rr = (c, x, y, w, h, r) => { c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); };

function buildBg(idx) {
  const night = LEVELS[idx].night, bg = document.createElement('canvas');
  bg.width = W * 2; bg.height = H * 2;
  const c = bg.getContext('2d'); c.scale(2, 2);
  const rng = mulberry32(idx * 977 + 13);
  c.fillStyle = night ? '#0e1620' : '#5c9a4a'; c.fillRect(0, 0, W, H);
  const edge = HALF + SIDEWALK;
  const regs = [[0, 0, CX - edge, CY - edge], [CX + edge, 0, W, CY - edge], [0, CY + edge, CX - edge, H], [CX + edge, CY + edge, W, H]];
  for (const [x0, y0, x1, y1] of regs) {
    c.fillStyle = night ? '#18222c' : '#b7bbae'; c.fillRect(x0, y0, x1 - x0, y1 - y0);
    for (let y = y0 + 8; y + 62 <= y1 - 8; y += 72) for (let x = x0 + 8; x + 70 <= x1 - 8; x += 84) {
      if (rng() < 0.2) {                                   // tree
        c.fillStyle = night ? '#16301f' : '#3f8a3a'; c.beginPath(); c.arc(x + 35, y + 31, 17, 0, 7); c.fill();
        c.fillStyle = night ? '#1d3d28' : '#58a64d'; c.beginPath(); c.arc(x + 31, y + 27, 9, 0, 7); c.fill(); continue;
      }
      const bw = 56 + rng() * 14, bh = 48 + rng() * 14, hue = Math.floor(rng() * 360);
      c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(x + 4, y + 4, bw, bh);
      c.fillStyle = night ? 'hsl(' + hue + ',18%,22%)' : 'hsl(' + hue + ',28%,62%)'; c.fillRect(x, y, bw, bh);
      c.fillStyle = night ? 'hsl(' + hue + ',18%,15%)' : 'hsl(' + hue + ',28%,48%)'; c.fillRect(x + 4, y + 4, bw - 8, bh - 8);
      for (let wy = y + 9; wy < y + bh - 12; wy += 12) for (let wx = x + 9; wx < x + bw - 12; wx += 12) {
        c.fillStyle = night ? (rng() < 0.55 ? '#ffe08a' : '#222c36') : '#cfe6f5'; c.fillRect(wx, wy, 6, 6);
      }
    }
  }
  // sidewalks and roads
  c.fillStyle = night ? '#4a4f57' : '#9a9da3';
  c.fillRect(0, CY - edge, W, 2 * edge); c.fillRect(CX - edge, 0, 2 * edge, H);
  c.fillStyle = night ? '#25292f' : '#3a3f47';
  c.fillRect(0, CY - HALF, W, 2 * HALF); c.fillRect(CX - HALF, 0, 2 * HALF, H);
  // box junction hatch (level 2)
  if (night) {
    c.strokeStyle = 'rgba(255,200,40,.45)'; c.lineWidth = 2; c.save(); c.beginPath(); c.rect(CX - HALF, CY - HALF, 2 * HALF, 2 * HALF); c.clip();
    for (let i = -2 * HALF; i < 2 * HALF; i += 14) { c.beginPath(); c.moveTo(CX + i, CY - HALF); c.lineTo(CX + i + 2 * HALF, CY + HALF); c.stroke(); }
    c.restore();
  }
  // lane markings, stop lines and crosswalks for each arm
  for (let d = 0; d < 4; d++) {
    c.save(); c.translate(CX, CY); c.rotate(d * Math.PI / 2);
    const x0 = -EXT[d] - 20, xs = -HALF - STOP_GAP;
    c.fillStyle = night ? '#e9c23b' : '#f2c230';
    c.fillRect(x0, -3, xs - x0, 2); c.fillRect(x0, 1, xs - x0, 2);                // double yellow
    c.strokeStyle = 'rgba(255,255,255,.8)'; c.lineWidth = 2; c.setLineDash([14, 12]);
    c.beginPath(); c.moveTo(x0, LW); c.lineTo(xs, LW); c.stroke(); c.setLineDash([]);
    c.fillStyle = '#fff'; c.fillRect(xs - 2, 0, 4, HALF);                          // stop line
    c.fillRect(-HALF - STOP_GAP - 2 - 1, 0, 0, 0);
    for (let y = -HALF + 3; y < HALF - 4; y += 11) c.fillRect(-HALF - WALK - 2, y, WALK - 2, 6);   // zebra
    c.fillStyle = 'rgba(255,255,255,.55)';                                           // lane arrows
    for (const [ln, ar] of [[0, 'R'], [1, 'L']]) {
      const ly = laneOffset(ln), ax = xs - 34;
      c.beginPath(); c.moveTo(ax + 12, ly); c.lineTo(ax - 4, ly - 6); c.lineTo(ax - 4, ly + 6); c.closePath(); c.fill();
    }
    c.restore();
    // road sign
    const p = base(d, -HALF - 150, HALF + 9);
    c.fillStyle = '#555'; c.fillRect(p.x - 1, p.y - 1, 2, 2);
    c.fillStyle = '#fff'; c.beginPath(); c.arc(p.x, p.y, 8, 0, 7); c.fill();
    c.strokeStyle = '#d22'; c.lineWidth = 2; c.beginPath(); c.arc(p.x, p.y, 7, 0, 7); c.stroke();
    c.fillStyle = '#111'; c.font = 'bold 8px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(night ? '50' : '30', p.x, p.y + .5);
  }
  // street lamps
  G.lamps = [[CX - 80, CY - 80], [CX + 80, CY - 80], [CX - 80, CY + 80], [CX + 80, CY + 80]];
  for (let d = 0; d < 4; d++) { const p = base(d, -HALF - STOP_GAP - 110, -(HALF + 9)); G.lamps.push([p.x, p.y]); }
  for (const [x, y] of G.lamps) {
    c.fillStyle = '#222'; c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill();
    c.fillStyle = night ? '#ffe9a0' : '#bbb'; c.beginPath(); c.arc(x, y, 2.4, 0, 7); c.fill();
  }
  G.bg = bg;
}

function drawVehicle(c, v) {
  c.save(); c.translate(v.x, v.y); c.rotate(v.ang);
  const L = v.len, Wd = v.w, hl = L / 2, hw = Wd / 2, t = v.type;
  c.fillStyle = 'rgba(0,0,0,.3)'; rr(c, -hl + 2, -hw + 3, L, Wd, 4); c.fill();
  if (t === 'truck') {
    c.fillStyle = '#d9dde3'; rr(c, -hl, -hw, L - 17, Wd, 2); c.fill();
    c.fillStyle = v.color; rr(c, hl - 17, -hw, 17, Wd, 4); c.fill();
    c.fillStyle = '#9fd4ff'; c.fillRect(hl - 8, -hw + 2, 4, Wd - 4);
  } else if (t === 'bus') {
    c.fillStyle = v.color; rr(c, -hl, -hw, L, Wd, 5); c.fill();
    c.fillStyle = '#bfe6ff';
    for (let i = -hl + 5; i < hl - 14; i += 10) { c.fillRect(i, -hw + 2, 7, 3); c.fillRect(i, hw - 5, 7, 3); }
    c.fillRect(hl - 8, -hw + 2, 4, Wd - 4);
  } else if (t === 'moto') {
    c.fillStyle = '#222'; rr(c, -hl, -2.5, L, 5, 2); c.fill();
    c.fillStyle = v.color; c.beginPath(); c.arc(-1, 0, 4.2, 0, 7); c.fill();
    c.fillStyle = '#f2c9a0'; c.beginPath(); c.arc(1.5, 0, 2.6, 0, 7); c.fill();
  } else if (t === 'emergency') {
    c.fillStyle = '#f4f6f8'; rr(c, -hl, -hw, L, Wd, 4); c.fill();
    c.fillStyle = '#d42a2a'; c.fillRect(-hl + 2, -2, L - 4, 4);
    c.fillStyle = '#26384d'; rr(c, hl - 14, -hw + 2, 8, Wd - 4, 2); c.fill();
    const ph = Math.floor(S.t * 8) % 2;
    c.fillStyle = ph ? '#ff2b2b' : '#2b6bff'; c.fillRect(-4, -hw + 1, 5, 7);
    c.fillStyle = ph ? '#2b6bff' : '#ff2b2b'; c.fillRect(-4, hw - 8, 5, 7);
  } else {
    c.fillStyle = v.color; rr(c, -hl, -hw, L, Wd, 5); c.fill();
    c.fillStyle = 'rgba(20,30,45,.85)'; rr(c, -hl * 0.3, -hw + 2, L * 0.42, Wd - 4, 3); c.fill();
    c.fillStyle = 'rgba(150,200,240,.8)'; c.fillRect(hl * 0.18, -hw + 3, 3, Wd - 6);
  }
  if (v.braking && t !== 'moto') { c.fillStyle = '#ff2020'; c.fillRect(-hl - 1, -hw + 1, 3, 4); c.fillRect(-hl - 1, hw - 5, 3, 4); }
  else if (v.braking) { c.fillStyle = '#ff2020'; c.fillRect(-hl - 1, -1.5, 3, 3); }
  if (v.crashed > 0) { c.fillStyle = 'rgba(0,0,0,.35)'; rr(c, -hl, -hw, L, Wd, 4); c.fill(); }
  c.restore();
}

function render() {
  const s = G.renderScale;
  const sh = S ? S.shake : 0, ox = sh ? (Math.random() - .5) * sh : 0, oy = sh ? (Math.random() - .5) * sh : 0;
  ctx.setTransform(s, 0, 0, s, ox * s, oy * s);
  ctx.clearRect(-20, -20, W + 40, H + 40);
  if (G.bg) ctx.drawImage(G.bg, 0, 0, W, H);
  if (!S) return;
  const night = S.cfg.night;
  // construction zones
  for (const cl of S.closures) {
    ctx.save(); ctx.translate(CX, CY); ctx.rotate(cl.d * Math.PI / 2);
    const y = laneOffset(cl.lane), bx = -HALF - 170;
    if (cl.active) {
      ctx.fillStyle = 'rgba(255,140,0,.15)'; ctx.fillRect(-EXT[cl.d], y - LW / 2, EXT[cl.d] - HALF - 170, LW);
      ctx.fillStyle = '#ff8a00'; ctx.fillRect(bx - 4, y - LW / 2 + 1, 8, LW - 2);
      ctx.fillStyle = '#fff'; for (let i = 0; i < 4; i++) ctx.fillRect(bx - 4, y - LW / 2 + 3 + i * 6.5, 8, 3);
      for (let i = 1; i <= 4; i++) { ctx.fillStyle = '#ff6a00'; ctx.beginPath(); ctx.arc(bx - i * 22, y + (i % 2 ? -6 : 6), 4, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillRect(bx - i * 22 - 2, y + (i % 2 ? -7 : 5), 4, 2); }
    } else if (Math.floor(S.t * 3) % 2) {
      ctx.fillStyle = 'rgba(255,180,0,.3)'; ctx.fillRect(bx - 80, y - LW / 2, 90, LW);
    }
    ctx.restore();
  }
  for (const v of S.vehicles) drawVehicle(ctx, v);
  // night lighting
  if (night) {
    ctx.fillStyle = 'rgba(3,6,20,.5)'; ctx.fillRect(-20, -20, W + 40, H + 40);
    ctx.globalCompositeOperation = 'lighter';
    const glow = (x, y, r, col) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, 2 * r, 2 * r); };
    for (const [x, y] of G.lamps) glow(x, y, 95, 'rgba(255,215,130,.38)');
    for (const v of S.vehicles) {
      if (v.crashed > 0) continue;
      glow(v.x + v.hx * (v.len / 2 + 14), v.y + v.hy * (v.len / 2 + 14), 36, 'rgba(255,245,200,.3)');
      if (v.type === 'emergency') glow(v.x, v.y, 45, Math.floor(S.t * 8) % 2 ? 'rgba(255,40,40,.45)' : 'rgba(50,100,255,.45)');
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  drawSignals(ctx);
  drawQueues(ctx);
  for (const p of S.parts) { ctx.globalAlpha = clamp(p.life, 0, 1); ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const t of S.texts) { ctx.globalAlpha = clamp(t.life, 0, 1); ctx.fillStyle = '#000'; ctx.fillText(t.txt, t.x + 1, t.y + 1); ctx.fillStyle = t.col; ctx.fillText(t.txt, t.x, t.y); }
  ctx.globalAlpha = 1;
  if (S.cfg.hazards) {                                  // rain
    ctx.strokeStyle = 'rgba(185,205,255,.35)'; ctx.lineWidth = 1; ctx.beginPath();
    for (const r of S.rain) { ctx.moveTo(r.x, r.y); ctx.lineTo(r.x - 3, r.y + 11); }
    ctx.stroke();
  }
  if (S.t < S.surgeUntil && Math.floor(S.t * 2) % 2) { ctx.fillStyle = '#ffb02e'; ctx.font = 'bold 15px sans-serif'; ctx.fillText('TRAFFIC SURGE', CX, 22); }
}
function drawSignals(c) {
  for (let d = 0; d < 4; d++) {
    const ax = axisOf(d), st = sigState(ax), p = sigPos(d);
    c.save(); c.translate(p.x, p.y);
    c.fillStyle = '#0a0c0f'; rr(c, -8, -21, 16, 42, 4); c.fill();
    c.strokeStyle = S.sig.active === ax && S.sig.phase === 'G' ? '#2ee66b' : '#3a4350'; c.lineWidth = 1; c.stroke();
    [['R', '#ff3b3b'], ['Y', '#ffc933'], ['G', '#2ee66b']].forEach(([k, col], i) => {
      const on = st === k;
      c.fillStyle = on ? col : '#2a2f36'; c.beginPath(); c.arc(0, -12 + i * 12, 4.6, 0, 7); c.fill();
      if (on) { c.shadowColor = col; c.shadowBlur = 14; c.fill(); c.shadowBlur = 0; }
    });
    const age = S.t - S.sig.changed;
    if (st === 'G' && age < 0.6) { c.strokeStyle = 'rgba(46,230,107,' + (1 - age / 0.6) + ')'; c.lineWidth = 2; c.beginPath(); c.arc(0, 12, 5 + age * 30, 0, 7); c.stroke(); }
    if (S.cfg.autoSwitch && st === 'G' && S.sig.phase === 'G' && !S.priority) {
      const rem = Math.ceil(S.cfg.autoSwitch - S.sig.green);
      c.fillStyle = rem <= 5 ? '#ff7070' : '#cfe8ff'; c.font = 'bold 12px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
      c.fillText(rem, 0, -26);
    }
    c.restore();
  }
}
function drawQueues(c) {
  for (let d = 0; d < 4; d++) {
    let n = 0, mx = 0;
    for (const v of S.vehicles) if (v.d === d && !v.crossed && v.crashed <= 0 && v.speed < 3) { n++; mx = Math.max(mx, v.stopT); }
    if (!n) continue;
    const p = base(d, -HALF - STOP_GAP - 12, -(HALF + 10));
    const bad = n >= 7 || mx > S.cfg.patience * 0.7, mid = n >= 4 || mx > S.cfg.patience * 0.4;
    c.fillStyle = bad ? 'rgba(220,40,40,.92)' : mid ? 'rgba(235,170,30,.92)' : 'rgba(40,160,90,.92)';
    rr(c, p.x - 14, p.y - 8, 28, 16, 8); c.fill();
    c.fillStyle = '#fff'; c.font = 'bold 11px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('x' + n, p.x, p.y + .5);
  }
}

/* ---------------------------------------------------------------------
   11. GAME FLOW AND SCREENS
   --------------------------------------------------------------------- */
const OVERLAYS = ['menu', 'intro', 'paused', 'complete', 'gameover', 'victory'];
function show(name) { for (const o of OVERLAYS) $(o).classList.toggle('hidden', o !== name); }
const tbl = (rows, total) => rows.map((r, i) => '<tr' + (total && i === rows.length - 1 ? ' class="total"' : '') + '><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>').join('');

function setTop(idx) { $('lvlNum').textContent = LEVELS[idx].id; $('lvlName').textContent = LEVELS[idx].name; }
function showIntro(idx) {
  G.level = idx; S = null; G.state = 'intro';
  const c = LEVELS[idx];
  setTop(idx); buildBg(idx);
  $('emWarn').classList.add('hidden'); $('hint').classList.add('hidden');
  $('introKicker').textContent = 'LEVEL ' + c.id;
  $('introName').textContent = c.name;
  $('introDiff').textContent = 'Difficulty: ' + c.difficulty;
  $('introDiff').className = 'diff' + (c.difficulty === 'Hard' ? ' hard' : '');
  $('introObjective').textContent = c.objective;
  const goals = ['Pass ' + c.targetVehicles + ' vehicles through the junction', 'Reach ' + c.targetScore + ' points', 'Keep efficiency above ' + c.minEfficiency + '%', 'Stay within ' + c.maxAccidents + ' accidents', 'Finish before the ' + fmtTime(c.time) + ' timer expires'];
  if (c.emergencyRequired) goals.push('Clear ' + c.emergencyRequired + ' emergency vehicles safely');
  $('introGoals').innerHTML = goals.map(g => '<li>' + g + '</li>').join('');
  $('introChallenges').innerHTML = c.challenges.map(g => '<li>' + g + '</li>').join('');
  show('intro');
}
function startLevel(idx) {
  G.level = idx; const cfg = LEVELS[idx];
  setTop(idx); if (!G.bg || G.bgLevel !== idx) { buildBg(idx); } G.bgLevel = idx;
  hintShown = '';
  S = {
    cfg, t: 0, left: cfg.time, score: 0, passed: 0, accidents: 0, violations: 0, emergencyHandled: 0, waiting: 0,
    vehicles: [], parts: [], texts: [], rain: [], eff: 100, uid: 0, hudT: 0, shake: 0, sirenT: 0, sirenFlip: false,
    sig: { active: 'NS', next: 'EW', phase: 'G', t: 0, green: 0, changed: -9 },
    priority: false, peakQ: { NS: false, EW: false }, closures: [], nextClosure: 18, nextEm: 20, nextSurge: 32, surgeUntil: 0
  };
  for (let i = 0; i < 120; i++) S.rain.push({ x: rand(0, W + 100), y: rand(0, H), s: rand(420, 650) });
  G.state = 'playing'; show(null); $('toasts').innerHTML = '';
  $('btnPause').textContent = 'Pause';
  updateHud(0);
}
function startGame() { G.totals = { score: 0, vehicles: 0, accidents: 0 }; showIntro(0); }
function pauseGame() {
  if (G.state !== 'playing') return;
  G.state = 'paused'; show('paused'); $('btnPause').textContent = 'Resume';
}
function resumeGame() {
  if (G.state !== 'paused') return;
  G.state = 'playing'; show(null); $('btnPause').textContent = 'Pause';
}
function restartLevel() {
  if (G.state === 'menu' || G.state === 'intro' || G.state === 'victory') return;
  startLevel(G.level);
}
function winLevel() {
  const bonus = Math.floor(S.left) * 2; S.score += bonus; G.state = 'complete';
  G.totals.score += S.score; G.totals.vehicles += S.passed; G.totals.accidents += S.accidents;
  if (G.level === 0) { G.unlocked = 2; $('btnLvl2').disabled = false; $('btnLvl2').innerHTML = 'Level 2'; try { localStorage.setItem('g0279_unlocked', '2'); } catch (e) { /* ignore */ } }
  $('compName').textContent = 'Level ' + S.cfg.id + ' Complete - ' + S.cfg.name;
  $('compStats').innerHTML = tbl([['Vehicles managed', S.passed], ['Accidents', S.accidents], ['Red-light violations', S.violations], ['Traffic efficiency', Math.round(S.eff) + '%'],
    ...(S.cfg.emergencyRequired ? [['Emergency vehicles cleared', S.emergencyHandled]] : []), ['Time bonus', '+' + bonus], ['Level score', S.score]], true);
  $('btnNext').textContent = G.level === 0 ? 'Continue to Level 2' : 'See Final Results';
  show('complete'); sfx('good');
}
function failLevel(reason) {
  G.state = 'gameover';
  $('goReason').textContent = reason;
  $('goStats').innerHTML = tbl([['Score', S.score], ['Vehicles passed', S.passed + ' / ' + S.cfg.targetVehicles], ['Accidents', S.accidents + ' / ' + S.cfg.maxAccidents], ['Efficiency', Math.round(S.eff) + '%']]);
  show('gameover'); sfx('crash');
}
function showVictory() {
  G.state = 'victory';
  $('vicStats').innerHTML = tbl([['Vehicles managed', G.totals.vehicles], ['Total accidents', G.totals.accidents], ['Levels cleared', '2 / 2'], ['Total score', G.totals.score]], true);
  show('victory'); sfx('good');
}
function toMenu() { G.state = 'menu'; S = null; setTop(0); buildBg(0); G.bgLevel = 0; $('emWarn').classList.add('hidden'); $('hint').classList.add('hidden'); show('menu'); }

/* ---------------------------------------------------------------------
   12. INPUT
   --------------------------------------------------------------------- */
function bind(id, fn) { $(id).addEventListener('click', e => { ensureAudio(); sfx('click'); fn(e); }); }
bind('btnStart', startGame);
bind('btnLvl2', () => { if (G.unlocked >= 2) { G.totals = G.totals || { score: 0, vehicles: 0, accidents: 0 }; showIntro(1); } });
bind('btnStartLevel', () => startLevel(G.level));
bind('btnResume', resumeGame);
bind('btnPRestart', restartLevel);
bind('btnPRestartAll', startGame);
bind('btnPMenu', toMenu);
bind('btnNext', () => { if (G.level === 0) showIntro(1); else showVictory(); });
bind('btnGoRestart', restartLevel);
bind('btnGoMenu', toMenu);
bind('btnVicAgain', startGame);
bind('btnVicMenu', toMenu);
bind('btnPause', () => { if (G.state === 'playing') pauseGame(); else if (G.state === 'paused') resumeGame(); });
bind('btnRestart', restartLevel);
bind('btnSwitch', () => { if (G.state === 'playing') userSwitch(otherAxis(S.sig.active)); });
bind('btnEmergency', activatePriority);
bind('sigNS', () => userSwitch('NS'));
bind('sigEW', () => userSwitch('EW'));
function setSound(on) {
  G.sound = on; $('btnSound').textContent = 'Sound: ' + (on ? 'On' : 'Off'); $('chkSound').checked = on;
}
bind('btnSound', () => setSound(!G.sound));
$('chkSound').addEventListener('change', e => { ensureAudio(); setSound(e.target.checked); });
$('rngVol').addEventListener('input', e => { G.vol = e.target.value / 100; });

canvas.addEventListener('click', e => {
  ensureAudio();
  if (G.state !== 'playing' || !S) return;
  const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height;
  for (let d = 0; d < 4; d++) { const p = sigPos(d); if (Math.hypot(x - p.x, y - p.y) < 26) { userSwitch(axisOf(d)); return; } }
});
window.addEventListener('keydown', e => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (['1', '2', 'e', 'p', 'r', ' ', 'escape'].includes(k)) ensureAudio();
  if (k === ' ') { e.preventDefault(); if (G.state === 'playing') userSwitch(otherAxis(S.sig.active)); }
  else if (k === '1') { if (G.state === 'playing') userSwitch('NS'); }
  else if (k === '2') { if (G.state === 'playing') userSwitch('EW'); }
  else if (k === 'e') activatePriority();
  else if (k === 'p' || k === 'escape') { if (G.state === 'playing') pauseGame(); else if (G.state === 'paused') resumeGame(); }
  else if (k === 'r') restartLevel();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });

/* ---------------------------------------------------------------------
   13. MAIN LOOP AND INIT
   --------------------------------------------------------------------- */
let lastTs = 0;
function loop(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0); lastTs = ts;
  if (G.state === 'playing' && S) update(dt);
  render();
  requestAnimationFrame(loop);
}
(function init() {
  try { if (localStorage.getItem('g0279_unlocked') === '2') G.unlocked = 2; } catch (e) { /* ignore */ }
  $('btnLvl2').disabled = G.unlocked < 2;
  $('btnLvl2').innerHTML = G.unlocked >= 2 ? 'Level 2' : 'Level 2 &#128274;';
  resizeCanvas(); setTop(0); buildBg(0); G.bgLevel = 0;
  show('menu');
  requestAnimationFrame(loop);
})();