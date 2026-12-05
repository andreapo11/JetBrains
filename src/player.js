import { io } from 'socket.io-client';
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
let mode = nickname ? 'connecting' : 'form'; // form | connecting | joined | waiting-next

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
      $('join-error').textContent = '';
    }
    render();
  });
}

$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('name').value.trim();
  if (name) join(name);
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

  // Buzz when the phase changes, so players notice without looking.
  const phaseKey = `${s.status}:${s.round}:${s.phase}`;
  if (lastPhase && phaseKey !== lastPhase && s.me) navigator.vibrate?.([200, 100, 200]);
  lastPhase = phaseKey;

  state = s;
  clockOffset = s.serverNow - Date.now();
  render();
});

// ---------- rendering ----------

const ROLE_GOAL = {
  hider: 'Stay hidden until the time runs out.',
  seeker: 'Find and catch every hider.',
};

const INSTRUCTION = {
  hider: {
    hide: 'Go hide now! Find a spot before the seekers come.',
    seek: 'Stay hidden! The seekers are searching.',
  },
  seeker: {
    hide: 'Wait near the booth. The hiders are hiding.',
    seek: 'Go and find the hiders!',
  },
};

const COMING_SOON = {
  hider: { seek: '📝 Soon: answer JetBrains questions here to find out where the seekers are.' },
  seeker: { hide: '📝 Soon: answer JetBrains questions here to earn hints about the hiders.' },
};

function render() {
  const status = state?.status;
  const inGame = mode === 'joined' && state?.me && status !== 'lobby';

  $('join-view').hidden = mode !== 'form';
  $('lobby-view').hidden = !(mode === 'joined' && status === 'lobby');
  $('spectator-view').hidden = mode !== 'waiting-next';
  $('game-view').hidden = !(inGame && status === 'playing');
  $('result-view').hidden = !(inGame && status === 'ended');
  // Rules are for newcomers; hide them while playing to keep the screen focused.
  $('rules').hidden = $('rules-title').hidden = inGame;

  if (mode === 'form') $('name').value ||= nickname ?? '';
  if (!state || mode !== 'joined') return;

  if (status === 'lobby') renderLobby();
  if (status === 'playing' && state.me) renderGame();
  if (status === 'ended' && state.me) renderResult();
}

function renderLobby() {
  const { players, minPlayers } = state;
  const missing = minPlayers - players.length;
  $('my-name').textContent = nickname;
  $('waiting').textContent =
    missing > 0
      ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'}… (${players.length}/${minPlayers})`
      : `${players.length} players are here. The game can start any moment!`;
  $('players').replaceChildren(
    ...players.map((p) => {
      const li = document.createElement('li');
      li.textContent = p.name;
      if (p.id === playerId) li.classList.add('me');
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
  $('coming-soon').textContent = COMING_SOON[role][phase] ?? '';
  tick();
}

function renderResult() {
  const hidersWon = state.winner === 'hiders';
  const iWon = state.winner === `${state.me.role}s`;
  $('winner').textContent = hidersWon ? 'Hiders win!' : 'Seekers win!';
  $('winner').className = `winner ${hidersWon ? 'hider' : 'seeker'}`;
  $('my-result').textContent = iWon ? 'Your team won! 🏆' : 'Good game! 👏';
}

// Countdown runs locally between updates, corrected by the server's clock.
function tick() {
  if (state?.status !== 'playing') return;
  const left = Math.max(0, Math.ceil((state.phaseEndsAt - (Date.now() + clockOffset)) / 1000));
  $('timer').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  $('timer').classList.toggle('urgent', left <= 10);
}
setInterval(tick, 250);

render();
