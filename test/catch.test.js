import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { config } from '../server/config.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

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
function wait(ms) {
  for (let left = ms; left > 0; left -= 1000) mock.timers.tick(Math.min(1000, left));
}
function disqualify(g, p) {
  wait(config.phaseStartGraceSeconds * 1000);
  g.reportMovement(p.id);
  wait(config.afterWarningGraceSeconds * 1000);
  return g.reportMovement(p.id);
}

test('every hider gets a unique 4-character code; seekers get none', () => {
  const g = startedGame(10);
  const codes = byRole(g, 'hider').map((p) => p.catchCode);
  assert.ok(codes.every((c) => /^[A-Z2-9]{4}$/.test(c)));
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(byRole(g, 'seeker').every((p) => p.catchCode === null));
});

test('only the hider sees their own code', () => {
  const g = startedGame();
  const [hider] = byRole(g, 'hider');
  const [seeker] = byRole(g, 'seeker');
  assert.equal(g.viewFor(hider.id).me.catchCode, hider.catchCode);
  assert.ok(!JSON.stringify(g.viewFor(seeker.id)).includes(hider.catchCode));
  assert.ok(!JSON.stringify(g.publicState()).includes(hider.catchCode));
});

test('seekers cannot catch while they must stand still (HIDE)', () => {
  const g = startedGame();
  const res = g.catch(byRole(g, 'seeker')[0].id, byRole(g, 'hider')[0].catchCode);
  assert.equal(res.ok, false);
  assert.match(res.error, /allowed to move/);
});

test('a seeker can catch during SEEK: hider out, +50 points', () => {
  const g = startedGame();
  const [seeker] = byRole(g, 'seeker');
  const [hider] = byRole(g, 'hider');
  g.skipPhase();
  const res = g.catch(seeker.id, hider.catchCode.toLowerCase()); // typed in lowercase is fine
  assert.equal(res.ok, true);
  assert.equal(res.name, hider.name);
  assert.equal(hider.caught, true);
  assert.equal(hider.caughtBy, seeker.id);
  assert.equal(seeker.score, config.pointsPerCatch);
});

test('a seeker can catch during the early start they earned in HIDE', () => {
  const g = startedGame();
  const [seeker] = byRole(g, 'seeker');
  g.answer(seeker.id, seeker.quiz.current.question.id, rightChoice(seeker));
  wait(config.hideSeconds * 1000 - config.earlyReleaseSeconds * 1000);
  assert.equal(g.phase, 'hide');
  assert.equal(g.catch(seeker.id, byRole(g, 'hider')[0].catchCode).ok, true);
});

test('wrong code, already caught, hiders catching: all refused', () => {
  const g = startedGame();
  const [s1, s2] = byRole(g, 'seeker');
  const [h1, h2] = byRole(g, 'hider');
  g.skipPhase();
  assert.match(g.catch(s1.id, 'ZZZZ').error, /doesn’t belong/);
  g.catch(s1.id, h1.catchCode);
  assert.match(g.catch(s2.id, h1.catchCode).error, /already caught/);
  assert.match(g.catch(h2.id, h1.catchCode).error, /Only seekers/);
});

test('caught hiders get no more questions and no motion check', () => {
  const g = startedGame();
  const [seeker] = byRole(g, 'seeker');
  const [hider] = byRole(g, 'hider');
  g.skipPhase(); // SEEK: hiders would answer
  g.catch(seeker.id, hider.catchCode);
  assert.equal(g.viewFor(hider.id).question, null);
  assert.equal(g.mustStayStill(hider), false);
});

test('seekers win the moment every hider is caught', () => {
  const g = startedGame();
  const [seeker] = byRole(g, 'seeker');
  g.skipPhase();
  for (const h of byRole(g, 'hider')) g.catch(seeker.id, h.catchCode);
  assert.equal(g.status, 'ended');
  assert.equal(g.winner, 'seekers');
  assert.equal(g.endReason, 'all-caught');
});

test('a disqualified hider counts as out: catching the rest wins for seekers', () => {
  const g = startedGame();
  const [seeker] = byRole(g, 'seeker');
  const [h1, ...rest] = byRole(g, 'hider');
  g.skipPhase(); // SEEK: hiders must stand still
  disqualify(g, h1);
  assert.match(g.catch(seeker.id, h1.catchCode).error, /disqualified/);
  for (const h of rest) g.catch(seeker.id, h.catchCode);
  assert.equal(g.winner, 'seekers');
});

test('a disqualified seeker cannot catch', () => {
  const g = startedGame();
  const [seeker] = byRole(g, 'seeker');
  disqualify(g, seeker); // HIDE: seekers must stand still
  g.skipPhase();
  assert.match(g.catch(seeker.id, byRole(g, 'hider')[0].catchCode).error, /disqualified/);
});

test('hiders win at once if every seeker is disqualified', () => {
  const g = startedGame();
  wait(config.phaseStartGraceSeconds * 1000);
  for (const s of byRole(g, 'seeker')) g.reportMovement(s.id);
  wait(config.afterWarningGraceSeconds * 1000);
  for (const s of byRole(g, 'seeker')) g.reportMovement(s.id);
  assert.equal(g.status, 'ended');
  assert.equal(g.winner, 'hiders');
  assert.equal(g.endReason, 'seekers-out');
});

test('when time runs out, hiders win and every free hider gets +50', () => {
  const g = startedGame();
  const [seeker] = byRole(g, 'seeker');
  const [caught, free] = byRole(g, 'hider');
  g.skipPhase();
  g.catch(seeker.id, caught.catchCode);
  for (let i = 0; i < config.rounds * 2; i++) if (g.status === 'playing') g.skipPhase();
  assert.equal(g.winner, 'hiders');
  assert.equal(g.endReason, 'time');
  assert.equal(free.score, config.pointsForSurviving);
  assert.equal(caught.score, 0);
});

test('the booth sees who was caught and by whom; a new game resets it', () => {
  const g = startedGame();
  const [seeker] = byRole(g, 'seeker');
  const [hider] = byRole(g, 'hider');
  g.skipPhase();
  g.catch(seeker.id, hider.catchCode);
  const seen = g.publicState().players.find((p) => p.id === hider.id);
  assert.equal(seen.caught, true);
  assert.equal(seen.caughtBy, seeker.id);
  g.reset();
  assert.equal(hider.caught, false);
  assert.equal(hider.catchCode, null);
});
