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
  slot: 0, // position in the phase's category rotation
  current: null, // { question, categoryName, order }
  lockedUntil: 0,
});

/**
 * Pick the next question for a player.
 * `rotation` is the phase's shuffled list of category indices; each player starts at a
 * different slot and moves one step per question, so players are spread across types.
 */
export function nextQuestion(quiz, rotation) {
  for (let step = 0; step < rotation.length; step++) {
    const category = CATEGORIES[rotation[(quiz.slot + step) % rotation.length]];
    const fresh = category.questions.filter((q) => !quiz.asked.has(q.id));
    if (!fresh.length) continue;
    const question = fresh[Math.floor(Math.random() * fresh.length)];
    quiz.slot += step + 1;
    quiz.asked.add(question.id);
    // order[displayedIndex] = original index, so options appear in a new order each time.
    const order = shuffle(question.choices.map((_, i) => i));
    return { question, categoryName: category.name, order };
  }
  // Seen everything (very long game): start over.
  quiz.asked.clear();
  return nextQuestion(quiz, rotation);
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
