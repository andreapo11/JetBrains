import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { config } from '../server/config.js';

test('a player joins and appears in the lobby', () => {
  const g = new Game();
  assert.deepEqual(g.join('a', 'Ana'), { ok: true });
  assert.deepEqual(g.publicState().players.map((p) => p.name), ['Ana']);
});

test('nickname is trimmed, required, and limited to 16 characters', () => {
  const g = new Game();
  assert.equal(g.join('a', '   ').ok, false);
  g.join('b', '  ThisNicknameIsWayTooLong  ');
  assert.equal(g.players.get('b').name, 'ThisNicknameIsWa');
});

test('the same phone rejoining does not create a duplicate', () => {
  const g = new Game();
  g.join('a', 'Ana');
  g.join('a', 'Ana');
  assert.equal(g.players.size, 1);
});

test('a player can change their nickname', () => {
  const g = new Game();
  g.join('a', 'Ana');
  g.join('a', 'Anna');
  assert.equal(g.players.get('a').name, 'Anna');
  assert.equal(g.players.size, 1);
});

test('two players cannot use the same nickname (case-insensitive)', () => {
  const g = new Game();
  g.join('a', 'Ana');
  const res = g.join('b', 'ana');
  assert.equal(res.ok, false);
  assert.match(res.error, /taken/);
});

test('the lobby is limited to the maximum number of players', () => {
  const g = new Game();
  for (let i = 0; i < config.maxPlayers; i++) assert.ok(g.join(`p${i}`, `P${i}`).ok);
  const res = g.join('late', 'Late');
  assert.equal(res.ok, false);
  assert.match(res.error, /full/);
});

test('leaving the lobby frees the spot', () => {
  const g = new Game();
  g.join('a', 'Ana');
  g.disconnect('a');
  assert.equal(g.players.size, 0);
});

test('every change notifies the screens', () => {
  let changes = 0;
  const g = new Game(() => changes++);
  g.join('a', 'Ana');
  g.disconnect('a');
  assert.equal(changes, 2);
});

test('every player gets their own Kodee, kept when they rejoin', () => {
  const g = new Game();
  g.join('a', 'Ana');
  g.join('b', 'Bob');
  const [a, b] = g.publicState().players.map((p) => p.kodee);
  assert.ok(a && b);
  assert.notEqual(a, b);
  g.join('a', 'Ana');
  assert.equal(g.players.get('a').kodee, a);
  assert.equal(g.viewFor('a').me.kodee, a);
});
