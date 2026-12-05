import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { config } from '../server/config.js';

// Fake clock: lets us jump through a 10-minute game instantly.
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

const HIDE = config.hideSeconds * 1000;
const SEEK = config.seekSeconds * 1000;

function gameWith(n) {
  const g = new Game();
  for (let i = 0; i < n; i++) {
    g.join(`p${i}`, `Player${i}`);
    g.setMotionReady(`p${i}`, true);
  }
  return g;
}
// Advance the fake clock in small steps, like real time passing
// (one big jump would skip timers that are set along the way).
function wait(ms) {
  for (let left = ms; left > 0; left -= 1000) mock.timers.tick(Math.min(1000, left));
}
const roles = (g) => [...g.players.values()].map((p) => p.role);
const count = (g, role) => roles(g).filter((r) => r === role).length;

test('the game cannot start with too few players', () => {
  const g = gameWith(config.minPlayers - 1);
  const res = g.start();
  assert.equal(res.ok, false);
  assert.equal(g.status, 'lobby');
});

test('players are split half hiders, half seekers', () => {
  const g = gameWith(10);
  assert.ok(g.start().ok);
  assert.equal(count(g, 'hider'), 5);
  assert.equal(count(g, 'seeker'), 5);
});

test('with an odd number of players the extra one is a hider', () => {
  const g = gameWith(7);
  g.start();
  assert.equal(count(g, 'hider'), 4);
  assert.equal(count(g, 'seeker'), 3);
});

test('the game starts in round 1, HIDE phase', () => {
  const g = gameWith(6);
  g.start();
  assert.equal(g.status, 'playing');
  assert.equal(g.round, 1);
  assert.equal(g.phase, 'hide');
});

test('phases alternate HIDE → SEEK every round, then the hiders win when time is up', () => {
  const g = gameWith(6);
  g.start();
  const seen = [];
  for (let r = 1; r <= config.rounds; r++) {
    seen.push(`${g.round}:${g.phase}`);
    mock.timers.tick(HIDE);
    seen.push(`${g.round}:${g.phase}`);
    mock.timers.tick(SEEK);
  }
  const expected = Array.from({ length: config.rounds }, (_, i) => [`${i + 1}:hide`, `${i + 1}:seek`]).flat();
  assert.deepEqual(seen, expected);
  assert.equal(g.status, 'ended');
  assert.equal(g.winner, 'hiders');
});

test('a full game lasts rounds × (hide + seek)', () => {
  const g = gameWith(6);
  g.start();
  wait(config.rounds * (HIDE + SEEK) - 1);
  assert.equal(g.status, 'playing');
  wait(1);
  assert.equal(g.status, 'ended');
});

test('phase end time is shared with the screens', () => {
  const g = gameWith(6);
  g.start();
  assert.equal(g.publicState().phaseEndsAt, Date.now() + HIDE);
});

test('staff can skip a phase', () => {
  const g = gameWith(6);
  g.start();
  g.skipPhase();
  assert.equal(g.phase, 'seek');
  g.skipPhase();
  assert.equal(g.round, 2);
  assert.equal(g.phase, 'hide');
});

test('a newcomer cannot join a running game', () => {
  const g = gameWith(6);
  g.start();
  const res = g.join('late', 'Late');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'in_progress');
});

test('a player who reconnects mid-game keeps their role', () => {
  const g = gameWith(6);
  g.start();
  const role = g.players.get('p0').role;
  g.disconnect('p0');
  assert.equal(g.players.get('p0').connected, false);
  assert.ok(g.join('p0', 'Player0').ok);
  assert.equal(g.players.get('p0').connected, true);
  assert.equal(g.players.get('p0').role, role);
});

test('a new game keeps connected players and drops the ones who left', () => {
  const g = gameWith(6);
  g.start();
  g.disconnect('p0');
  wait(config.rounds * (HIDE + SEEK));
  assert.equal(g.status, 'ended');
  g.reset();
  assert.equal(g.status, 'lobby');
  assert.equal(g.players.size, 5);
  assert.ok(roles(g).every((r) => r === null));
});

test('stopping a game mid-way cancels its timer', () => {
  const g = gameWith(6);
  g.start();
  g.reset();
  wait(HIDE + SEEK);
  assert.equal(g.status, 'lobby');
});

test('there are no points anywhere', () => {
  const g = gameWith(6);
  g.start();
  const text = JSON.stringify([g.publicState(), g.viewFor('p0')]);
  assert.ok(!/score|points/i.test(text));
});

test('the phase clock starts only after the transition', () => {
  const saved = [config.startIntroSeconds, config.phaseIntroSeconds];
  config.startIntroSeconds = 7;
  config.phaseIntroSeconds = 6;
  try {
    const g = new Game();
    for (let i = 0; i < config.minPlayers; i++) {
      g.join(`p${i}`, `P${i}`);
      g.setMotionReady(`p${i}`, true);
    }
    g.start();
    const s = g.publicState();
    assert.equal(s.phaseStartsAt, Date.now() + 7000);
    assert.equal(s.phaseEndsAt, s.phaseStartsAt + HIDE);
    mock.timers.tick(7000 + HIDE - 1);
    assert.equal(g.phase, 'hide'); // the full hide time still runs after the intro
    mock.timers.tick(1);
    assert.equal(g.phase, 'seek');
    assert.equal(g.publicState().phaseStartsAt, Date.now() + 6000);
  } finally {
    [config.startIntroSeconds, config.phaseIntroSeconds] = saved;
  }
});

test('screens learn how long the next phase is, so an early mover\'s clock runs straight through', () => {
  const g = new Game();
  for (let i = 0; i < config.minPlayers; i++) {
    g.join(`p${i}`, `P${i}`);
    g.setMotionReady(`p${i}`, true);
  }
  g.start();
  assert.equal(g.publicState().nextPhaseSeconds, config.seekSeconds);
  g.skipPhase(); // → SEEK
  assert.equal(g.publicState().nextPhaseSeconds, config.hideSeconds);
  for (let r = 1; r < config.rounds; r++) {
    g.skipPhase();
    g.skipPhase();
  }
  assert.equal(g.phase, 'seek');
  assert.equal(g.publicState().nextPhaseSeconds, null); // last phase
});
