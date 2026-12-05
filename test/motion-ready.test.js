import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { config } from '../server/config.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

/** n players join; the first `ready` of them have the motion check working. */
function lobby(n, ready) {
  const g = new Game();
  for (let i = 0; i < n; i++) {
    g.join(`p${i}`, `Player${i}`);
    if (i < ready) g.setMotionReady(`p${i}`, true);
  }
  return g;
}

test('motion is required to play by default', () => {
  assert.equal(config.requireMotion, true);
});

test('the game cannot start until enough players have the motion check on', () => {
  const g = lobby(config.minPlayers + 2, config.minPlayers - 1);
  const res = g.start();
  assert.equal(res.ok, false);
  assert.match(res.error, /motion/);
  g.setMotionReady(`p${config.minPlayers - 1}`, true);
  assert.equal(g.start().ok, true);
});

test('players without the motion check are left out of the game', () => {
  const g = lobby(config.minPlayers + 2, config.minPlayers);
  g.start();
  assert.equal(g.players.size, config.minPlayers);
  assert.ok([...g.players.values()].every((p) => p.motionReady && p.role));
  assert.equal(g.viewFor(`p${config.minPlayers}`).me, null);
});

test('a left-out player can join the next game', () => {
  const g = lobby(config.minPlayers + 1, config.minPlayers);
  g.start();
  const late = `p${config.minPlayers}`;
  assert.equal(g.join(late, 'Again').code, 'in_progress');
  g.reset();
  assert.ok(g.join(late, 'Again').ok);
});

test('the booth sees who is ready and who is disqualified', () => {
  const g = lobby(2, 1);
  const players = g.publicState().players;
  assert.equal(players.find((p) => p.id === 'p0').ready, true);
  assert.equal(players.find((p) => p.id === 'p1').ready, false);
  assert.equal(players[0].disqualified, false);
});
