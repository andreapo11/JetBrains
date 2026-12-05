import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { config } from '../server/config.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

const START_GRACE = config.phaseStartGraceSeconds * 1000;
const WARN_GRACE = config.afterWarningGraceSeconds * 1000;

function startedGame(n = 6) {
  const g = new Game();
  for (let i = 0; i < n; i++) {
    g.join(`p${i}`, `Player${i}`);
    g.setMotionReady(`p${i}`, true);
  }
  g.start();
  return g;
}
const byRole = (g, role) => [...g.players.values()].filter((p) => p.role === role);
const rightChoice = (p) => p.quiz.current.order.indexOf(p.quiz.current.question.answer);

test('waiting players must stay still; moving players may move', () => {
  const g = startedGame(); // HIDE: seekers wait, hiders move
  assert.ok(byRole(g, 'seeker').every((p) => g.mustStayStill(p)));
  assert.ok(byRole(g, 'hider').every((p) => !g.mustStayStill(p)));
  g.skipPhase(); // SEEK: hiders wait, seekers move
  assert.ok(byRole(g, 'hider').every((p) => g.mustStayStill(p)));
  assert.ok(byRole(g, 'seeker').every((p) => !g.mustStayStill(p)));
});

test('walking right as a phase starts is forgiven (time to stop)', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  assert.equal(g.reportMovement(seeker.id).action, 'none');
  assert.equal(seeker.warnings, 0);
});

test('first time walking: a warning; walking again later: disqualified', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  mock.timers.tick(START_GRACE);
  assert.equal(g.reportMovement(seeker.id).action, 'warning');
  assert.equal(g.viewFor(seeker.id).me.warnings, 1);
  mock.timers.tick(WARN_GRACE);
  assert.equal(g.reportMovement(seeker.id).action, 'disqualified');
  assert.equal(g.viewFor(seeker.id).me.disqualified, true);
});

test('after a warning there is a moment to stop before it counts again', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  mock.timers.tick(START_GRACE);
  g.reportMovement(seeker.id);
  mock.timers.tick(WARN_GRACE - 1000);
  assert.equal(g.reportMovement(seeker.id).action, 'none');
  assert.equal(seeker.disqualified, false);
});

test('the warning counts for the whole game, not just one phase', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  mock.timers.tick(START_GRACE);
  g.reportMovement(seeker.id); // warning in round 1 HIDE
  g.skipPhase(); // SEEK
  g.skipPhase(); // round 2 HIDE
  mock.timers.tick(Math.max(START_GRACE, WARN_GRACE));
  assert.equal(g.reportMovement(seeker.id).action, 'disqualified');
});

test('moving players are never warned', () => {
  const g = startedGame();
  const hider = byRole(g, 'hider')[0];
  mock.timers.tick(START_GRACE);
  assert.equal(g.reportMovement(hider.id).action, 'none');
});

test('after an earned early release, the player may walk', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  g.answer(seeker.id, seeker.quiz.current.question.id, rightChoice(seeker));
  mock.timers.tick(config.hideSeconds * 1000 - config.earlyReleaseSeconds * 1000);
  assert.equal(g.mustStayStill(seeker), false);
  assert.equal(g.reportMovement(seeker.id).action, 'none');
});

test('...but not before the release time', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  g.answer(seeker.id, seeker.quiz.current.question.id, rightChoice(seeker));
  mock.timers.tick(START_GRACE);
  assert.equal(g.reportMovement(seeker.id).action, 'warning');
});

test('a disqualified player gets no more questions', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  mock.timers.tick(START_GRACE);
  g.reportMovement(seeker.id);
  mock.timers.tick(WARN_GRACE);
  g.reportMovement(seeker.id);
  assert.equal(g.viewFor(seeker.id).question, null);
  g.skipPhase();
  g.skipPhase(); // next HIDE
  assert.equal(g.viewFor(seeker.id).question, null);
});

test('warnings and disqualification reset for a new game', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  mock.timers.tick(START_GRACE);
  g.reportMovement(seeker.id);
  mock.timers.tick(WARN_GRACE);
  g.reportMovement(seeker.id);
  g.reset();
  assert.equal(seeker.warnings, 0);
  assert.equal(seeker.disqualified, false);
});
