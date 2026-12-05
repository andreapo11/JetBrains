// Game server: serves the built pages and keeps every screen in sync in real time.
import express from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { Game } from './game.js';
import { config } from './config.js';

const PORT = Number(process.env.PORT ?? 3000);
const app = express();
const http = createServer(app);
const io = new Server(http);

const dist = fileURLToPath(new URL('../dist', import.meta.url));
if (existsSync(dist)) app.use(express.static(dist));

const socketPlayers = new Map(); // socket.id -> playerId

// Send fresh state to everyone. Batched so several changes in a row send once.
let queued = false;
function broadcast() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    io.to('booth').emit('state', game.publicState());
    for (const [socketId, playerId] of socketPlayers) {
      io.to(socketId).emit('state', game.viewFor(playerId));
    }
  });
}

const game = new Game(broadcast);

io.on('connection', (socket) => {
  const reply = (ack, value) => typeof ack === 'function' && ack(value);

  // Booth laptop
  socket.on('booth:hello', () => {
    socket.join('booth');
    socket.emit('state', game.publicState());
  });
  socket.on('booth:start', (ack) => reply(ack, game.start()));
  socket.on('booth:skip', () => game.skipPhase());
  socket.on('booth:reset', () => game.reset());
  // The booth's question loop for spectators (one question, with its answer, at a time).
  socket.on('booth:trivia', (ack) => reply(ack, game.trivia()));

  // Player phones
  socket.on('player:join', ({ playerId, name } = {}, ack) => {
    if (typeof playerId !== 'string' || !playerId) return reply(ack, { ok: false, error: 'Missing id' });
    const res = game.join(playerId, name);
    // Late arrivals also get updates, so they can join as soon as the lobby reopens.
    if (res.ok || res.code === 'in_progress') socketPlayers.set(socket.id, playerId);
    reply(ack, res);
    if (res.code === 'in_progress') socket.emit('state', game.viewFor(playerId));
  });

  socket.on('quiz:answer', ({ questionId, choice } = {}, ack) => {
    const playerId = socketPlayers.get(socket.id);
    reply(ack, game.answer(playerId, questionId, Number(choice)));
  });

  // The phone tells us whether its motion check works (required to play).
  socket.on('motion:ready', (ready) => game.setMotionReady(socketPlayers.get(socket.id), ready));

  // A seeker scanned or typed a hider's code.
  socket.on('catch', (code, ack) => reply(ack, game.catch(socketPlayers.get(socket.id), code)));

  // The phone's motion sensor detected walking while the player had to stay still.
  socket.on('motion:walking', (ack) => reply(ack, game.reportMovement(socketPlayers.get(socket.id))));

  socket.on('disconnect', () => {
    const playerId = socketPlayers.get(socket.id);
    socketPlayers.delete(socket.id);
    // Only count as gone if the player has no other open page.
    if (playerId && ![...socketPlayers.values()].includes(playerId)) game.disconnect(playerId);
  });
});

http.listen(PORT, () => {
  console.log(`Hide & Seek server running on http://localhost:${PORT}`);
  console.log(
    `Players: ${config.minPlayers}-${config.maxPlayers} · ${config.rounds} rounds × (${config.hideSeconds}s hide + ${config.seekSeconds}s seek)`,
  );
});
