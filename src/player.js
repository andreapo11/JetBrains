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
    id =
      crypto.randomUUID?.() ??
      Math.random().toString(36).slice(2) + Date.now().toString(36);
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
      keepAwake();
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
let keepMoving = false; // released early and carried on moving into this phase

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
  if (lastPhase && phaseKey !== lastPhase && s.me) {
    // Released early and the new phase is your team's move: you just keep going,
    // with no second transition and the clock running straight through.
    keepMoving =
      s.status === 'playing' &&
      state?.status === 'playing' &&
      state.me?.waiting &&
      !mustStayStill() &&
      actionFor(s.me.role, s.phase) === MOVES[s.me.role];
    if (!keepMoving) navigator.vibrate?.([200, 100, 200]);
    if (s.status === 'playing' && mode === 'joined' && !keepMoving) {
      // The game just started: first reveal your team, then the first phase.
      if (lastPhase.startsWith('lobby')) playRoleReveal(s);
      else playShift(s);
    }
  }
  lastPhase = phaseKey;

  // A right answer just came in: the clock jumps down by however much was cut.
  const samePhase =
    state && phaseKey === `${state.status}:${state.round}:${state.phase}`;
  if (
    samePhase &&
    s.answer?.correct &&
    !state.answer?.correct &&
    s.me?.releaseAt
  ) {
    const before = state.me?.releaseAt ?? state.phaseEndsAt;
    showTimeCut(Math.round((before - s.me.releaseAt) / 1000));
  }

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
  known = new Map(
    s.players.map((p) => [
      p.id,
      {
        releaseAt: p.releaseAt,
        disqualified: p.disqualified,
        caught: p.caught,
      },
    ]),
  );
  if (!before) return; // first update (e.g. after a reload): nothing is "news"

  for (const p of s.players) {
    const was = before.get(p.id);
    if (p.id === playerId || !was) continue;
    const who = `${p.name} (${TEAM[p.role] ?? 'player'})`;
    if (p.caught && !was.caught) {
      if (p.caughtBy !== playerId) {
        const catcher =
          s.players.find((x) => x.id === p.caughtBy)?.name ?? 'A seeker';
        showToast(`🎯 ${catcher} caught ${p.name}!`, 'catch');
      }
    } else if (p.disqualified && !was.disqualified) {
      showToast(
        `❌ ${who} is disqualified: moved while they had to stand still!`,
        'bad',
      );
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

const TEAM_NAME = { hider: 'Hider', seeker: 'Seeker' };
const kodeeSrc = (name) => `/kodee/kodee-${name}.png`;

// What YOU do right now. A hider only ever sees Hide/Freeze, a seeker only Seek/Freeze.
// `word` is the big word on the game screen, `shift` the word in the 1 s transition.
const ACTION = {
  hide: { word: 'Hide.', shift: 'Hide.' },
  seek: { word: 'Found someone?', shift: 'Seek.' },
  freeze: { word: 'Freeze.', shift: 'Freeze.' },
  wait: { word: 'Freeze.', shift: 'Freeze.' }, // answered: the timer says when you can go
};
const MOVES = { hider: 'hide', seeker: 'seek' };

/** My action at the start of a phase: my team moves, or I freeze. */
const actionFor = (role, phase) =>
  MOVES[role] === phase ? MOVES[role] : 'freeze';

/** My action right now, including an early release and an answered question. */
function myAction() {
  const role = state.me.role;
  if (!mustStayStill()) return MOVES[role];
  return state.answer ? 'wait' : 'freeze';
}

const ROLE_GOAL = {
  hider: 'Stay hidden until the time runs out.',
  seeker: 'Find and catch every hider.',
};

/**
 * Game start, Among Us style: a dark screen tells you your team and shows
 * your teammates' Kodees, then the first phase rolls in.
 */
function playRoleReveal(s) {
  const { role, id } = s.me;
  const el = $('reveal');
  el.style.setProperty('--team', `var(--${role})`);
  $('reveal-word').textContent = `${TEAM_NAME[role]}.`;
  $('reveal-goal').textContent = ROLE_GOAL[role];

  // Your teammates, with you in the middle.
  const mates = s.players.filter((p) => p.role === role && p.id !== id);
  const me = s.players.find((p) => p.id === id);
  const row = [...mates];
  row.splice(Math.floor(mates.length / 2), 0, me);
  $('reveal-team').replaceChildren(
    ...row.map((p, i) => {
      const fig = document.createElement('figure');
      if (p.id === id) fig.className = 'mine';
      fig.style.animationDelay = `${0.9 + i * 0.12}s`;
      const img = document.createElement('img');
      img.src = kodeeSrc(p.kodee);
      img.alt = '';
      const name = document.createElement('figcaption');
      name.textContent = p.id === id ? 'You' : p.name; // never treated as HTML
      fig.append(img, name);
      return fig;
    }),
  );

  el.className = 'reveal';
  el.hidden = false;
  void el.offsetWidth; // restart the animations
  el.classList.add('in');
  navigator.vibrate?.([500]);
  clearTimeout(playRoleReveal.t1);
  clearTimeout(playRoleReveal.t2);
  playRoleReveal.t1 = setTimeout(() => (el.className = 'reveal out'), 3800);
  playRoleReveal.t2 = setTimeout(() => {
    el.hidden = true;
    playShift(state);
  }, 4250);
}

/** The phase change: a quick (1 s) frosted screen with your word; the clock starts as it ends. */
function playShift(s) {
  const role = s.me?.role;
  if (!role) return;
  const startsAt = s.phaseStartsAt - clockOffset; // in our clock
  flashWord(
    ACTION[actionFor(role, s.phase)].shift,
    role,
    Math.max(800, startsAt - Date.now()),
  );
}

/** The 1 s frosted transition with one word, in your team's colour. */
function flashWord(word, role, showFor = 1000) {
  const el = $('shift');
  el.style.setProperty('--team', `var(--${role})`);
  $('shift-word').textContent = word;
  el.className = 'shift';
  el.hidden = false;
  void el.offsetWidth; // restart the animations
  el.classList.add('in');
  clearTimeout(flashWord.t1);
  clearTimeout(flashWord.t2);
  flashWord.t1 = setTimeout(() => (el.className = 'shift out'), showFor - 300);
  flashWord.t2 = setTimeout(() => (el.hidden = true), showFor);
}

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
  $('rules').hidden = !!inGame;
  document.body.classList.toggle('in-game', !!inGame && status === 'playing');
  $('bar-game').hidden = !(inGame && status === 'playing');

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
  setSrc($('lobby-kodee'), kodeeSrc(state.me?.kodee ?? 'welcoming'));
  renderMotionCard();
  $('waiting').textContent =
    missing > 0
      ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'} (${ready} of ${minPlayers} ready)`
      : `${ready} players ready. Starting any moment!`;
  $('players').replaceChildren(
    ...players.map((p) => {
      const li = document.createElement('li');
      const img = document.createElement('img');
      img.src = kodeeSrc(p.kodee);
      img.alt = '';
      li.append(img, p.name); // names are never treated as HTML
      if (p.id === playerId) li.classList.add('me');
      if (!p.ready) li.classList.add('not-ready');
      return li;
    }),
  );
}

/** Only touch src when it changes, so images don't flicker on every update. */
function setSrc(img, src) {
  if (img.getAttribute('src') !== src) img.src = src;
}

function renderGame() {
  const { role, kodee } = state.me;
  // One colour for my team, used everywhere on my phone.
  document.body.style.setProperty('--team', `var(--${role})`);
  $('role-chip').textContent = TEAM_NAME[role];
  setSrc($('game-kodee'), kodeeSrc(kodee));
  renderAction();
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
  $('winner').textContent = hidersWon ? 'Hiders win.' : 'Seekers win.';
  $('winner').className = `headline winner ${hidersWon ? 'hider' : 'seeker'}`;
  $('my-result').textContent = iWon ? 'Your team won!' : 'Good game!';
  setSrc($('result-kodee'), kodeeSrc(iWon ? state.me.kodee : 'sad'));
  $('end-reason').textContent = END_REASON[state.endReason] ?? '';
}

// ---------- quiz: one question per waiting turn ----------

let shownQuestionId = null; // question currently on screen

function renderQuiz() {
  const q = state.question;
  const a = state.answer;
  // Only while you're frozen. Once your own clock hits 0 the question goes away.
  $('quiz').hidden = !(mustStayStill() && (q || a));

  if (q && q.id !== shownQuestionId) {
    shownQuestionId = q.id;
    buildQuestion(q.category, q.text, q.code, q.choices, (i) =>
      submitAnswer(q.id, i),
    );
  }
  if (!q && !a) shownQuestionId = null;

  // Answered: the same screen, with the right answer marked. Only the clock changes.
  if (a) {
    if ($('q-text').textContent !== a.text) {
      // Page reloaded after answering: rebuild just the question and its answer.
      buildQuestion(a.category, a.text, a.code, [a.correctAnswer]);
    }
    for (const b of $('q-choices').children) {
      const text = b.lastChild.textContent;
      b.disabled = true;
      b.classList.toggle('right', text === a.correctAnswer);
      b.classList.toggle('picked', text === a.chosen && !a.correct);
    }
  }
}

function buildQuestion(category, text, code, choices, onPick) {
  $('q-category').textContent = category;
  $('q-text').textContent = text;
  $('q-code').hidden = !code;
  $('q-code').firstElementChild.textContent = code ?? '';
  $('q-error').textContent = '';
  $('q-choices').replaceChildren(
    ...choices.map((choice, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'choice';
      const letter = document.createElement('span');
      letter.className = 'q-letter';
      letter.textContent = 'ABCD'[i];
      b.append(letter, document.createTextNode(choice));
      if (onPick) b.onclick = () => onPick(i);
      return b;
    }),
  );
}

/** A right answer: the clock jumps down, with a "−10 s" next to it. */
function showTimeCut(seconds) {
  if (!(seconds > 0)) return;
  const cut = $('time-cut');
  cut.textContent = `−${seconds} s`;
  cut.hidden = false;
  cut.classList.remove('show');
  $('timer').classList.remove('cut');
  void cut.offsetWidth; // restart the animations
  cut.classList.add('show');
  $('timer').classList.add('cut');
  clearTimeout(showTimeCut.t);
  showTimeCut.t = setTimeout(() => (cut.hidden = true), 2600);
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
const secondsUntil = (t) =>
  Math.max(0, Math.ceil((t - (Date.now() + clockOffset)) / 1000));
/** Phase time left; shows the full time until the clock starts after the transition. */
const phaseLeft = () =>
  Math.max(
    0,
    Math.ceil(
      (state.phaseEndsAt -
        Math.max(Date.now() + clockOffset, state.phaseStartsAt ?? 0)) /
        1000,
    ),
  );
let buzzedRelease = null; // so the "GO!" buzz happens once per release

/** Your own freeze time left (it's shorter than the phase once you've answered right). */
const freezeLeft = () =>
  Math.max(
    0,
    Math.ceil(
      (state.me.releaseAt -
        Math.max(Date.now() + clockOffset, state.phaseStartsAt ?? 0)) /
        1000,
    ),
  );

// Runs locally between updates, corrected by the server's clock.
function tick() {
  if (state?.status !== 'playing' || !state.me) return;
  const frozen = mustStayStill();
  let left;
  if (frozen) {
    left = state.me.releaseAt ? freezeLeft() : phaseLeft();
  } else if (state.me.waiting && state.me.releaseAt) {
    // Released early: you keep moving through the next phase (your team's move), so the
    // clock counts this phase's rest plus the whole next phase: e.g. 10 s + 20 s = 0:30.
    left = phaseLeft() + (state.nextPhaseSeconds ?? 0);
  } else {
    left = phaseLeft();
  }
  $('timer').textContent = fmt(left);
  $('timer').classList.toggle('urgent', left <= 10);

  // Your freeze is over before the phase ends: your own transition to Hide./Seek.
  const released = state.me.waiting && state.me.releaseAt && !frozen;
  if (released && buzzedRelease !== state.me.releaseAt) {
    buzzedRelease = state.me.releaseAt;
    navigator.vibrate?.([300, 100, 300]);
    flashWord(ACTION[MOVES[state.me.role]].shift, state.me.role);
    render(); // the question goes, your Hide./Seek. screen comes
  }
}
setInterval(tick, 250);

// ---------- motion check: waiting players must stand still ----------

const detectWalking = createStepDetector();
const needsMotionPermission =
  typeof DeviceMotionEvent !== 'undefined' &&
  typeof DeviceMotionEvent.requestPermission === 'function';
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

/** Same rule as the server: waiting, not disqualified, and not yet released early. */
function mustStayStill() {
  const me = state?.me;
  if (state?.status !== 'playing' || !me?.waiting || me.disqualified)
    return false;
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

/** The big word and one line; changes the moment an early release kicks in. */
function renderAction() {
  if (state?.status !== 'playing' || !state.me?.role) return;
  const key = myAction();
  const action = ACTION[key];
  $('phase-name').textContent = action.word;
  $('phase-box').className = `hero ${key}`;
}

function updateMotionStatus() {
  const still = mustStayStill();
  const me = state?.me;
  renderAction();
  // Only shown when it matters: one warning left.
  let text = '';
  if (still && me.warnings > 0) text = '1 warning: move again and you’re out';
  $('motion-status').textContent = text;
  $('motion-status').classList.toggle('warned', still && me.warnings > 0);
}

function renderMotionOverlays() {
  const me = state?.me;
  const playing = state?.status === 'playing' && mode === 'joined';
  $('dq-overlay').hidden = !(playing && me?.disqualified);
  $('caught-overlay').hidden = !(playing && me?.caught);
  if (me?.caught) {
    const catcher =
      state.players.find((p) => p.id === me.caughtBy)?.name ?? 'a seeker';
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
    text = "✓ Motion check is on. You're ready!";
  } else if (!required) {
    text = 'Test mode: no motion check needed.';
  } else if (needsMotionPermission && motionPermission === 'denied') {
    text =
      'Motion access was blocked. Close this tab, scan the QR code again and tap “Allow”.';
  } else if (needsMotionPermission && motionPermission !== 'granted') {
    text =
      'One more step: allow motion access, so the game can check you stand still.';
    allow = true;
  } else if (motionCheckedLongEnough) {
    text = 'This device has no motion sensor. Please play on a phone.';
  } else {
    text = 'Checking your motion sensor…';
  }
  $('motion-card-text').textContent = text;
  $('motion-allow').hidden = !allow;
  $('motion-card').className =
    `motion-card ${motionWorks || !required ? 'ok' : 'needed'}`;
}
$('motion-allow').addEventListener('click', requestMotionPermission);

setInterval(updateMotionStatus, 250);

// ---------- catching ----------

/** Seekers may catch whenever they may move: during SEEK, or after their early "GO!" in HIDE. */
function canCatchNow() {
  const me = state?.me;
  if (state?.status !== 'playing' || me?.role !== 'seeker' || me.disqualified)
    return false;
  if (state.phase === 'seek') return true;
  return !!(me.releaseAt && Date.now() + clockOffset >= me.releaseAt);
}

let drawnCode = null;
function renderCatching() {
  const me = state?.me;
  const playing = state?.status === 'playing' && mode === 'joined';

  // Hider: their own code, always on screen so a seeker can scan it right away.
  const showMyCode =
    playing &&
    me?.role === 'hider' &&
    !me.caught &&
    !me.disqualified &&
    !!me.catchCode;
  $('my-code').hidden = !showMyCode;
  if (showMyCode && drawnCode !== me.catchCode) {
    drawnCode = me.catchCode;
    $('code-text').textContent = me.catchCode;
    QRCode.toCanvas($('code-qr'), me.catchCode, { width: 220, margin: 2 });
  }

  // Seeker: the scan button, only while allowed to move.
  const catching = playing && canCatchNow();
  if ($('catcher').hidden === catching) {
    $('catcher').hidden = !catching;
    if (catching) navigator.vibrate?.(200);
    else stopScanner();
  }
}
setInterval(renderCatching, 500); // the early "GO!" happens between server updates

function tryCatch(code) {
  const msg = $('catch-msg');
  socket.emit('catch', code, (res) => {
    msg.className = `catch-msg ${res.ok ? 'good' : 'bad'}`;
    msg.textContent = res.ok ? `You caught ${res.name}!` : res.error;
    navigator.vibrate?.(res.ok ? [100, 50, 100, 50, 300] : [60, 60, 60]);
  });
}

let scanner = null;
async function stopScanner() {
  const s = scanner;
  scanner = null;
  $('scan').textContent = 'Scan their QR code';
  if (!s) return;
  try {
    await s.stop();
  } catch {
    /* already stopped */
  }
  try {
    s.clear();
  } catch {
    /* nothing to clear */
  }
  $('reader').hidden = true;
}

$('scan').addEventListener('click', async () => {
  if (scanner) return stopScanner();
  $('catch-msg').textContent = '';
  // The camera view needs a visible box with a real width, so show it BEFORE starting.
  $('reader').hidden = false;
  const s = new Html5Qrcode('reader');
  scanner = s;
  $('scan').textContent = 'Stop scanning';
  try {
    await s.start(
      { facingMode: 'environment' },
      {
        fps: 10,
        // A square scan area that always fits the camera view.
        qrbox: (w, h) => {
          const side = Math.floor(Math.min(w, h) * 0.7);
          return { width: side, height: side };
        },
      },
      (text) => {
        stopScanner();
        tryCatch(text);
      },
    );
  } catch (err) {
    console.warn('Camera failed to start', err);
    if (scanner === s) scanner = null;
    try {
      s.clear();
    } catch {
      /* nothing to clear */
    }
    $('reader').hidden = true;
    $('scan').textContent = 'Scan their QR code';
    $('catch-msg').className = 'catch-msg bad';
    $('catch-msg').textContent =
      'Can’t open the camera. Type the code under their QR code instead.';
    $('code-form').hidden = false;
  }
});

$('code-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('code-input').value.trim();
  if (!code) return;
  tryCatch(code);
  $('code-input').value = '';
});

// ---------- keep the screen on during the game ----------
// A phone that sleeps drops the connection and stops the motion check.
let wakeLock = null;
async function keepAwake() {
  if (mode !== 'joined' || wakeLock || document.visibilityState !== 'visible')
    return;
  try {
    wakeLock = (await navigator.wakeLock?.request('screen')) ?? null;
    wakeLock?.addEventListener('release', () => (wakeLock = null));
  } catch {
    /* not supported, or the battery saver said no */
  }
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('click', keepAwake); // some browsers only allow it after a tap

render();
