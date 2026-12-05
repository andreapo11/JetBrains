// Loads the quiz questions and hands them out so that:
//  - each player never sees the same question twice in a game,
//  - players answering at the same time get different question types,
//  - the order of the answer options is shuffled every time.
import { readFileSync } from 'node:fs';

export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Read and sanity-check the question file, so editing mistakes fail loudly at startup. */
export function loadCategories(path = new URL('./questions.json', import.meta.url)) {
  const { categories } = JSON.parse(readFileSync(path, 'utf8'));
  const ids = new Set();
  for (const c of categories) {
    for (const q of c.questions) {
      const where = `questions.json → ${c.id} → ${q.id}`;
      if (ids.has(q.id)) throw new Error(`Duplicate question id: ${where}`);
      ids.add(q.id);
      if (!q.text || !q.fact) throw new Error(`Missing text or fact: ${where}`);
      if (!Array.isArray(q.choices) || q.choices.length < 2) throw new Error(`Needs at least 2 choices: ${where}`);
      if (!(q.answer >= 0 && q.answer < q.choices.length)) throw new Error(`Answer index out of range: ${where}`);
    }
  }
  return categories;
}

export const CATEGORIES = loadCategories();

/** Fresh per-player quiz state. */
export const newQuizState = () => ({
  asked: new Set(), // question ids already seen this game
  typesSeen: new Set(), // category indices this player had (resets after all types)
  current: null, // { question, categoryName, categoryIndex, order }: this turn's unanswered question
  result: null, // how this turn's question went, once answered
});

/**
 * Pick a player's question for this turn.
 * Prefers a type the player hasn't had yet AND that no other player waiting
 * right now has (`takenTypes`), so types vary per player and per turn.
 */
export function nextQuestion(quiz, takenTypes = new Set()) {
  if (quiz.typesSeen.size >= CATEGORIES.length) quiz.typesSeen.clear();
  const hasFresh = (i) => CATEGORIES[i].questions.some((q) => !quiz.asked.has(q.id));
  const all = shuffle(CATEGORIES.map((_, i) => i)).filter(hasFresh);
  if (!all.length) {
    quiz.asked.clear(); // seen everything (very long game): start over
    return nextQuestion(quiz, takenTypes);
  }
  const pick =
    all.find((i) => !quiz.typesSeen.has(i) && !takenTypes.has(i)) ??
    all.find((i) => !quiz.typesSeen.has(i)) ??
    all.find((i) => !takenTypes.has(i)) ??
    all[0];

  const category = CATEGORIES[pick];
  const fresh = category.questions.filter((q) => !quiz.asked.has(q.id));
  const question = fresh[Math.floor(Math.random() * fresh.length)];
  quiz.asked.add(question.id);
  quiz.typesSeen.add(pick);
  // order[displayedIndex] = original index, so options appear in a new order each time.
  const order = shuffle(question.choices.map((_, i) => i));
  return { question, categoryName: category.name, categoryIndex: pick, order };
}

/** What the phone gets: never includes the correct answer. */
export function questionView(current) {
  const { question: q, categoryName, order } = current;
  return {
    id: q.id,
    category: categoryName,
    text: q.text,
    code: q.code ?? null,
    codeLang: q.codeLang ?? null,
    choices: order.map((i) => q.choices[i]),
  };
}
