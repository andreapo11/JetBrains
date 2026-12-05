// Game rules, kept free of networking so they can be tested directly.
import { config } from './config.js';

export class Game {
  /** @param {() => void} onChange called after every state change */
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.status = 'lobby';
    this.players = new Map(); // playerId -> player
  }

  join(id, rawName) {
    const name = String(rawName ?? '').trim().slice(0, config.maxNameLength);
    if (!name) return { ok: false, error: 'Please enter a nickname.' };

    const taken = [...this.players.values()].some(
      (p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) return { ok: false, error: `“${name}” is already taken. Try another nickname.` };

    const existing = this.players.get(id);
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

    this.players.set(id, { id, name, connected: true, joinedAt: Date.now() });
    this.onChange();
    return { ok: true };
  }

  /** The player's last open page went away. */
  disconnect(id) {
    if (!this.players.has(id)) return;
    // In the lobby, leaving frees the spot. (Mid-game handling comes in later stages.)
    if (this.status === 'lobby') this.players.delete(id);
    else this.players.get(id).connected = false;
    this.onChange();
  }

  publicState() {
    return {
      status: this.status,
      minPlayers: config.minPlayers,
      maxPlayers: config.maxPlayers,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map(({ id, name, connected }) => ({ id, name, connected })),
    };
  }

  viewFor(id) {
    const p = this.players.get(id);
    return { ...this.publicState(), me: p ? { id: p.id, name: p.name } : null };
  }
}
