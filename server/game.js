// Game rules, kept free of networking so they can be tested directly.
//
//   lobby ──start──▶ playing (round 1 HIDE → SEEK → round 2 HIDE → … → round N SEEK) ──▶ ended ──reset──▶ lobby
import { config } from './config.js';

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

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

    this.players.set(id, { id, name, connected: true, joinedAt: Date.now(), role: null });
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

  start() {
    if (this.status !== 'lobby') return { ok: false, error: 'A game is already running.' };
    const players = [...this.players.values()].filter((p) => p.connected);
    if (players.length < config.minPlayers) {
      return { ok: false, error: `At least ${config.minPlayers} players are needed.` };
    }

    // Half hide, half seek. With an odd number the extra player seeks.
    const hiders = Math.floor(players.length / 2);
    shuffle(players).forEach((p, i) => (p.role = i < hiders ? 'hider' : 'seeker'));

    this.status = 'playing';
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
      if (!p.connected) this.players.delete(id);
      else p.role = null;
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
  }

  #enterPhase(phase) {
    clearTimeout(this.timer);
    const seconds = phase === 'hide' ? config.hideSeconds : config.seekSeconds;
    this.phase = phase;
    this.phaseEndsAt = Date.now() + seconds * 1000;
    this.timer = setTimeout(() => this.#advance(), seconds * 1000);
    this.onChange();
  }

  #advance() {
    if (this.phase === 'hide') return this.#enterPhase('seek');
    if (this.round >= config.rounds) return this.#end('hiders'); // time is up: hiders survived
    this.round++;
    this.#enterPhase('hide');
  }

  #end(winner) {
    clearTimeout(this.timer);
    this.status = 'ended';
    this.winner = winner;
    this.phase = null;
    this.phaseEndsAt = null;
    this.onChange();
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
      minPlayers: config.minPlayers,
      maxPlayers: config.maxPlayers,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map(({ id, name, connected, role }) => ({ id, name, connected, role })),
    };
  }

  viewFor(id) {
    const p = this.players.get(id);
    return { ...this.publicState(), me: p ? { id: p.id, name: p.name, role: p.role } : null };
  }
}
