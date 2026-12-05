// Every tunable game parameter, overridable with environment variables.
const num = (name, fallback) => Number(process.env[name] ?? fallback);

export const config = {
  minPlayers: num('MIN_PLAYERS', 6),
  maxPlayers: num('MAX_PLAYERS', 10),
  maxNameLength: 16,
  rounds: num('ROUNDS', 5),
  hideSeconds: num('HIDE_SECONDS', 60),
  seekSeconds: num('SEEK_SECONDS', 60),
  pointsPerCorrectAnswer: 10,
  pointsPerCatch: 50,
  pointsForSurviving: 50,
  // Reward for a correct answer: a waiting player may start moving this many seconds early.
  earlyReleaseSeconds: num('EARLY_RELEASE_SECONDS', 10),
  // Motion check: waiting players must stay still.
  // Players need a working motion sensor (and permission) to play. Set REQUIRE_MOTION=false
  // to test with laptops, which have no motion sensor.
  requireMotion: process.env.REQUIRE_MOTION !== 'false',
  phaseStartGraceSeconds: num('PHASE_START_GRACE_SECONDS', 3), // time to stop when a phase begins
  afterWarningGraceSeconds: num('AFTER_WARNING_GRACE_SECONDS', 5), // time to stop after a warning
};
