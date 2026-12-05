import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { config } from '../server/config.js';
import { CATEGORIES } from '../server/quiz.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

const HIDE = config.hideSeconds * 1000;
const EARLY = config.earlyReleaseSeconds * 1000;

function startedGame(n = 10) {
  const g = new Game();
  for (let i = 0; i < n; i++) {
    g.join(`p${i}`, `Player${i}`);
    g.setMotionReady(`p${i}`, true);
  }
  g.start();
  return g;
}
const byRole = (g, role) => [...g.players.values()].filter((p) => p.role === role);
/** Displayed index of the right / a wrong option for a player's current question. */
const rightChoice = (p) => p.quiz.current.order.indexOf(p.quiz.current.question.answer);
const wrongChoice = (p) => (rightChoice(p) + 1) % p.quiz.current.order.length;
const qid = (p) => p.quiz.current.question.id;

test('the question file has 9 types and about 100 questions', () => {
  assert.equal(CATEGORIES.length, 9);
  const total = CATEGORIES.reduce((n, c) => n + c.questions.length, 0);
  assert.ok(total >= 90, `only ${total} questions`);
});

test('during HIDE only seekers get a question; during SEEK only hiders', () => {
  const g = startedGame();
  for (const p of byRole(g, 'seeker')) assert.ok(g.viewFor(p.id).question);
  for (const p of byRole(g, 'hider')) assert.equal(g.viewFor(p.id).question, null);
  g.skipPhase(); // → SEEK
  for (const p of byRole(g, 'hider')) assert.ok(g.viewFor(p.id).question);
  for (const p of byRole(g, 'seeker')) assert.equal(g.viewFor(p.id).question, null);
});

test('a player who is moving cannot answer', () => {
  const g = startedGame();
  assert.equal(g.answer(byRole(g, 'hider')[0].id, 'anything', 0).ok, false);
});

test('the phone never receives the correct answer before answering', () => {
  const g = startedGame();
  const q = g.viewFor(byRole(g, 'seeker')[0].id).question;
  assert.deepEqual(Object.keys(q).sort(), ['category', 'choices', 'code', 'codeLang', 'id', 'text']);
});

test('only ONE question per waiting turn', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  assert.ok(g.answer(p.id, qid(p), rightChoice(p)).ok);
  assert.equal(g.viewFor(p.id).question, null);
  const again = g.answer(p.id, 'anything', 0);
  assert.equal(again.ok, false);
  assert.match(again.error, /already answered/);
});

test('a correct answer lets the player move 10 s before the phase ends, and gives points', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const res = g.answer(p.id, qid(p), rightChoice(p));
  assert.equal(res.correct, true);
  assert.equal(p.releaseAt, g.phaseEndsAt - EARLY);
  assert.equal(p.score, config.pointsPerCorrectAnswer);
  // The booth sees it too:
  assert.equal(g.publicState().players.find((x) => x.id === p.id).releaseAt, g.phaseEndsAt - EARLY);
});

test('a wrong answer means waiting the full time, no points', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const res = g.answer(p.id, qid(p), wrongChoice(p));
  assert.equal(res.correct, false);
  assert.equal(p.releaseAt, null);
  assert.equal(p.score, 0);
});

test('after answering, the phone sees the result: right answer and fact', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const { question, order } = p.quiz.current;
  g.answer(p.id, question.id, wrongChoice(p));
  const a = g.viewFor(p.id).answer;
  assert.equal(a.correct, false);
  assert.equal(a.correctAnswer, question.choices[question.answer]);
  assert.equal(a.chosen, question.choices[order[(order.indexOf(question.answer) + 1) % order.length]]);
  assert.equal(a.fact, question.fact);
});

test('answering in the last seconds still releases right away, never in the past', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  mock.timers.tick(HIDE - 3000); // 3 s left, less than the 10 s bonus
  g.answer(p.id, qid(p), rightChoice(p));
  assert.equal(p.releaseAt, Date.now());
});

test('each new turn brings a fresh question and clears the old result', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  const first = qid(seeker);
  g.answer(seeker.id, first, rightChoice(seeker));
  g.skipPhase(); // SEEK: seeker moves, no question, release cleared
  assert.equal(g.viewFor(seeker.id).question, null);
  assert.equal(g.viewFor(seeker.id).answer, null);
  assert.equal(seeker.releaseAt, null);
  g.skipPhase(); // round 2 HIDE: seeker waits again
  assert.ok(g.viewFor(seeker.id).question);
  assert.notEqual(qid(seeker), first);
});

test('an unanswered question disappears when the phase ends', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  const old = qid(seeker);
  g.skipPhase();
  assert.equal(g.answer(seeker.id, old, 0).ok, false);
});

test('players waiting at the same time get different question types', () => {
  const g = startedGame(10); // 5 seekers wait during HIDE
  const types = byRole(g, 'seeker').map((p) => g.viewFor(p.id).question.category);
  assert.equal(new Set(types).size, types.length, `types: ${types.join(', ')}`);
});

test('a player gets a different type each turn and never a repeated question', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  const types = [];
  const ids = new Set();
  for (let round = 1; round <= config.rounds; round++) {
    types.push(seeker.quiz.current.categoryName);
    assert.ok(!ids.has(qid(seeker)));
    ids.add(qid(seeker));
    g.skipPhase(); // → SEEK
    if (round < config.rounds) g.skipPhase(); // → next HIDE
  }
  assert.equal(new Set(types).size, types.length, `types: ${types.join(', ')}`);
});

test('scores and releases reset for a new game', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  g.answer(p.id, qid(p), rightChoice(p));
  g.reset();
  assert.equal(p.score, 0);
  assert.equal(p.releaseAt, null);
});
