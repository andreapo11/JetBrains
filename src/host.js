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

// ---------- live lobby ----------
const socket = io();
socket.on('connect', () => {
  $('offline').hidden = true;
  socket.emit('booth:hello');
});
socket.on('disconnect', () => ($('offline').hidden = false));

let shown = new Set(); // player ids already on screen, to animate only new ones

socket.on('state', (state) => {
  const { players, minPlayers, maxPlayers } = state;
  const n = players.length;

  $('count').textContent = `${n} / ${maxPlayers}`;

  const missing = minPlayers - n;
  $('status').textContent =
    n === 0
      ? 'Nobody here yet. Scan the QR code to join!'
      : missing > 0
        ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'} (at least ${minPlayers} needed)`
        : n >= maxPlayers
          ? 'The game is full!'
          : `Enough players to start! Up to ${maxPlayers - n} more can still join.`;
  $('status').classList.toggle('ready', missing <= 0);

  const list = $('players');
  list.replaceChildren(
    ...players.map((p) => {
      const li = document.createElement('li');
      li.textContent = p.name; // textContent: nicknames are never treated as HTML
      if (!shown.has(p.id)) li.classList.add('new');
      return li;
    }),
  );
  shown = new Set(players.map((p) => p.id));
});
