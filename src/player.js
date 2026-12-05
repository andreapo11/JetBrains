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
let joined = false;

const socket = io();

function join(name) {
  $('join-btn').disabled = true;
  socket.emit('player:join', { playerId, name }, (res) => {
    $('join-btn').disabled = false;
    if (!res.ok) {
      // e.g. nickname taken or game full: back to the form with the reason.
      joined = false;
      showJoinForm(res.error);
      return;
    }
    nickname = name;
    localStorage.setItem('hs:name', name);
    joined = true;
    showLobby();
  });
}

function showJoinForm(error = '') {
  $('join-view').hidden = false;
  $('lobby-view').hidden = true;
  $('name').value = nickname ?? '';
  $('join-error').textContent = error;
}

function showLobby() {
  $('join-view').hidden = true;
  $('lobby-view').hidden = false;
  $('my-name').textContent = nickname;
}

$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('name').value.trim();
  if (name) join(name);
});

$('rename').addEventListener('click', () => {
  showJoinForm();
  $('name').focus();
  $('name').select();
});

// Connection status + automatic rejoin when the connection comes back.
socket.on('connect', () => {
  $('connection').hidden = true;
  if (nickname) join(nickname);
});
socket.on('disconnect', () => {
  $('connection').hidden = false;
  $('connection').textContent = 'Connection lost, reconnecting…';
});

socket.on('state', (state) => {
  if (!joined) return;
  const { players, minPlayers } = state;
  const missing = minPlayers - players.length;
  $('waiting').textContent =
    missing > 0
      ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'}… (${players.length}/${minPlayers})`
      : `${players.length} players are here. Get ready!`;

  $('players').replaceChildren(
    ...players.map((p) => {
      const li = document.createElement('li');
      li.textContent = p.name;
      if (p.id === playerId) li.classList.add('me');
      return li;
    }),
  );
});

// Before the first connection, show the form if we've never joined.
if (!nickname) showJoinForm();
