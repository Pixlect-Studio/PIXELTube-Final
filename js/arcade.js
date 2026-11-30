/* ============================================================
   PIXEL Arcade — "PIXEL Runner"
   A self-contained, offline-first mini game. No network, no
   external assets: canvas pixel art + WebAudio blips + localStorage.
   Route: #/arcade   (also used by the "Arcade" shortcut in the app)
   ============================================================ */

const BEST_KEY = 'pixeltube:arcade:best';
const SOUND_KEY = 'pixeltube:arcade:sound';

const W = 960;
const H = 420;
const GROUND = 356;

/* ---------- tiny deterministic PRNG for the skyline ---------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function readNumber(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  } catch (error) {
    return fallback;
  }
}

function writeValue(key, value) {
  try { localStorage.setItem(key, String(value)); } catch (error) { /* private mode */ }
}

function iconPause() {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3v14H7zm7 0h3v14h-3z"/></svg>';
}

function iconSound(on) {
  return on
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3zm12.5 3a3.5 3.5 0 0 0-2-3.15v6.3A3.5 3.5 0 0 0 15.5 12z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3zm13.6 1.1-1.4 1.4 1.4 1.4-1.4 1.4 1.4 1.4 1.4-1.4 1.4 1.4 1.4-1.4-1.4-1.4 1.4-1.4-1.4-1.4-1.4 1.4z"/></svg>';
}

/* ============================================================
   VIEW
   ============================================================ */
export function viewArcade() {
  const best = readNumber(BEST_KEY, 0);
  return `
  <div class="page-head arcade-head">
    <div class="arcade-heading">
      <h1>PIXEL Arcade</h1>
      <p>Runs entirely on this device — no Wi-Fi required.</p>
    </div>
    <div class="arcade-head-tools">
      <a class="arcade-standalone" href="./arcade.html" target="_blank" rel="noopener">Standalone window ↗</a>
      <span class="arcade-net" id="arcadeNet" data-online="1"><i></i><span>Offline ready</span></span>
    </div>
  </div>

  <section class="arcade-card">
    <div class="arcade-hud">
      <div class="arcade-stats">
        <div class="arcade-stat"><small>Score</small><b id="arcadeScore">0</b></div>
        <div class="arcade-stat"><small>Best</small><b id="arcadeBest">${best || 0}</b></div>
        <div class="arcade-stat"><small>Coins</small><b id="arcadeCoins">0</b></div>
      </div>
      <div class="arcade-tools">
        <button class="arcade-icon" id="arcadePause" type="button" title="Pause (P)" aria-label="Pause">${iconPause()}</button>
        <button class="arcade-icon" id="arcadeSound" type="button" title="Toggle sound" aria-label="Toggle sound">${iconSound(true)}</button>
      </div>
    </div>

    <div class="arcade-screen" id="arcadeScreen">
      <canvas id="arcadeCanvas" width="${W}" height="${H}" aria-label="PIXEL Runner: jump the glitch blocks and collect play coins"></canvas>
      <div class="arcade-overlay" id="arcadeOverlay"></div>
      <div class="arcade-scan" aria-hidden="true"></div>
    </div>

    <div class="arcade-foot">
      <span><kbd>Space</kbd> / <kbd>↑</kbd> / tap to jump · <kbd>P</kbd> pause · <kbd>R</kbd> restart</span>
      <span class="arcade-speed" id="arcadeSpeed">1.0×</span>
    </div>
  </section>

  <section class="arcade-tips">
    <div class="arcade-tip"><b>One button</b><span>Jump over corrupt blocks. Hold to jump higher.</span></div>
    <div class="arcade-tip"><b>Play coins</b><span>Each ▶ coin is +15. Ride the arc over tall blocks.</span></div>
    <div class="arcade-tip"><b>Truly offline</b><span>Once the app is loaded, the game never needs a connection.</span></div>
  </section>`;
}

/* ============================================================
   GAME
   ============================================================ */
export function initArcade(root) {
  if (!root) return function () {};
  const canvas = root.querySelector('#arcadeCanvas');
  const overlay = root.querySelector('#arcadeOverlay');
  const scoreEl = root.querySelector('#arcadeScore');
  const bestEl = root.querySelector('#arcadeBest');
  const coinsEl = root.querySelector('#arcadeCoins');
  const speedEl = root.querySelector('#arcadeSpeed');
  const pauseBtn = root.querySelector('#arcadePause');
  const soundBtn = root.querySelector('#arcadeSound');
  const netEl = root.querySelector('#arcadeNet');
  if (!canvas || !overlay) return function () {};

  const ctx = canvas.getContext('2d');
  if (!ctx) return function () {};

  const css = getComputedStyle(document.documentElement);
  const accent = (css.getPropertyValue('--accent') || '#3B82F6').trim() || '#3B82F6';
  const danger = '#ff4d6d';
  const gold = '#fbbf24';

  let soundOn = readNumber(SOUND_KEY, 1) !== 0;
  let audio = null;

  function beep(freq, dur, type, gain, slide) {
    if (!soundOn) return;
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      if (!audio) audio = new AudioCtor();
      if (audio.state === 'suspended') audio.resume();
      const osc = audio.createOscillator();
      const vol = audio.createGain();
      const now = audio.currentTime;
      osc.type = type || 'square';
      osc.frequency.setValueAtTime(freq, now);
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slide), now + dur);
      vol.gain.setValueAtTime(gain || 0.04, now);
      vol.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(vol);
      vol.connect(audio.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch (error) { /* audio unavailable */ }
  }

  /* ---------- world state ---------- */
  const state = {
    phase: 'ready',
    score: 0,
    coins: 0,
    best: readNumber(BEST_KEY, 0),
    distance: 0,
    speed: 360,
    scroll: 0,
    time: 0,
    shake: 0,
    flash: 0
  };

  const player = {
    x: 148,
    y: GROUND - 48,
    w: 44,
    h: 48,
    vy: 0,
    onGround: true,
    runT: 0,
    blink: 0,
    coyote: 0,
    buffer: 0,
    jumping: false
  };

  const obstacles = [];
  const coins = [];
  const particles = [];
  const stars = [];
  const far = [];
  const near = [];

  const GRAVITY = 2600;
  const JUMP_V = -830;

  function seedScenery() {
    const rnd = mulberry32(1337);
    for (let i = 0; i < 54; i++) {
      stars.push({
        x: rnd() * W,
        y: rnd() * (GROUND - 70),
        s: rnd() > 0.82 ? 3 : 2,
        a: 0.25 + rnd() * 0.6,
        tw: rnd() * 6
      });
    }
    let x = 0;
    while (x < W * 2) {
      const w = 34 + Math.floor(rnd() * 52);
      far.push({ x, w, h: 46 + Math.floor(rnd() * 120) });
      x += w + 8 + Math.floor(rnd() * 14);
    }
    x = 0;
    while (x < W * 2) {
      const w = 52 + Math.floor(rnd() * 74);
      near.push({ x, w, h: 34 + Math.floor(rnd() * 86) });
      x += w + 20 + Math.floor(rnd() * 30);
    }
  }

  let nextSpawnAt = 0;
  function resetWorld() {
    obstacles.length = 0;
    coins.length = 0;
    particles.length = 0;
    state.score = 0;
    state.coins = 0;
    state.distance = 0;
    state.speed = 360;
    state.scroll = 0;
    state.time = 0;
    state.shake = 0;
    state.flash = 0;
    player.y = GROUND - player.h;
    player.vy = 0;
    player.onGround = true;
    player.coyote = 0;
    player.buffer = 0;
    player.jumping = false;
    nextSpawnAt = 520;
    syncHud(true);
  }

  function spawnObstacle() {
    const tall = Math.random() < 0.28;
    const w = tall ? 30 : 26 + Math.round(Math.random() * 16);
    const h = tall ? 74 + Math.round(Math.random() * 18) : 38 + Math.round(Math.random() * 28);
    obstacles.push({ x: W + 60, w, h, seed: Math.random() * 1000 });

    if (Math.random() < 0.55) {
      const count = Math.random() < 0.4 ? 3 : 2;
      const startX = W + 60 + w + 80;
      const apex = 118 + Math.random() * 26;
      for (let i = 0; i < count; i++) {
        coins.push({
          x: startX + i * 44,
          baseY: GROUND - apex - Math.sin((i / Math.max(1, count - 1)) * Math.PI) * 26,
          y: 0,
          taken: false,
          spin: Math.random() * 6
        });
      }
    }
  }

  function syncHud(force) {
    if (scoreEl) scoreEl.textContent = String(state.score);
    if (coinsEl) coinsEl.textContent = String(state.coins);
    if (bestEl) bestEl.textContent = String(state.best);
    if (speedEl) speedEl.textContent = (state.speed / 360).toFixed(1) + '×';
    if (force) { /* no-op */ }
  }

  function overlayHTML(kind) {
    if (kind === 'ready') {
      return `<div class="arcade-panel">
        <span class="arcade-kicker">Offline mini game</span>
        <h2>PIXEL RUNNER</h2>
        <p>Jump the glitch blocks, grab the play coins, and keep the stream alive.</p>
        <button class="btn-primary arcade-cta" id="arcadeStart" type="button">▶ Start run</button>
        <small>Press <kbd>Space</kbd> or tap the screen to jump</small>
      </div>`;
    }
    if (kind === 'paused') {
      return `<div class="arcade-panel">
        <span class="arcade-kicker">Paused</span>
        <h2>TAKE A BREATH</h2>
        <p>Your run is safe. Jump back in whenever you're ready.</p>
        <button class="btn-primary arcade-cta" id="arcadeResume" type="button">Resume</button>
        <button class="btn-secondary arcade-cta" id="arcadeQuit" type="button">Back to start</button>
      </div>`;
    }
    const isBest = state.score > 0 && state.score >= state.best;
    return `<div class="arcade-panel">
      <span class="arcade-kicker">${isBest ? 'New personal best' : 'Run over'}</span>
      <h2>${state.score}</h2>
      <p>${state.coins} play coin${state.coins === 1 ? '' : 's'} · best ${state.best}${isBest ? ' — nice one!' : ''}</p>
      <button class="btn-primary arcade-cta" id="arcadeRestart" type="button">↻ Run again</button>
      <small>Press <kbd>Space</kbd> or <kbd>R</kbd> to restart</small>
    </div>`;
  }

  function setPhase(kind) {
    state.phase = kind;
    overlay.dataset.phase = kind;
    overlay.innerHTML = kind === 'playing' ? '' : overlayHTML(kind);
    overlay.classList.toggle('is-hidden', kind === 'playing');
    if (pauseBtn) {
      pauseBtn.setAttribute('aria-label', kind === 'paused' ? 'Resume' : 'Pause');
      pauseBtn.innerHTML = kind === 'paused'
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>'
        : iconPause();
    }
  }

  function startRun() {
    resetWorld();
    setPhase('playing');
    beep(520, 0.08, 'square', 0.04, 760);
  }

  function togglePause() {
    if (state.phase === 'playing') setPhase('paused');
    else if (state.phase === 'paused') setPhase('playing');
  }

  function die() {
    if (state.phase !== 'playing') return;
    state.shake = 1;
    state.flash = 1;
    burst(player.x + player.w / 2, player.y + player.h / 2, 22, danger);
    beep(220, 0.18, 'sawtooth', 0.05, 70);
    if (state.score > state.best) {
      state.best = state.score;
      writeValue(BEST_KEY, state.best);
    }
    setPhase('over');
    syncHud(true);
  }

  function burst(x, y, count, color) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 220;
      particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 60,
        life: 0.45 + Math.random() * 0.5,
        max: 0.95,
        size: 2 + Math.random() * 4,
        color
      });
    }
  }

  function jump() {
    if (state.phase === 'ready') { startRun(); return; }
    if (state.phase === 'over') { startRun(); return; }
    if (state.phase === 'paused') return;
    if (player.onGround || player.coyote > 0) {
      player.vy = JUMP_V;
      player.onGround = false;
      player.jumping = true;
      player.coyote = 0;
      player.buffer = 0;
      beep(420, 0.09, 'square', 0.035, 700);
      burst(player.x + player.w / 2, GROUND, 6, accent);
    } else {
      player.buffer = 0.13;
    }
  }

  function playerBox() {
    return { x: player.x + 7, y: player.y + 6, w: player.w - 14, h: player.h - 10 };
  }

  function overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  /* ---------- simulation ---------- */
  function update(dt) {
    state.time += dt;

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 900 * dt;
      p.vx *= 0.985;
    }

    if (state.phase !== 'playing') {
      state.shake = Math.max(0, state.shake - dt * 2);
      state.flash = Math.max(0, state.flash - dt * 3);
      return;
    }

    state.distance += state.speed * dt;
    state.scroll += state.speed * dt;
    state.speed = 360 + Math.min(340, state.distance * 0.032);
    state.score = Math.floor(state.distance / 24) + state.coins * 15;

    if (player.coyote > 0) player.coyote -= dt;
    if (player.buffer > 0) {
      player.buffer -= dt;
      if (player.onGround || player.coyote > 0) jump();
    }

    const gravity = player.vy < 0 && player.hold ? GRAVITY * 0.58 : GRAVITY;
    player.vy += gravity * dt;
    player.y += player.vy * dt;
    player.runT += dt * (state.speed / 60);

    if (player.y >= GROUND - player.h) {
      if (!player.onGround && player.vy > 300) {
        burst(player.x + player.w / 2, GROUND, 5, '#9aa4b8');
        beep(160, 0.06, 'square', 0.02, 110);
      }
      player.y = GROUND - player.h;
      player.vy = 0;
      player.onGround = true;
      player.jumping = false;
      player.coyote = 0.09;
    } else {
      player.onGround = false;
      if (!player.jumping) player.coyote = Math.max(0, player.coyote - dt);
    }

    player.blink += dt;
    if (player.blink > 3.2) player.blink = 0;

    nextSpawnAt -= state.speed * dt;
    if (nextSpawnAt <= 0) {
      spawnObstacle();
      const minGap = Math.max(0.56, 0.92 - state.score / 2600);
      nextSpawnAt = state.speed * (minGap + Math.random() * 0.38);
    }

    const box = playerBox();
    for (let i = obstacles.length - 1; i >= 0; i--) {
      const o = obstacles[i];
      o.x -= state.speed * dt;
      if (o.x + o.w < -40) { obstacles.splice(i, 1); continue; }
      if (overlaps(box, { x: o.x + 3, y: GROUND - o.h + 3, w: o.w - 6, h: o.h - 3 })) {
        die();
        return;
      }
    }

    for (let i = coins.length - 1; i >= 0; i--) {
      const c = coins[i];
      c.x -= state.speed * dt;
      c.spin += dt * 5;
      c.y = c.baseY + Math.sin(state.time * 3 + c.spin) * 3;
      if (c.x < -40) { coins.splice(i, 1); continue; }
      if (overlaps(box, { x: c.x - 12, y: c.y - 14, w: 26, h: 28 })) {
        coins.splice(i, 1);
        state.coins += 1;
        beep(880, 0.07, 'square', 0.035, 1320);
        burst(c.x, c.y, 8, gold);
      }
    }

    state.shake = Math.max(0, state.shake - dt * 2);
    state.flash = Math.max(0, state.flash - dt * 3);
    syncHud(false);
  }

  /* ---------- drawing ---------- */
  function px(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function drawStars() {
    for (const s of stars) {
      const tw = 0.65 + Math.sin(state.time * 2 + s.tw) * 0.35;
      ctx.globalAlpha = s.a * tw;
      px(s.x, s.y, s.s, s.s, '#cfe3ff');
    }
    ctx.globalAlpha = 1;
  }

  function drawLayer(layer, speedFactor, baseY, color, scroll) {
    const offset = (scroll * speedFactor) % (W * 2);
    for (const b of layer) {
      let x = b.x - offset;
      if (x + b.w < 0) x += W * 2;
      if (x > W) continue;
      px(x, baseY - b.h, b.w, b.h, color);
      /* lit windows */
      ctx.globalAlpha = 0.5;
      for (let wy = baseY - b.h + 10; wy < baseY - 10; wy += 16) {
        for (let wx = x + 8; wx < x + b.w - 8; wx += 16) {
          if ((wx + wy) % 32 === 0) px(wx, wy, 5, 7, accent);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawSky() {
    const sky = ctx.createLinearGradient(0, 0, 0, GROUND);
    sky.addColorStop(0, '#070b16');
    sky.addColorStop(0.6, '#0a1020');
    sky.addColorStop(1, '#0d1426');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, GROUND);
    drawStars();
    drawLayer(far, 0.22, GROUND - 4, '#111a2e', state.scroll);
    drawLayer(near, 0.5, GROUND, '#0c1322', state.scroll);
  }

  function drawGround() {
    px(0, GROUND, W, H - GROUND, '#080c15');
    px(0, GROUND, W, 3, accent);
    ctx.globalAlpha = 0.35;
    px(0, GROUND + 3, W, 1, accent);
    ctx.globalAlpha = 1;

    const dash = 46;
    const off = state.scroll % dash;
    ctx.globalAlpha = 0.22;
    for (let x = -dash; x < W + dash; x += dash) {
      px(x - off, GROUND + 18, 22, 3, '#7c93b8');
      px(x - off + 12, GROUND + 38, 12, 2, '#54658a');
    }
    ctx.globalAlpha = 1;
  }

  function drawPlayer() {
    const p = player;
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    const airborne = !p.onGround;
    const legPhase = Math.sin(p.runT * 14);
    const legLift = airborne ? 4 : Math.abs(legPhase) * 5;

    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(x + p.w / 2, GROUND + 4, p.w * 0.46, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    /* antenna */
    px(x + 19, y - 12, 3, 12, accent);
    px(x + 22, y - 12, 3, 12, accent);
    px(x + 12, y - 16, 10, 4, accent);
    px(x + 26, y - 16, 8, 4, accent);

    /* legs */
    px(x + 9, y + p.h - 10, 8, 10 + legLift, '#0e1626');
    px(x + 27, y + p.h - 10, 8, 10 - legLift * 0.6, '#0e1626');
    px(x + 7, y + p.h + legLift, 11, 4, accent);
    px(x + 26, y + p.h - legLift * 0.6, 11, 4, accent);

    /* body */
    px(x + 2, y + 6, p.w - 4, p.h - 12, '#121b2e');
    px(x + 2, y + 6, p.w - 4, 3, accent);
    px(x + 2, y + p.h - 9, p.w - 4, 3, accent);
    px(x + 2, y + 6, 3, p.h - 12, accent);
    px(x + p.w - 5, y + 6, 3, p.h - 12, accent);

    /* screen */
    px(x + 8, y + 12, p.w - 16, 24, '#05080f');
    const blink = p.blink > 3.05 && p.blink < 3.18;
    if (!blink) {
      const eyeH = airborne ? 5 : 7;
      px(x + 14, y + 20, 6, eyeH, accent);
      px(x + 25, y + 20, 6, eyeH, accent);
    }
    px(x + 18, y + 30, 9, 3, airborne ? danger : '#4b5b78');

    /* control strip */
    px(x + 30, y + p.h - 16, 5, 5, gold);
  }

  function drawObstacles() {
    for (const o of obstacles) {
      const baseY = GROUND - o.h;
      const x = Math.round(o.x);
      const cell = 10;
      for (let row = 0; row * cell < o.h; row++) {
        for (let col = 0; col * cell < o.w; col++) {
          const jitter = ((row * 7 + col * 13 + Math.floor(o.seed)) % 5) - 2;
          const shade = (row + col) % 3 === 0 ? '#5c0f21' : (row % 2 ? '#3a0a16' : '#280612');
          px(x + col * cell + jitter, baseY + row * cell, cell - 1, cell - 1, shade);
          if ((row * 3 + col) % 7 === 0) {
            px(x + col * cell + 2, baseY + row * cell + 2, 3, 3, danger);
          }
        }
      }
      /* warning cap */
      px(x + 2, baseY - 5, o.w - 4, 4, danger);
      px(x + Math.round(o.w / 2) - 2, baseY - 10, 4, 4, danger);
    }
  }

  function drawCoins() {
    for (const c of coins) {
      const scale = Math.max(0.25, Math.abs(Math.cos(c.spin)));
      const size = 18;
      ctx.save();
      ctx.translate(Math.round(c.x), Math.round(c.y));
      ctx.scale(scale, 1);
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = gold;
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = gold;
      ctx.beginPath();
      ctx.moveTo(-5, -11);
      ctx.lineTo(11, 0);
      ctx.lineTo(-5, 11);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.globalAlpha = 0.9;
      px(c.x - 2, c.y - size, 3, 3, '#fff7d6');
      ctx.globalAlpha = 1;
    }
  }

  function drawParticles() {
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      px(p.x, p.y, p.size, p.size, p.color);
    }
    ctx.globalAlpha = 1;
  }

  function draw() {
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);

    ctx.save();
    if (state.shake > 0) {
      const mag = state.shake * 7;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    drawSky();
    drawGround();
    drawCoins();
    drawObstacles();
    drawParticles();
    drawPlayer();

    if (state.flash > 0) {
      ctx.globalAlpha = state.flash * 0.4;
      ctx.fillStyle = danger;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    /* soft top/bottom falloff */
    const vig = ctx.createLinearGradient(0, 0, 0, H);
    vig.addColorStop(0, 'rgba(4,7,14,.45)');
    vig.addColorStop(0.35, 'rgba(4,7,14,0)');
    vig.addColorStop(0.8, 'rgba(4,7,14,0)');
    vig.addColorStop(1, 'rgba(4,7,14,.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  }

  /* ---------- loop ---------- */
  let raf = 0;
  let last = 0;
  let disposed = false;

  function frame(ts) {
    if (disposed) return;
    if (!canvas.isConnected) { dispose(); return; }
    if (!last) last = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - last) / 1000));
    last = ts;
    update(dt);
    draw();
    raf = requestAnimationFrame(frame);
  }

  function onKeyDown(event) {
    if (!canvas.isConnected) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const key = event.key;
    if (key === ' ' || key === 'Spacebar' || key === 'ArrowUp' || key === 'w' || key === 'W' || key === 'Enter') {
      event.preventDefault();
      if (key === 'Enter' && state.phase === 'playing') return;
      jump();
      if (key === ' ') player.hold = true;
    } else if (key === 'p' || key === 'P' || key === 'Escape') {
      if (state.phase === 'playing' || state.phase === 'paused') {
        event.preventDefault();
        togglePause();
      }
    } else if (key === 'r' || key === 'R') {
      if (state.phase !== 'ready') {
        event.preventDefault();
        startRun();
      }
    } else if (key === 'm' || key === 'M') {
      toggleSound();
    }
  }

  function onKeyUp(event) {
    if (event.key === ' ' || event.key === 'Spacebar' || event.key === 'ArrowUp' || event.key === 'w' || event.key === 'W') {
      player.hold = false;
    }
  }

  function onScreenDown(event) {
    if (event.target.closest('button')) return;
    if (state.phase === 'paused') return;
    event.preventDefault();
    jump();
    player.hold = true;
    beepResume();
  }

  function beepResume() {
    try { if (audio && audio.state === 'suspended') audio.resume(); } catch (error) { /* noop */ }
  }

  function onScreenUp() { player.hold = false; }

  function toggleSound() {
    soundOn = !soundOn;
    writeValue(SOUND_KEY, soundOn ? 1 : 0);
    if (soundBtn) soundBtn.innerHTML = iconSound(soundOn);
    if (soundOn) beep(660, 0.06, 'square', 0.03, 880);
  }

  function onVisibility() {
    if (document.hidden && state.phase === 'playing') setPhase('paused');
  }

  function onOnlineChange() {
    if (!netEl) return;
    const online = navigator.onLine;
    netEl.dataset.online = online ? '1' : '0';
    netEl.querySelector('span').textContent = online ? 'Offline ready' : 'Playing offline';
  }

  /* ---------- wiring ---------- */
  if (soundBtn) soundBtn.innerHTML = iconSound(soundOn);
  if (soundBtn) soundBtn.addEventListener('click', toggleSound);
  if (pauseBtn) pauseBtn.addEventListener('click', togglePause);

  overlay.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.id === 'arcadeStart' || button.id === 'arcadeRestart') startRun();
    else if (button.id === 'arcadeResume') setPhase('playing');
    else if (button.id === 'arcadeQuit') startRun();
  });

  canvas.addEventListener('pointerdown', onScreenDown);
  window.addEventListener('pointerup', onScreenUp);
  window.addEventListener('pointercancel', onScreenUp);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnlineChange);
  window.addEventListener('offline', onOnlineChange);

  seedScenery();
  resetWorld();
  setPhase('ready');
  onOnlineChange();
  draw();
  raf = requestAnimationFrame(frame);

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('keyup', onKeyUp);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pointerup', onScreenUp);
    window.removeEventListener('pointercancel', onScreenUp);
    window.removeEventListener('online', onOnlineChange);
    window.removeEventListener('offline', onOnlineChange);
    try { if (audio) audio.close(); } catch (error) { /* noop */ }
    if (window.PIXELArcade && window.PIXELArcade.dispose === dispose) window.PIXELArcade = null;
  }

  window.PIXELArcade = { dispose };
  return dispose;
}
