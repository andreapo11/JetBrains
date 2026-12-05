import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { config } from '../server/config.js';
import { CATEGORIES } from '../server/quiz.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

function startedGame(n = 10) {
  const g = new Game();
  for (let i = 0; i < n; i++) g.join(`p${i}`, `Player${i}`);
  g.start();
  return g;
}
const byRole = (g, role) => [...g.players.values()].filter((p) => p.role === role);
/** Displayed index of the right / a wrong option for a player's current question. */
const rightChoice = (p) => p.quiz.current.order.indexOf(p.quiz.current.question.answer);
const wrongChoice = (p) => (rightChoice(p) + 1) % p.quiz.current.order.length;

test('the question file has 9 types and about 100 questions', () => {
  assert.equal(CATEGORIES.length, 9);
  const total = CATEGORIES.reduce((n, c) => n + c.questions.length, 0);
  assert.ok(total >= 90, `only ${total} questions`);
});

test('during HIDE only seekers get questions; during SEEK only hiders', () => {
  const g = startedGame();
  for (const p of byRole(g, 'seeker')) assert.ok(g.viewFor(p.id).question, 'seeker should have a question in HIDE');
  for (const p of byRole(g, 'hider')) assert.equal(g.viewFor(p.id).question, null);

  g.skipPhase(); // → SEEK
  for (const p of byRole(g, 'hider')) assert.ok(g.viewFor(p.id).question, 'hider should have a question in SEEK');
  for (const p of byRole(g, 'seeker')) assert.equal(g.viewFor(p.id).question, null);
});

test('a player who is not answering this phase cannot answer', () => {
  const g = startedGame();
  const hider = byRole(g, 'hider')[0];
  assert.equal(g.answer(hider.id, 'anything', 0).ok, false);
});

test('the phone never receives the correct answer', () => {
  const g = startedGame();
  const q = g.viewFor(byRole(g, 'seeker')[0].id).question;
  assert.deepEqual(Object.keys(q).sort(), ['category', 'choices', 'code', 'codeLang', 'id', 'text']);
});

test('a correct answer gives points, the fact, and a new question', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const qid = p.quiz.current.question.id;
  const res = g.answer(p.id, qid, rightChoice(p));
  assert.equal(res.correct, true);
  assert.equal(p.score, config.pointsPerCorrectAnswer);
  assert.ok(res.fact.length > 0);
  assert.notEqual(p.quiz.current.question.id, qid);
});

test('a wrong answer gives no points and a short wait', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const res = g.answer(p.id, p.quiz.current.question.id, wrongChoice(p));
  assert.equal(res.correct, false);
  assert.equal(p.score, 0);
  assert.equal(res.waitMs, config.wrongAnswerWaitMs);
  // Too soon:
  assert.equal(g.answer(p.id, p.quiz.current.question.id, rightChoice(p)).ok, false);
  // After the wait:
  mock.timers.tick(config.wrongAnswerWaitMs);
  assert.equal(g.answer(p.id, p.quiz.current.question.id, rightChoice(p)).ok, true);
});

test('the answer shown as correct matches the shuffled options', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const { question } = p.quiz.current;
  const shown = g.viewFor(p.id).question.choices;
  const res = g.answer(p.id, question.id, rightChoice(p));
  assert.equal(shown[res.correctChoice], question.choices[question.answer]);
});

test('answering an old question is rejected', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const oldId = p.quiz.current.question.id;
  g.answer(p.id, oldId, rightChoice(p));
  assert.equal(g.answer(p.id, oldId, 0).ok, false);
});

test('a player never gets the same question twice in a game', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    const id = p.quiz.current.question.id;
    assert.ok(!seen.has(id), `repeated ${id}`);
    seen.add(id);
    g.answer(p.id, id, rightChoice(p));
  }
});

test('players answering at the same time get different question types', () => {
  const g = startedGame(10); // 5 seekers answer during HIDE
  const types = byRole(g, 'seeker').map((p) => g.viewFor(p.id).question.category);
  assert.equal(new Set(types).size, types.length, `types: ${types.join(', ')}`);
});

test('a player moves through different types, not the same one again and again', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const types = [];
  for (let i = 0; i < 9; i++) {
    types.push(p.quiz.current.categoryName);
    g.answer(p.id, p.quiz.current.question.id, rightChoice(p));
  }
  assert.equal(new Set(types).size, 9);
});

test('when the phase changes, the old question disappears', () => {
  const g = startedGame();
  const seeker = byRole(g, 'seeker')[0];
  const qid = seeker.quiz.current.question.id;
  g.skipPhase();
  assert.equal(g.viewFor(seeker.id).question, null);
  assert.equal(g.answer(seeker.id, qid, 0).ok, false);
});

test('scores are shown to the booth and reset for a new game', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  g.answer(p.id, p.quiz.current.question.id, rightChoice(p));
  assert.equal(g.publicState().players.find((x) => x.id === p.id).score, config.pointsPerCorrectAnswer);
  g.reset();
  assert.equal(p.score, 0);
});
