// Game rules, kept free of networking so they can be tested directly.
//
//   lobby ──start──▶ playing (round 1 HIDE → SEEK → round 2 HIDE → … → round N SEEK) ──▶ ended ──reset──▶ lobby
import { config } from './config.js';
import {
  shuffle,
  newQuizState,
  nextQuestion,
  questionView,
  revealView,
  triviaQuestion,
} from './quiz.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes like O/0, I/1

// Every player gets their own Kodee (the Kotlin mascot), shown on their phone and the booth.
// Images live in public/kodee/kodee-<name>.png.
export const KODEES = [
  'waving',
  'excited',
  'greeting',
  'pleased',
  'jumping',
  'naughty',
  'sitting',
  'electrified',
  'in-love',
  'surprised',
  'sharing',
  'welcoming',
  'winter',
  'loving',
  'shocked',
  'naughty-pose',
  'grumpy',
  'lost',
  'frightened',
  'frustrated',
  'angry',
];

export class Game {
  /** @param {() => void} onChange called after every state change */
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.players = new Map(); // playerId -> player
    this.#toLobby();
  }

  // ---------- lobby ----------

  join(id, rawName) {
    const name = String(rawName ?? '')
      .trim()
      .slice(0, config.maxNameLength);
    const existing = this.players.get(id);

    // Mid-game: only players already in this game can come back.
    if (this.status !== 'lobby') {
      if (!existing) {
        return {
          ok: false,
          code: 'in_progress',
          error:
            'A game is in progress. You’ll join the next one automatically!',
        };
      }
      existing.connected = true;
      this.onChange();
      return { ok: true };
    }

    if (!name) return { ok: false, error: 'Please enter a nickname.' };
    const taken = [...this.players.values()].some(
      (p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken)
      return {
        ok: false,
        error: `“${name}” is already taken. Try another nickname.`,
      };

    if (existing) {
      // Same phone coming back (reload, screen unlock) or changing its nickname.
      existing.name = name;
      existing.connected = true;
      this.onChange();
      return { ok: true };
    }

    if (this.players.size >= config.maxPlayers) {
      return {
        ok: false,
        error: `The game is full (${config.maxPlayers} players). Wait for the next one!`,
      };
    }

    const used = new Set([...this.players.values()].map((p) => p.kodee));
    this.players.set(id, {
      id,
      name,
      kodee:
        KODEES.find((k) => !used.has(k)) ??
        KODEES[this.players.size % KODEES.length],
      connected: true,
      joinedAt: Date.now(),
      role: null,
      releaseAt: null, // while frozen: when this player may move (their own freeze time)
      rightAnswers: 0, // this game; each one shortens every later freeze
      motionReady: false, // phone has motion access and its sensor delivers data
      warnings: 0,
      warnedAt: 0,
      disqualified: false,
      caught: false,
      caughtBy: null, // id of the seeker who caught this hider
      catchCode: null, // hiders only: what a seeker scans to catch them
      quiz: newQuizState(),
    });
    this.onChange();
    return { ok: true };
  }

  /** The player's last open page went away. */
  disconnect(id) {
    const p = this.players.get(id);
    if (!p) return;
    // In the lobby, leaving frees the spot. During a game the player keeps their place.
    if (this.status === 'lobby') this.players.delete(id);
    else p.connected = false;
    this.onChange();
  }

  // ---------- game flow ----------

  /** Can this player take part in the next game? */
  isReady(p) {
    return p.connected && (p.motionReady || !config.requireMotion);
  }

  /** The phone reports whether its motion check works (permission given + sensor data arriving). */
  setMotionReady(id, ready) {
    const p = this.players.get(id);
    if (!p || p.motionReady === !!ready) return;
    p.motionReady = !!ready;
    this.onChange();
  }

  start() {
    if (this.status !== 'lobby')
      return { ok: false, error: 'A game is already running.' };
    const players = [...this.players.values()].filter((p) => this.isReady(p));
    if (players.length < config.minPlayers) {
      return {
        ok: false,
        error: config.requireMotion
          ? `At least ${config.minPlayers} players with the motion check turned on are needed.`
          : `At least ${config.minPlayers} players are needed.`,
      };
    }
    // Players who aren't ready sit this game out; they can join the next one.
    for (const p of [...this.players.values()])
      if (!this.isReady(p)) this.players.delete(p.id);

    // Half hide, half seek. With an odd number the extra player hides.
    const hiders = Math.ceil(players.length / 2);
    shuffle(players).forEach((p, i) => {
      p.role = i < hiders ? 'hider' : 'seeker';
      p.rightAnswers = 0;
      p.warnings = 0;
      p.disqualified = false;
      p.caught = false;
      p.caughtBy = null;
      p.catchCode = null;
      p.quiz = newQuizState();
    });

    // Every hider gets a unique code to show when found.
    const used = new Set();
    for (const p of players.filter((x) => x.role === 'hider')) {
      let code;
      do {
        code = Array.from(
          { length: 4 },
          () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)],
        ).join('');
      } while (used.has(code));
      used.add(code);
      p.catchCode = code;
    }

    this.status = 'playing';
    this.endReason = null;
    this.round = 1;
    this.quiz = newQuizState(); // the team question history for this game
    this.teamQuestion = null;
    this.reveal = null;
    this.#enterPhase('hide');
    return { ok: true };
  }

  /** Staff/demo control: jump to the next phase now. */
  skipPhase() {
    if (this.status === 'playing') this.#advance();
  }

  /** Back to the lobby. Players still connected stay for the next game. */
  reset() {
    for (const [id, p] of this.players) {
      if (!p.connected) {
        this.players.delete(id);
        continue;
      }
      p.role = null;
      p.releaseAt = null;
      p.rightAnswers = 0;
      p.warnings = 0;
      p.disqualified = false;
      p.caught = false;
      p.caughtBy = null;
      p.catchCode = null;
      p.quiz = newQuizState();
    }
    this.#toLobby();
    this.onChange();
  }

  #toLobby() {
    clearTimeout(this.timer);
    this.status = 'lobby';
    this.round = 0;
    this.phase = null;
    this.phaseEndsAt = null;
    this.winner = null;
    this.endReason = null;
    this.teamQuestion = null;
    this.reveal = null;
  }

  #enterPhase(phase) {
    clearTimeout(this.timer);
    const seconds = phase === 'hide' ? config.hideSeconds : config.seekSeconds;
    const first = this.round === 1 && phase === 'hide';
    const intro =
      (first ? config.startIntroSeconds : config.phaseIntroSeconds) * 1000;
    this.phase = phase;
    this.phaseSeconds = seconds;
    // The clock starts after the screens' transition (players can't move yet).
    this.phaseStartedAt = Date.now() + intro;
    this.phaseEndsAt = this.phaseStartedAt + seconds * 1000;
    this.timer = setTimeout(() => this.#advance(), intro + seconds * 1000);
    this.#revealLastQuestion();
    this.#dealQuestions();
    this.onChange();
  }

  #nextPhaseSeconds() {
    if (this.status !== 'playing') return null;
    if (this.phase === 'seek' && this.round >= config.rounds) return null; // last phase
    return this.phase === 'hide' ? config.seekSeconds : config.hideSeconds;
  }

  #advance() {
    if (this.phase === 'hide') return this.#enterPhase('seek');
    if (this.round >= config.rounds) return this.#end('hiders', 'time'); // time is up: hiders survived
    this.round++;
    this.#enterPhase('hide');
  }

  #end(winner, reason) {
    clearTimeout(this.timer);
    this.status = 'ended';
    this.winner = winner;
    this.endReason = reason;
    this.phase = null;
    this.phaseEndsAt = null;
    this.teamQuestion = null;
    for (const p of this.players.values()) {
      p.quiz.current = null;
      p.releaseAt = null;
    }
    this.onChange();
  }

  // ---------- quiz ----------

  /** Seekers answer while hiders hide; hiders answer while seekers seek. */
  canAnswer(p) {
    if (this.status !== 'playing' || p.disqualified || p.caught) return false;
    return (
      (this.phase === 'hide' && p.role === 'seeker') ||
      (this.phase === 'seek' && p.role === 'hider')
    );
  }

  /**
   * New phase: the whole waiting team gets the SAME question, which the booth
   * also shows. Each phase brings a new type and the game never repeats a question.
   */
  #dealQuestions() {
    this.teamQuestion = nextQuestion(this.quiz);
    this.phaseAnswers = { answered: 0, correct: 0, asked: 0 };
    for (const p of this.players.values()) {
      p.quiz.current = null;
      p.quiz.result = null;
      p.releaseAt = null;
      if (!this.canAnswer(p)) continue;
      p.quiz.current = this.teamQuestion;
      p.releaseAt = this.#releaseTime(p); // earlier right answers already shorten this freeze
      this.phaseAnswers.asked++;
    }
  }

  /**
   * When a frozen player may move: the phase time minus `earlyReleaseSeconds` for every right
   * answer this game, but never less than `minFreezeSeconds`. null = the whole phase.
   */
  #releaseTime(p) {
    if (!p.rightAnswers) return null;
    const freeze = Math.max(
      config.minFreezeSeconds,
      this.phaseSeconds - p.rightAnswers * config.earlyReleaseSeconds,
    );
    return freeze >= this.phaseSeconds
      ? null
      : this.phaseStartedAt + freeze * 1000;
  }

  /** When a phase ends the booth shows the right answer, its fact and how the team did. */
  #revealLastQuestion() {
    this.reveal = this.teamQuestion
      ? {
          ...revealView(this.teamQuestion),
          ...this.phaseAnswers,
          team: this.phase === 'seek' ? 'seeker' : 'hider',
        } // this.phase is already the NEW phase
      : null;
  }

  /**
   * `choice` is the index of the option as shown on the phone.
   * A right answer cuts `earlyReleaseSeconds` off this freeze and every later one.
   */
  answer(id, questionId, choice) {
    const p = this.players.get(id);
    if (!p || !this.canAnswer(p))
      return { ok: false, error: 'It’s not your turn to answer right now.' };
    const current = p.quiz.current;
    if (!current)
      return { ok: false, error: 'You already answered this turn’s question.' };
    if (current.question.id !== questionId)
      return { ok: false, error: 'That question has expired.' };

    const { question, order } = current;
    if (!Number.isInteger(choice) || choice < 0 || choice >= order.length)
      return { ok: false, error: 'Pick one of the answers.' };
    const correct = order[choice] === question.answer;
    p.quiz.current = null; // one question per turn
    this.phaseAnswers.answered++;
    if (correct) this.phaseAnswers.correct++;
    if (correct) {
      p.rightAnswers++;
      const at = this.#releaseTime(p);
      if (at !== null) p.releaseAt = Math.max(Date.now(), at);
    }
    p.quiz.result = {
      correct,
      category: current.categoryName,
      text: question.text,
      code: question.code ?? null,
      chosen: question.choices[order[choice]] ?? null,
      correctAnswer: question.choices[question.answer],
      fact: question.fact,
    };
    this.onChange();
    return { ok: true, correct };
  }

  // ---------- motion check ----------

  /** Waiting players must stay still until the phase ends, or until their early release. */
  mustStayStill(p) {
    if (!this.canAnswer(p)) return false;
    return !(p.releaseAt && Date.now() >= p.releaseAt);
  }

  /**
   * The phone detected walking. First time: a warning. Walking again later: disqualified.
   * (What disqualification means for the game is decided in a later stage; for now the
   * player is told, and can't answer questions any more.)
   */
  reportMovement(id) {
    const p = this.players.get(id);
    if (!p || !this.mustStayStill(p)) return { action: 'none' };
    const now = Date.now();
    if (now - this.phaseStartedAt < config.phaseStartGraceSeconds * 1000)
      return { action: 'none' };

    if (p.warnings === 0) {
      p.warnings = 1;
      p.warnedAt = now;
      this.onChange();
      return { action: 'warning' };
    }
    if (now - p.warnedAt < config.afterWarningGraceSeconds * 1000)
      return { action: 'none' };

    p.disqualified = true;
    p.quiz.current = null;
    if (!this.#checkWin()) this.onChange();
    return { action: 'disqualified' };
  }

  // ---------- catching ----------

  #isFreeHider(p) {
    return p.role === 'hider' && !p.caught && !p.disqualified;
  }

  /** Seekers may catch whenever they may move: during SEEK, or after their early release in HIDE. */
  canCatch(p) {
    if (this.status !== 'playing' || p.role !== 'seeker' || p.disqualified)
      return false;
    if (this.phase === 'seek') return true;
    return !!(p.releaseAt && Date.now() >= p.releaseAt);
  }

  /** A seeker scanned (or typed) a hider's code. */
  catch(seekerId, rawCode) {
    const seeker = this.players.get(seekerId);
    const code = String(rawCode ?? '')
      .trim()
      .toUpperCase();
    if (this.status !== 'playing')
      return { ok: false, error: 'The game isn’t running.' };
    if (!seeker || seeker.role !== 'seeker')
      return { ok: false, error: 'Only seekers can catch.' };
    if (seeker.disqualified)
      return { ok: false, error: 'You’re disqualified.' };
    if (!this.canCatch(seeker))
      return {
        ok: false,
        error: 'You can’t catch yet. Wait until you’re allowed to move.',
      };
    const hider = [...this.players.values()].find(
      (p) => p.catchCode && p.catchCode === code,
    );
    if (!hider)
      return {
        ok: false,
        error: 'That code doesn’t belong to any hider. Check it and try again.',
      };
    if (hider.caught)
      return { ok: false, error: `${hider.name} was already caught.` };
    if (hider.disqualified)
      return {
        ok: false,
        error: `${hider.name} is already out (disqualified).`,
      };

    hider.caught = true;
    hider.caughtBy = seeker.id;
    hider.quiz.current = null;
    if (!this.#checkWin()) this.onChange();
    return { ok: true, name: hider.name };
  }

  /** Ends the game early if one team has nobody left. Returns true if it ended. */
  #checkWin() {
    if (this.status !== 'playing') return false;
    const all = [...this.players.values()];
    if (!all.some((p) => this.#isFreeHider(p))) {
      this.#end('seekers', 'all-caught');
      return true;
    }
    if (!all.some((p) => p.role === 'seeker' && !p.disqualified)) {
      this.#end('hiders', 'seekers-out');
      return true;
    }
    return false;
  }

  // ---------- the booth's question loop ----------

  /**
   * A random question with its answer, for spectators at the booth. Never the question
   * the waiting team is answering right now, and no repeats among the last few.
   */
  trivia() {
    this.recentTrivia ??= [];
    const exclude = new Set(this.recentTrivia);
    if (this.teamQuestion) exclude.add(this.teamQuestion.question.id);
    const q = triviaQuestion(exclude);
    this.recentTrivia = [...this.recentTrivia, q.id].slice(-20);
    return q;
  }

  // ---------- what the screens get ----------

  publicState() {
    return {
      status: this.status,
      round: this.round,
      rounds: config.rounds,
      phase: this.phase,
      phaseStartsAt: this.phaseStartedAt, // the countdown starts here, after the transition
      phaseEndsAt: this.phaseEndsAt,
      // How long the NEXT phase is (null in the last phase). A player released early keeps
      // moving into the next phase, so their clock runs straight through it.
      nextPhaseSeconds: this.#nextPhaseSeconds(),
      serverNow: Date.now(), // lets screens correct for clock differences
      winner: this.winner,
      endReason: this.endReason,
      minPlayers: config.minPlayers,
      maxPlayers: config.maxPlayers,
      requireMotion: config.requireMotion,
      // The waiting team's question (never with the answer) and how many have answered so far.
      teamQuestion:
        this.status === 'playing' && this.teamQuestion
          ? questionView(this.teamQuestion)
          : null,
      answered: this.phaseAnswers?.answered ?? 0,
      waitingCount:
        this.status === 'playing'
          ? [...this.players.values()].filter((p) => this.canAnswer(p)).length
          : 0,
      // The previous phase's question with its answer, shown on the booth during the phase change.
      reveal: this.status === 'playing' ? this.reveal : null,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        // releaseAt: when a waiting player who answered correctly may start moving early.
        .map(
          ({
            id,
            name,
            kodee,
            connected,
            role,
            releaseAt,
            motionReady,
            disqualified,
            caught,
            caughtBy,
          }) => ({
            id,
            name,
            kodee,
            connected,
            role,
            releaseAt,
            ready: motionReady || !config.requireMotion,
            disqualified,
            caught,
            caughtBy,
          }),
        ),
    };
  }

  viewFor(id) {
    const p = this.players.get(id);
    if (!p)
      return { ...this.publicState(), me: null, question: null, answer: null };
    const waiting = this.canAnswer(p);
    return {
      ...this.publicState(),
      earlyReleaseSeconds: config.earlyReleaseSeconds,
      me: {
        id: p.id,
        name: p.name,
        kodee: p.kodee,
        role: p.role,
        waiting,
        releaseAt: p.releaseAt,
        warnings: p.warnings,
        disqualified: p.disqualified,
        caught: p.caught,
        caughtBy: p.caughtBy,
        catchCode: p.catchCode,
      },
      phaseStartedAt: this.phaseStartedAt,
      phaseStartGraceSeconds: config.phaseStartGraceSeconds,
      question: waiting && p.quiz.current ? questionView(p.quiz.current) : null,
      answer: waiting ? p.quiz.result : null,
    };
  }
}
