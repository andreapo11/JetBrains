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

test('a correct answer lets the player move 10 s before the phase ends', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const res = g.answer(p.id, qid(p), rightChoice(p));
  assert.equal(res.correct, true);
  assert.equal(p.releaseAt, g.phaseEndsAt - EARLY);
  // The booth sees it too:
  assert.equal(g.publicState().players.find((x) => x.id === p.id).releaseAt, g.phaseEndsAt - EARLY);
});

test('a wrong answer means waiting the full time', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const res = g.answer(p.id, qid(p), wrongChoice(p));
  assert.equal(res.correct, false);
  assert.equal(p.releaseAt, null);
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

test('the whole waiting team shares one question, which the booth also sees without the answer', () => {
  const g = startedGame(10); // 5 seekers wait during HIDE
  const ids = byRole(g, 'seeker').map((p) => g.viewFor(p.id).question.id);
  assert.equal(new Set(ids).size, 1);
  const booth = g.publicState().teamQuestion;
  assert.equal(booth.id, ids[0]);
  assert.equal('answer' in booth, false);
  assert.equal('fact' in booth, false);
});

test('when a phase ends the booth gets the answer, the fact and how the team did', () => {
  const g = startedGame(10);
  assert.equal(g.publicState().reveal, null); // nothing to reveal in the first phase
  const [a, b] = byRole(g, 'seeker');
  const q = a.quiz.current;
  g.answer(a.id, q.question.id, rightChoice(a));
  g.answer(b.id, q.question.id, wrongChoice(b));
  assert.equal(g.publicState().answered, 2);
  g.skipPhase(); // → SEEK
  const r = g.publicState().reveal;
  assert.equal(r.id, q.question.id);
  assert.equal(r.choices[r.answer], q.question.choices[q.question.answer]);
  assert.equal(r.fact, q.question.fact);
  assert.deepEqual([r.team, r.asked, r.answered, r.correct], ['seeker', 5, 2, 1]);
  assert.notEqual(g.publicState().teamQuestion.id, q.question.id); // hiders get a new one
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

test('early releases reset for a new game', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  g.answer(p.id, qid(p), rightChoice(p));
  g.reset();
  assert.equal(p.releaseAt, null);
});

test('an invalid choice is rejected and does not use up the question', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const id = qid(p);
  for (const bad of [NaN, -1, 4, 1.5]) assert.equal(g.answer(p.id, id, bad).ok, false);
  assert.ok(p.quiz.current); // still unanswered
  assert.equal(g.answer(p.id, id, rightChoice(p)).correct, true);
});

test('right answers add up: every later freeze starts shorter', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  const freeze = () => (p.releaseAt - g.phaseStartedAt) / 1000;
  assert.equal(p.releaseAt, null); // no right answers yet: the whole phase
  g.answer(p.id, qid(p), rightChoice(p));
  assert.equal(freeze(), config.hideSeconds - config.earlyReleaseSeconds);
  g.skipPhase(); // SEEK: the seeker moves
  g.skipPhase(); // round 2 HIDE: frozen again, already shorter
  assert.equal(freeze(), config.hideSeconds - config.earlyReleaseSeconds);
  g.answer(p.id, qid(p), rightChoice(p));
  assert.equal(freeze(), config.hideSeconds - 2 * config.earlyReleaseSeconds);
});

test('a freeze never gets shorter than the minimum', () => {
  const g = startedGame();
  const p = byRole(g, 'seeker')[0];
  p.rightAnswers = 100;
  g.skipPhase();
  g.skipPhase(); // round 2 HIDE
  assert.equal((p.releaseAt - g.phaseStartedAt) / 1000, config.minFreezeSeconds);
});

test('the booth question loop never shows the team\'s current question, and has the answer', () => {
  const g = startedGame();
  const current = byRole(g, 'seeker')[0].quiz.current.question.id;
  for (let i = 0; i < 50; i++) {
    const t = g.trivia();
    assert.notEqual(t.id, current);
    assert.ok(t.choices.length >= 2);
    assert.ok(t.answer >= 0 && t.answer < t.choices.length);
  }
});
