// Game rules, kept free of networking so they can be tested directly.
//
//   lobby ──start──▶ playing (round 1 HIDE → SEEK → round 2 HIDE → … → round N SEEK) ──▶ ended ──reset──▶ lobby
import { config } from './config.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes like O/0, I/1
import { shuffle, newQuizState, nextQuestion, questionView } from './quiz.js';

export class Game {
  /** @param {() => void} onChange called after every state change */
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.players = new Map(); // playerId -> player
    this.#toLobby();
  }

  // ---------- lobby ----------

  join(id, rawName) {
    const name = String(rawName ?? '').trim().slice(0, config.maxNameLength);
    const existing = this.players.get(id);

    // Mid-game: only players already in this game can come back.
    if (this.status !== 'lobby') {
      if (!existing) {
        return { ok: false, code: 'in_progress', error: 'A game is in progress. You’ll join the next one automatically!' };
      }
      existing.connected = true;
      this.onChange();
      return { ok: true };
    }

    if (!name) return { ok: false, error: 'Please enter a nickname.' };
    const taken = [...this.players.values()].some(
      (p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) return { ok: false, error: `“${name}” is already taken. Try another nickname.` };

    if (existing) {
      // Same phone coming back (reload, screen unlock) or changing its nickname.
      existing.name = name;
      existing.connected = true;
      this.onChange();
      return { ok: true };
    }

    if (this.players.size >= config.maxPlayers) {
      return { ok: false, error: `The game is full (${config.maxPlayers} players). Wait for the next one!` };
    }

    this.players.set(id, {
      id,
      name,
      connected: true,
      joinedAt: Date.now(),
      role: null,
      score: 0,
      releaseAt: null,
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
    if (this.status !== 'lobby') return { ok: false, error: 'A game is already running.' };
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
    for (const p of [...this.players.values()]) if (!this.isReady(p)) this.players.delete(p.id);

    // Half hide, half seek. With an odd number the extra player seeks.
    const hiders = Math.floor(players.length / 2);
    shuffle(players).forEach((p, i) => {
      p.role = i < hiders ? 'hider' : 'seeker';
      p.score = 0;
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
        code = Array.from({ length: 4 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
      } while (used.has(code));
      used.add(code);
      p.catchCode = code;
    }

    this.status = 'playing';
    this.endReason = null;
    this.round = 1;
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
      p.score = 0;
      p.releaseAt = null;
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
  }

  #enterPhase(phase) {
    clearTimeout(this.timer);
    const seconds = phase === 'hide' ? config.hideSeconds : config.seekSeconds;
    this.phase = phase;
    this.phaseStartedAt = Date.now();
    this.phaseEndsAt = Date.now() + seconds * 1000;
    this.timer = setTimeout(() => this.#advance(), seconds * 1000);
    this.#dealQuestions();
    this.onChange();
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
    if (reason === 'time') {
      for (const p of this.players.values()) if (this.#isFreeHider(p)) p.score += config.pointsForSurviving;
    }
    this.phase = null;
    this.phaseEndsAt = null;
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
    return (this.phase === 'hide' && p.role === 'seeker') || (this.phase === 'seek' && p.role === 'hider');
  }

  /**
   * New phase: every waiting player gets ONE question. The question types are
   * shuffled and each player starts at a different type, so players answering
   * together get a mix, and each player sees a new type every turn.
   */
  #dealQuestions() {
    const takenTypes = new Set(); // types already given to someone this turn
    for (const p of shuffle([...this.players.values()])) {
      p.quiz.current = null;
      p.quiz.result = null;
      p.releaseAt = null;
      if (!this.canAnswer(p)) continue;
      p.quiz.current = nextQuestion(p.quiz, takenTypes);
      takenTypes.add(p.quiz.current.categoryIndex);
    }
  }

  /**
   * `choice` is the index of the option as shown on the phone.
   * A correct answer lets the player start moving `earlyReleaseSeconds` before the phase ends.
   */
  answer(id, questionId, choice) {
    const p = this.players.get(id);
    if (!p || !this.canAnswer(p)) return { ok: false, error: 'It’s not your turn to answer right now.' };
    const current = p.quiz.current;
    if (!current) return { ok: false, error: 'You already answered this turn’s question.' };
    if (current.question.id !== questionId) return { ok: false, error: 'That question has expired.' };

    const { question, order } = current;
    const correct = order[choice] === question.answer;
    p.quiz.current = null; // one question per turn
    if (correct) {
      p.score += config.pointsPerCorrectAnswer;
      p.releaseAt = Math.max(Date.now(), this.phaseEndsAt - config.earlyReleaseSeconds * 1000);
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
    if (now - this.phaseStartedAt < config.phaseStartGraceSeconds * 1000) return { action: 'none' };

    if (p.warnings === 0) {
      p.warnings = 1;
      p.warnedAt = now;
      this.onChange();
      return { action: 'warning' };
    }
    if (now - p.warnedAt < config.afterWarningGraceSeconds * 1000) return { action: 'none' };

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
    if (this.status !== 'playing' || p.role !== 'seeker' || p.disqualified) return false;
    if (this.phase === 'seek') return true;
    return !!(p.releaseAt && Date.now() >= p.releaseAt);
  }

  /** A seeker scanned (or typed) a hider's code. */
  catch(seekerId, rawCode) {
    const seeker = this.players.get(seekerId);
    const code = String(rawCode ?? '').trim().toUpperCase();
    if (this.status !== 'playing') return { ok: false, error: 'The game isn’t running.' };
    if (!seeker || seeker.role !== 'seeker') return { ok: false, error: 'Only seekers can catch.' };
    if (seeker.disqualified) return { ok: false, error: 'You’re disqualified.' };
    if (!this.canCatch(seeker)) return { ok: false, error: 'You can’t catch yet. Wait until you’re allowed to move.' };
    const hider = [...this.players.values()].find((p) => p.catchCode && p.catchCode === code);
    if (!hider) return { ok: false, error: 'That code doesn’t belong to any hider. Check it and try again.' };
    if (hider.caught) return { ok: false, error: `${hider.name} was already caught.` };
    if (hider.disqualified) return { ok: false, error: `${hider.name} is already out (disqualified).` };

    hider.caught = true;
    hider.caughtBy = seeker.id;
    hider.quiz.current = null;
    seeker.score += config.pointsPerCatch;
    if (!this.#checkWin()) this.onChange();
    return { ok: true, name: hider.name, points: config.pointsPerCatch };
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

  // ---------- what the screens get ----------

  publicState() {
    return {
      status: this.status,
      round: this.round,
      rounds: config.rounds,
      phase: this.phase,
      phaseEndsAt: this.phaseEndsAt,
      serverNow: Date.now(), // lets screens correct for clock differences
      winner: this.winner,
      endReason: this.endReason,
      minPlayers: config.minPlayers,
      maxPlayers: config.maxPlayers,
      requireMotion: config.requireMotion,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        // releaseAt: when a waiting player who answered correctly may start moving early.
        .map(({ id, name, connected, role, score, releaseAt, motionReady, disqualified, caught, caughtBy }) => ({
          id,
          name,
          connected,
          role,
          score,
          releaseAt,
          ready: motionReady || !config.requireMotion,
          disqualified,
          caught,
          caughtBy,
        })),
    };
  }

  viewFor(id) {
    const p = this.players.get(id);
    if (!p) return { ...this.publicState(), me: null, question: null, answer: null };
    const waiting = this.canAnswer(p);
    return {
      ...this.publicState(),
      earlyReleaseSeconds: config.earlyReleaseSeconds,
      me: {
        id: p.id,
        name: p.name,
        role: p.role,
        score: p.score,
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
