// Every tunable game parameter, overridable with environment variables.
const num = (name, fallback) => Number(process.env[name] ?? fallback);

export const config = {
  minPlayers: num('MIN_PLAYERS', 6),
  maxPlayers: num('MAX_PLAYERS', 10),
  maxNameLength: 16,
};
