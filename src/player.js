import { io } from 'socket.io-client';
import { createStepDetector } from './step-detector.js';
import QRCode from 'qrcode';
import { Html5Qrcode } from 'html5-qrcode';
import './theme.css';
import './player.css';

const $ = (id) => document.getElementById(id);

// A random id remembered by this phone, so a reload or screen unlock
// brings the player back as the same person instead of a duplicate.
function getPlayerId() {
  let id = localStorage.getItem('hs:id');
  if (!id) {
    id = crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('hs:id', id);
  }
  return id;
}
const playerId = getPlayerId();
let nickname = localStorage.getItem('hs:name');
let mode = nickname ? 'connecting' : 'form';
let leftOut = false; // the last game started without us // form | connecting | joined | waiting-next

const socket = io();

// ---------- joining ----------

function join(name) {
  $('join-btn').disabled = true;
  socket.emit('player:join', { playerId, name }, (res) => {
    $('join-btn').disabled = false;
    if (res.code === 'in_progress') {
      // Remember the name so we can join the next game automatically.
      nickname = name;
      localStorage.setItem('hs:name', name);
      mode = 'waiting-next';
    } else if (!res.ok) {
      mode = 'form'; // e.g. nickname taken or game full
      $('join-error').textContent = res.error;
    } else {
      nickname = name;
      localStorage.setItem('hs:name', name);
      mode = 'joined';
      reportMotionReady(true);
      $('join-error').textContent = '';
    }
    render();
  });
}

$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('name').value.trim();
  if (!name) return;
  requestMotionPermission(); // iPhones only allow this from a tap
  join(name);
});

$('rename').addEventListener('click', () => {
  mode = 'form';
  render();
  $('name').focus();
  $('name').select();
});

socket.on('connect', () => {
  $('connection').hidden = true;
  if (nickname && mode !== 'form') join(nickname);
});
socket.on('disconnect', () => {
  $('connection').hidden = false;
  $('connection').textContent = 'Connection lost, reconnecting…';
});

// ---------- game state ----------

let state = null;
let clockOffset = 0; // server clock minus our clock
let lastPhase = null;

socket.on('state', (s) => {
  // The lobby reopened while we were waiting: join this game.
  if (mode === 'waiting-next' && s.status === 'lobby' && !s.me) join(nickname);
  // The game started without us (motion check wasn't on): wait for the next one.
  if (mode === 'joined' && !s.me && s.status !== 'lobby') {
    mode = 'waiting-next';
    leftOut = true;
  }
  if (s.status === 'lobby') leftOut = false;

  // Buzz when the phase changes, so players notice without looking.
  const phaseKey = `${s.status}:${s.round}:${s.phase}`;
  if (lastPhase && phaseKey !== lastPhase && s.me) navigator.vibrate?.([200, 100, 200]);
  lastPhase = phaseKey;

  announceOthers(s);
  state = s;
  clockOffset = s.serverNow - Date.now();
  render();
});

// ---------- notices about other players ----------

const TEAM = { hider: 'Hider', seeker: 'Seeker' };
let known = null; // what we knew about each player in the previous update

/** Compare with the previous update and announce news about OTHER players. */
function announceOthers(s) {
  if (s.status !== 'playing' || !s.me) {
    known = null;
    return;
  }
  const before = known;
  known = new Map(s.players.map((p) => [p.id, { releaseAt: p.releaseAt, disqualified: p.disqualified, caught: p.caught }]));
  if (!before) return; // first update (e.g. after a reload): nothing is "news"

  for (const p of s.players) {
    const was = before.get(p.id);
    if (p.id === playerId || !was) continue;
    const who = `${p.name} (${TEAM[p.role] ?? 'player'})`;
    if (p.caught && !was.caught) {
      if (p.caughtBy !== playerId) {
        const catcher = s.players.find((x) => x.id === p.caughtBy)?.name ?? 'A seeker';
        showToast(`🎯 ${catcher} caught ${p.name}!`, 'catch');
      }
    } else if (p.disqualified && !was.disqualified) {
      showToast(`❌ ${who} is disqualified: moved while they had to stand still!`, 'bad');
    } else if (p.releaseAt && !was.releaseAt) {
      showToast(`⚡ ${who} answered correctly and can move ${s.earlyReleaseSeconds} s early!`, 'good');
    }
  }
}

function showToast(text, kind) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text; // names are never treated as HTML
  $('toasts').append(el);
  setTimeout(() => el.classList.add('leaving'), 3600);
  setTimeout(() => el.remove(), 4000);
}

// ---------- rendering ----------

const ROLE_GOAL = {
  hider: 'Stay hidden until the time runs out.',
  seeker: 'Find and catch every hider.',
};

const INSTRUCTION = {
  hider: {
    hide: 'Go hide now! Find a spot before the seekers come.',
    seek: 'Stay hidden and don\'t move! While the seekers search, answer your question below.',
  },
  seeker: {
    hide: 'Freeze where you are! While the hiders hide, answer your question below.',
    seek: 'Go and find the hiders!',
  },
};

function render() {
  const status = state?.status;
  const inGame = mode === 'joined' && state?.me && status !== 'lobby';

  $('join-view').hidden = mode !== 'form';
  $('lobby-view').hidden = !(mode === 'joined' && status === 'lobby');
  $('spectator-view').hidden = mode !== 'waiting-next';
  $('left-out').hidden = !leftOut;
  $('game-view').hidden = !(inGame && status === 'playing');
  $('result-view').hidden = !(inGame && status === 'ended');
  // Rules are for newcomers; hide them while playing to keep the screen focused.
  $('rules').hidden = $('rules-title').hidden = inGame;
  // During play, use a compact header so the question fits on screen without scrolling.
  document.body.classList.toggle('in-game', !!inGame && status === 'playing');

  if (mode === 'form') $('name').value ||= nickname ?? '';
  if (!state || mode !== 'joined') return;

  renderMotionOverlays();
  if (status === 'lobby') renderLobby();
  if (status === 'playing' && state.me) renderGame();
  if (status === 'ended' && state.me) renderResult();
}

function renderLobby() {
  const { players, minPlayers } = state;
  const ready = players.filter((p) => p.ready).length;
  const missing = minPlayers - ready;
  $('my-name').textContent = nickname;
  renderMotionCard();
  $('waiting').textContent =
    missing > 0
      ? `Waiting for ${missing} more ready player${missing === 1 ? '' : 's'}… (${ready}/${minPlayers})`
      : `${ready} players are ready. The game can start any moment!`;
  $('players').replaceChildren(
    ...players.map((p) => {
      const li = document.createElement('li');
      li.textContent = p.ready ? p.name : `⏳ ${p.name}`;
      if (p.id === playerId) li.classList.add('me');
      if (!p.ready) li.classList.add('not-ready');
      return li;
    }),
  );
}

function renderGame() {
  const { role } = state.me;
  const { phase, round, rounds } = state;
  $('role-card').className = `role-card ${role}`;
  $('role-name').textContent = role === 'hider' ? 'HIDER' : 'SEEKER';
  $('role-goal').textContent = ROLE_GOAL[role];
  $('phase-box').className = `panel phase ${phase}`;
  $('round').textContent = `Round ${round} of ${rounds}`;
  $('phase-name').textContent = phase === 'hide' ? 'HIDE' : 'SEEK';
  $('instruction').textContent = INSTRUCTION[role][phase];
  renderQuiz();
  renderCatching();
  tick();
}

const END_REASON = {
  'all-caught': 'Every hider was caught.',
  time: 'Time is up, and the hiders stayed hidden.',
  'seekers-out': 'All seekers were disqualified.',
};

function renderResult() {
  const hidersWon = state.winner === 'hiders';
  const iWon = state.winner === `${state.me.role}s`;
  $('winner').textContent = hidersWon ? 'Hiders win!' : 'Seekers win!';
  $('winner').className = `winner ${hidersWon ? 'hider' : 'seeker'}`;
  $('my-result').textContent = iWon ? 'Your team won! 🏆' : 'Good game! 👏';
  $('end-reason').textContent = END_REASON[state.endReason] ?? '';
  $('my-score').textContent = `You scored ${state.me.score} points.`;
}

// ---------- quiz: one question per waiting turn ----------

let shownQuestionId = null; // question currently on screen

function renderQuiz() {
  const q = state.question;
  const a = state.answer;
  $('score').textContent = `${state.me.score} pts`;

  // Question not answered yet
  $('quiz').hidden = !q;
  if (q && q.id !== shownQuestionId) {
    shownQuestionId = q.id;
    $('q-category').textContent = q.category;
    $('q-reward').textContent = `⚡ Answer correctly and you can start moving ${state.earlyReleaseSeconds} s early!`;
    $('q-text').textContent = q.text;
    $('q-code').hidden = !q.code;
    $('q-code').firstElementChild.textContent = q.code ?? '';
    $('q-error').textContent = '';
    $('q-choices').replaceChildren(
      ...q.choices.map((text, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'choice';
        b.textContent = text;
        b.onclick = () => submitAnswer(q.id, i);
        return b;
      }),
    );
  }
  if (!q) shownQuestionId = null;

  // Answered: show how it went and the personal countdown
  $('answer').hidden = !a;
  if (a) {
    $('a-verdict').textContent = a.correct
      ? `✅ Correct! You can move ${state.earlyReleaseSeconds} s early`
      : '❌ Not quite. You have to wait the full time.';
    $('a-verdict').className = `verdict ${a.correct ? 'good' : 'bad'}`;
    $('a-detail').textContent = a.correct
      ? `Answer: “${a.correctAnswer}”`
      : `You answered “${a.chosen}”. The right answer: “${a.correctAnswer}”.`;
    $('a-fact').textContent = `💡 ${a.fact}`;
  }
}

function submitAnswer(questionId, choice) {
  const buttons = [...$('q-choices').children];
  buttons.forEach((b) => (b.disabled = true));
  socket.emit('quiz:answer', { questionId, choice }, (res) => {
    if (!res.ok) {
      $('q-error').textContent = res.error;
      buttons.forEach((b) => (b.disabled = false));
      return;
    }
    navigator.vibrate?.(res.correct ? 60 : [60, 60, 60]);
  });
}

// ---------- countdowns ----------

const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const secondsUntil = (t) => Math.max(0, Math.ceil((t - (Date.now() + clockOffset)) / 1000));
let buzzedRelease = null; // so the "GO!" buzz happens once per release

// Runs locally between updates, corrected by the server's clock.
function tick() {
  if (state?.status !== 'playing') return;
  const left = secondsUntil(state.phaseEndsAt);
  $('timer').textContent = fmt(left);
  $('timer').classList.toggle('urgent', left <= 10);

  // Personal countdown for a player who has answered this turn's question.
  const a = state.answer;
  if (!a || !state.me) return;
  const until = a.correct ? state.me.releaseAt : state.phaseEndsAt;
  const myLeft = secondsUntil(until);
  const free = a.correct && myLeft === 0;
  $('release').classList.toggle('free', free);
  $('release-label').textContent = free ? '🏃 GO! You can move now!' : 'You can move in';
  $('release-timer').textContent = free ? '' : fmt(myLeft);
  if (free && buzzedRelease !== state.me.releaseAt) {
    buzzedRelease = state.me.releaseAt;
    navigator.vibrate?.([300, 100, 300]);
  }
}
setInterval(tick, 250);

// ---------- motion check: waiting players must stand still ----------

const detectWalking = createStepDetector();
const needsMotionPermission = typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function';
let motionPermission = needsMotionPermission ? 'unknown' : 'granted';
let motionWorks = false; // true once the phone actually delivers sensor data
let lastWarnings = null; // to notice the moment a warning arrives
let warningTimer = null;

async function requestMotionPermission() {
  if (!needsMotionPermission || motionPermission === 'granted') return;
  try {
    motionPermission = await DeviceMotionEvent.requestPermission();
  } catch {
    motionPermission = 'denied';
  }
  updateMotionStatus();
  render();
}
$('motion-enable').addEventListener('click', requestMotionPermission);

/** Same rule as the server: waiting, not disqualified, and not yet released early. */
function mustStayStill() {
  const me = state?.me;
  if (state?.status !== 'playing' || !me?.waiting || me.disqualified) return false;
  return !(me.releaseAt && Date.now() + clockOffset >= me.releaseAt);
}

let lastReport = 0;
window.addEventListener('devicemotion', (e) => {
  const a = e.accelerationIncludingGravity;
  if (!a || a.x === null) return;
  if (!motionWorks) {
    motionWorks = true;
    reportMotionReady();
    render();
  }
  if (!detectWalking(a.x, a.y, a.z, e.timeStamp) || !mustStayStill()) return;
  if (Date.now() - lastReport < 1000) return;
  lastReport = Date.now();
  // The server decides: forgive, warn, or disqualify.
  socket.emit('motion:walking', (res) => {
    if (res?.action === 'warning') navigator.vibrate?.([400, 150, 400]);
    if (res?.action === 'disqualified') navigator.vibrate?.([1000]);
  });
});

function updateMotionStatus() {
  const still = mustStayStill();
  const me = state?.me;
  $('motion-enable').hidden = !(still && needsMotionPermission && motionPermission !== 'granted');
  let text = '';
  if (still) {
    text = motionWorks ? '🧍 Stand still: motion check is on' : '🧍 Stand still';
    if (me.warnings > 0) text += ' · ⚠️ 1 warning: next move = disqualified';
  }
  $('motion-status').textContent = text;
  $('motion-status').classList.toggle('warned', still && me.warnings > 0);
}

function renderMotionOverlays() {
  const me = state?.me;
  const playing = state?.status === 'playing' && mode === 'joined';
  $('dq-overlay').hidden = !(playing && me?.disqualified);
  $('caught-overlay').hidden = !(playing && me?.caught);
  if (me?.caught) {
    const catcher = state.players.find((p) => p.id === me.caughtBy)?.name ?? 'a seeker';
    $('caught-by').textContent = `${catcher} found you.`;
  }

  // A new warning: show it for 3 seconds, then let the player get back to the game.
  const warnings = me?.warnings ?? 0;
  if (lastWarnings !== null && warnings > lastWarnings && !me.disqualified) {
    $('warning-overlay').hidden = false;
    clearTimeout(warningTimer);
    warningTimer = setTimeout(() => ($('warning-overlay').hidden = true), 3000);
  }
  if (!playing || me?.disqualified) $('warning-overlay').hidden = true;
  lastWarnings = warnings;
}

// ---------- motion check required to play ----------

let motionReported = null;
function reportMotionReady(force = false) {
  if (mode !== 'joined') return;
  if (!force && motionReported === motionWorks) return;
  motionReported = motionWorks;
  socket.emit('motion:ready', motionWorks);
}

// Laptops never deliver sensor data; after a moment we can say so.
let motionCheckedLongEnough = false;
setTimeout(() => {
  motionCheckedLongEnough = true;
  render();
}, 2500);

function renderMotionCard() {
  const required = state?.requireMotion;
  let text;
  let allow = false;
  if (motionWorks) {
    text = '✅ Motion check is on. You\'re ready to play!';
  } else if (!required) {
    text = '🧪 Test mode: the motion check isn\'t required.';
  } else if (needsMotionPermission && motionPermission === 'denied') {
    text = '❌ Motion access was blocked. Close this tab, scan the QR code again and tap “Allow”.';
  } else if (needsMotionPermission && motionPermission !== 'granted') {
    text = '📱 To play, allow motion access. It checks you stand still when you have to.';
    allow = true;
  } else if (motionCheckedLongEnough) {
    text = '❌ This device has no motion sensor. Please play on a phone.';
  } else {
    text = 'Checking your motion sensor…';
  }
  $('motion-card-text').textContent = text;
  $('motion-allow').hidden = !allow;
  $('motion-card').className = `motion-card ${motionWorks || !required ? 'ok' : 'needed'}`;
}
$('motion-allow').addEventListener('click', requestMotionPermission);

setInterval(updateMotionStatus, 250);

// ---------- catching ----------

/** Seekers may catch whenever they may move: during SEEK, or after their early "GO!" in HIDE. */
function canCatchNow() {
  const me = state?.me;
  if (state?.status !== 'playing' || me?.role !== 'seeker' || me.disqualified) return false;
  if (state.phase === 'seek') return true;
  return !!(me.releaseAt && Date.now() + clockOffset >= me.releaseAt);
}

let drawnCode = null;
function renderCatching() {
  const me = state?.me;
  const playing = state?.status === 'playing' && mode === 'joined';

  // Hider: their own code, to show when found.
  const showMyCode = playing && me?.role === 'hider' && !me.caught && !me.disqualified && !!me.catchCode;
  $('my-code').hidden = !showMyCode;
  if (showMyCode && drawnCode !== me.catchCode) {
    drawnCode = me.catchCode;
    $('code-text').textContent = me.catchCode;
    QRCode.toCanvas($('code-qr'), me.catchCode, { width: 220, margin: 2 });
  }

  // Seeker: scanner + manual code entry, only while allowed to move.
  const catching = playing && canCatchNow();
  if ($('catcher').hidden === catching) {
    $('catcher').hidden = !catching;
    if (catching) navigator.vibrate?.(200);
    else stopScanner();
  }
}
setInterval(renderCatching, 500); // the early "GO!" happens between server updates

$('show-code').addEventListener('click', () => {
  $('code-box').hidden = false;
  $('show-code').hidden = true;
  $('my-code').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('hide-code').addEventListener('click', () => {
  $('code-box').hidden = true;
  $('show-code').hidden = false;
});

function tryCatch(code) {
  const msg = $('catch-msg');
  socket.emit('catch', code, (res) => {
    msg.className = `catch-msg ${res.ok ? 'good' : 'bad'}`;
    msg.textContent = res.ok ? `🎯 You caught ${res.name}! +${res.points} points` : res.error;
    navigator.vibrate?.(res.ok ? [100, 50, 100, 50, 300] : [60, 60, 60]);
  });
}

let scanner = null;
async function stopScanner() {
  const s = scanner;
  scanner = null;
  $('scan').textContent = '📷 Scan hider';
  if (!s) return;
  try {
    await s.stop();
    s.clear();
  } catch {
    /* already stopped */
  }
}

$('scan').addEventListener('click', async () => {
  if (scanner) return stopScanner();
  $('catch-msg').textContent = '';
  scanner = new Html5Qrcode('reader');
  $('scan').textContent = 'Stop scanning';
  try {
    await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: 220 }, (text) => {
      stopScanner();
      tryCatch(text);
    });
  } catch (err) {
    scanner = null;
    $('scan').textContent = '📷 Scan hider';
    $('catch-msg').className = 'catch-msg bad';
    $('catch-msg').textContent = 'Can’t open the camera. Allow camera access, or type the code instead.';
  }
});

$('code-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('code-input').value.trim();
  if (!code) return;
  tryCatch(code);
  $('code-input').value = '';
});

render();
