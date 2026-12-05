import QRCode from 'qrcode';
import { io } from 'socket.io-client';
import './theme.css';
import './host.css';
import { syncKodees } from './kodees.js';
import { buildGlobe } from './globe.js';

const $ = (id) => document.getElementById(id);

// ---------- QR code ----------
// Phones join through the address this booth page was opened with.
// Override with ?join=https://... if needed.
const joinUrl =
  new URLSearchParams(location.search).get('join') ??
  `${location.origin}/play.html`;
const isLocal = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(
  new URL(joinUrl).hostname,
);

// Drawn large and scaled down by CSS, so it stays sharp on big screens.
QRCode.toCanvas($('qr'), joinUrl, { width: 640, margin: 1 });
QRCode.toCanvas($('qr-small'), joinUrl, { width: 240, margin: 1 });
$('warn').hidden = !isLocal;

buildGlobe($('globe'));
addEventListener('resize', () => buildGlobe($('globe')));

// ---------- connection ----------
const socket = io();
const setOnline = (online) => {
  $('offline').hidden = online;
};
socket.on('connect', () => {
  setOnline(true);
  socket.emit('booth:hello');
});
socket.on('disconnect', () => setOnline(false));

$('start').onclick = () =>
  socket.emit(
    'booth:start',
    (res) => ($('start-error').textContent = res.ok ? '' : res.error),
  );
$('skip').onclick = () => socket.emit('booth:skip');
$('reset').onclick = () =>
  confirm('Stop this game and go back to the lobby?') &&
  socket.emit('booth:reset');
$('new-game').onclick = () => socket.emit('booth:reset');

// Enter presses the main button (start / new game).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.repeat) return;
  if (state?.status === 'lobby' && !$('start').hidden) $('start').click();
  if (state?.status === 'ended') $('new-game').click();
});

// ---------- rendering ----------
let state = null; // the latest update from the server
let clockOffset = 0; // server clock minus our clock

socket.on('state', (s) => {
  announceDisqualified(s);
  state = s;
  clockOffset = s.serverNow - Date.now();
  $('count').textContent = `${s.players.length} / ${s.maxPlayers} players`;
  syncKodees(s.players, s.status, s.phase, clockOffset);
  show(s);
});

function show(s) {
  const playing = s.status === 'playing';
  $('lobby-view').hidden = s.status !== 'lobby';
  $('game-view').hidden = !playing;
  $('side-hiders').hidden = !playing;
  $('side-seekers').hidden = !playing;
  $('result-view').hidden = s.status !== 'ended';
  $('staff').hidden = !playing;
  if (s.status !== 'lobby') $('start').hidden = true;
  $('next-card').hidden = !playing;
  $('field').classList.toggle('in-game', playing); // smaller Kodees: each team has half
  $('nav-stage').textContent = {
    lobby: 'Lobby',
    playing: 'Game',
    ended: 'Result',
  }[s.status];
  if (s.status === 'lobby') renderLobby(s);
  if (playing) renderGame(s);
  if (s.status === 'ended') renderResult(s);
  if (playing) startQuestions();
  else stopQuestions();
}

function renderLobby({ players, minPlayers, requireMotion }) {
  const n = players.length;
  const ready = players.filter((p) => p.ready).length;
  const missing = minPlayers - ready;
  const notReady = n - ready;
  $('status').textContent =
    n === 0
      ? `Nobody here yet. ${minPlayers} players needed.`
      : missing > 0
        ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'}.`
        : `${ready} players ready. Let's go!` +
          (notReady ? ` ${notReady} more will play next game.` : '');
  $('status').classList.toggle('ready', missing <= 0);
  $('start').hidden = missing > 0;
  // The globe can only be measured while the lobby is on screen.
  if (!$('globe').childElementCount) buildGlobe($('globe'));
  $('motion-note').hidden = !requireMotion || notReady === 0;
}

/** The two halves: hiders on the left, seekers on the right (their Kodees float there). */
function renderGame({ players }) {
  const hiders = players.filter((p) => p.role === 'hider');
  const free = hiders.filter((p) => !p.caught && !p.disqualified).length;
  $('hiders-count').textContent = `${free} of ${hiders.length} hidden`;
  const caught = hiders.filter((p) => p.caught).length;
  $('seekers-count').textContent = caught ? `${caught} caught` : '';
}

function renderResult({ winner, endReason, players }) {
  const hidersWon = winner === 'hiders';
  $('winner').textContent = hidersWon ? 'Hiders win.' : 'Seekers win.';
  $('winner').className = `headline winner ${hidersWon ? 'hider' : 'seeker'}`;
  $('result-desc').textContent = END_REASON[endReason] ?? '';
  const catches = players.filter((p) => p.caught);
  $('catches').replaceChildren(
    ...catches.map((p) => {
      const li = document.createElement('li');
      li.textContent = `${players.find((x) => x.id === p.caughtBy)?.name ?? 'A seeker'} caught ${p.name}`;
      return li;
    }),
  );
}

const END_REASON = {
  'all-caught': 'Every hider was caught!',
  time: 'Time is up, and the hiders stayed hidden.',
  'seekers-out': 'All seekers were disqualified.',
};

// ---------- the question loop in the middle ----------
// A random question; after 5 s its answer lights up; 3 s later the next one.
const SHOW_QUESTION_MS = 5000;
const SHOW_ANSWER_MS = 3000;
let looping = false;
let loopTimer = null;

function startQuestions() {
  if (looping) return;
  looping = true;
  nextQuestion();
}

function stopQuestions() {
  looping = false;
  clearTimeout(loopTimer);
}
socket.on('disconnect', stopQuestions); // starts again with the next update

function nextQuestion() {
  if (!looping) return;
  socket.emit('booth:trivia', (q) => {
    if (!looping || !q) return;
    renderCard(q);
    loopTimer = setTimeout(() => {
      $('qcard').classList.add('reveal');
      $('q-choices').children[q.answer]?.classList.add('right');
      loopTimer = setTimeout(nextQuestion, SHOW_ANSWER_MS);
    }, SHOW_QUESTION_MS);
  });
}

/** The question card: category, question, code and the options. */
function renderCard(q) {
  const card = $('qcard');
  card.classList.remove('reveal', 'enter');
  $('q-cat').textContent = q.category;
  $('q-text').textContent = q.text;
  $('q-code').hidden = !q.code;
  $('q-code').textContent = q.code ?? '';
  $('q-choices').replaceChildren(
    ...q.choices.map((choice, i) => {
      const li = document.createElement('li');
      const letter = document.createElement('span');
      letter.className = 'q-letter';
      letter.textContent = 'ABCD'[i];
      li.append(letter, choice);
      return li;
    }),
  );
  void card.offsetWidth; // restart the entrance animation
  card.classList.add('enter');
}

// ---------- disqualification notice ----------

let known = new Map(); // what we knew about each player in the previous update
let toastTimer = null;

/** Big notice at the top of the booth for catches and disqualifications. */
function announceDisqualified(s) {
  const before = known;
  known = new Map(
    s.players.map((p) => [
      p.id,
      { caught: p.caught, disqualified: p.disqualified },
    ]),
  );
  if (s.status !== 'playing') {
    $('toast').hidden = true; // old news doesn't belong on the result screen
    return;
  }
  const news = [];
  for (const p of s.players) {
    const was = before.get(p.id);
    if (!was) continue;
    if (p.caught && !was.caught) {
      news.push({
        kind: 'catch',
        text: `${s.players.find((x) => x.id === p.caughtBy)?.name ?? 'A seeker'} caught ${p.name}!`,
      });
    } else if (p.disqualified && !was.disqualified) {
      news.push({
        kind: 'bad',
        text: `${p.name} is disqualified: moved while they had to stand still`,
      });
    }
  }
  if (!news.length) return;
  $('toast').textContent = news.map((n) => n.text).join('  ');
  $('toast').className = `toast ${news.at(-1).kind}`;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 6000);
}

// ---------- rolling words under the headline: "Find your next …" ----------

const ROLL = [
  'hiding spot.',
  'favourite IDE.',
  'teammate.',
  'Kotlin friend.',
  'free student license.',
];
let rollIndex = 0;
setInterval(() => {
  const el = $('roll');
  if ($('lobby-view').hidden) return;
  el.className = 'roll out';
  setTimeout(() => {
    rollIndex = (rollIndex + 1) % ROLL.length;
    el.textContent = ROLL[rollIndex];
    el.className = 'roll in';
  }, 450);
}, 2600);
