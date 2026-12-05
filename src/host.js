import QRCode from 'qrcode';
import { io } from 'socket.io-client';
import './theme.css';
import './host.css';

const $ = (id) => document.getElementById(id);

// ---------- QR code ----------
// Phones join through the address this booth page was opened with.
// Override with ?join=https://... if needed.
const joinUrl =
  new URLSearchParams(location.search).get('join') ?? `${location.origin}/play.html`;
const isLocal = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(new URL(joinUrl).hostname);

QRCode.toCanvas($('qr'), joinUrl, { width: 380, margin: 2 });
$('join-url').textContent = joinUrl;
$('warn').hidden = !isLocal;

// ---------- connection ----------
const socket = io();
socket.on('connect', () => {
  $('offline').hidden = true;
  socket.emit('booth:hello');
});
socket.on('disconnect', () => ($('offline').hidden = false));

$('start').onclick = () =>
  socket.emit('booth:start', (res) => ($('start-error').textContent = res.ok ? '' : res.error));
$('skip').onclick = () => socket.emit('booth:skip');
$('reset').onclick = () => confirm('Stop this game and go back to the lobby?') && socket.emit('booth:reset');
$('new-game').onclick = () => socket.emit('booth:reset');

// ---------- rendering ----------
let state = null;
let clockOffset = 0; // server clock minus our clock
let shown = new Set(); // player ids already on screen, to animate only new ones

socket.on('state', (s) => {
  announceDisqualified(s);
  state = s;
  clockOffset = s.serverNow - Date.now();
  $('lobby-view').hidden = s.status !== 'lobby';
  $('game-view').hidden = s.status !== 'playing';
  $('result-view').hidden = s.status !== 'ended';
  $('staff').hidden = s.status !== 'playing';
  if (s.status === 'lobby') renderLobby(s);
  if (s.status === 'playing') renderGame(s);
  if (s.status === 'ended') renderResult(s);
});

const nameItem = (p, extraClass) => {
  const li = document.createElement('li');
  li.textContent = p.name; // textContent: nicknames are never treated as HTML
  if (extraClass) li.classList.add(extraClass);
  if (!p.connected) li.classList.add('offline-player');
  if (p.disqualified) li.classList.add('disqualified');
  // Answered correctly: may move early once this time passes (see tick()).
  if (p.releaseAt) li.dataset.releaseAt = p.releaseAt;
  return li;
};

function renderLobby({ players, minPlayers, maxPlayers, requireMotion }) {
  const n = players.length;
  const ready = players.filter((p) => p.ready).length;
  const missing = minPlayers - ready;
  $('count').textContent = `${n} / ${maxPlayers}`;
  const notReady = n - ready;
  $('status').textContent =
    n === 0
      ? 'Nobody here yet. Scan the QR code to join!'
      : missing > 0
        ? `Waiting for ${missing} more ready player${missing === 1 ? '' : 's'} (at least ${minPlayers} needed)`
        : `${ready} players ready. Press Start!` +
          (notReady ? ` (${notReady} without motion check will join the next game)` : '');
  $('status').classList.toggle('ready', missing <= 0);
  $('start').disabled = missing > 0;
  $('motion-note').hidden = !requireMotion;

  $('players').replaceChildren(
    ...players.map((p) => {
      const li = nameItem(p, shown.has(p.id) ? null : 'new');
      if (!p.ready) li.classList.add('not-ready');
      return li;
    }),
  );
  shown = new Set(players.map((p) => p.id));
}

const PHASE_TEXT = {
  hide: { name: 'HIDE', desc: 'Hiders: find a hiding spot now! Seekers: freeze where you are.' },
  seek: { name: 'SEEK', desc: 'Seekers: go and find the hiders! Hiders: stay hidden and don’t move.' },
};

function renderGame({ round, rounds, phase, players }) {
  $('round').textContent = `Round ${round} of ${rounds}`;
  $('phase-name').textContent = PHASE_TEXT[phase].name;
  $('phase-desc').textContent = PHASE_TEXT[phase].desc;
  $('phase-box').className = `phase panel ${phase}`;
  $('hiders').replaceChildren(...players.filter((p) => p.role === 'hider').map((p) => nameItem(p)));
  $('seekers').replaceChildren(...players.filter((p) => p.role === 'seeker').map((p) => nameItem(p)));
  renderLeaderboard($('leaderboard'), players);
  tick();
}

// Top 5 by score; players with no points yet aren't listed.
function renderLeaderboard(list, players) {
  const top = players
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  if (!top.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Answer questions to get on the board!';
    list.replaceChildren(li);
    return;
  }
  list.replaceChildren(
    ...top.map((p) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = p.name;
      name.className = p.role;
      const score = document.createElement('span');
      score.className = 'mono';
      score.textContent = p.score;
      li.append(name, score);
      return li;
    }),
  );
}

function renderResult({ winner, players }) {
  renderLeaderboard($('final-leaderboard'), players);
  const hidersWon = winner === 'hiders';
  $('winner').textContent = hidersWon ? 'Hiders win!' : 'Seekers win!';
  $('winner').className = `winner ${hidersWon ? 'hider' : 'seeker'}`;
  $('result-desc').textContent = hidersWon
    ? 'Time is up and the hiders stayed hidden.'
    : 'Every hider was caught.';
}

// Countdown runs locally between updates, corrected by the server's clock.
function tick() {
  if (state?.status !== 'playing') return;
  const left = Math.max(0, Math.ceil((state.phaseEndsAt - (Date.now() + clockOffset)) / 1000));
  $('timer').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  $('timer').classList.toggle('urgent', left <= 10);
  const now = Date.now() + clockOffset;
  for (const li of document.querySelectorAll('[data-release-at]')) {
    li.classList.toggle('early', now >= Number(li.dataset.releaseAt));
  }
}
setInterval(tick, 250);

// ---------- disqualification notice ----------

let knownDisqualified = new Set();
let toastTimer = null;
function announceDisqualified(s) {
  const now = new Set(s.players.filter((p) => p.disqualified).map((p) => p.id));
  const fresh = s.players.filter((p) => p.disqualified && !knownDisqualified.has(p.id));
  knownDisqualified = now;
  if (!fresh.length || s.status !== 'playing') return;
  $('toast').textContent = `❌ ${fresh.map((p) => p.name).join(', ')} ${fresh.length === 1 ? 'is' : 'are'} disqualified: moved while they had to stand still!`;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 6000);
}
