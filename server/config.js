// Every tunable game parameter, overridable with environment variables.
const num = (name, fallback) => Number(process.env[name] ?? fallback);

export const config = {
  minPlayers: num('MIN_PLAYERS', 6),
  maxPlayers: num('MAX_PLAYERS', 10),
  maxNameLength: 16,
  rounds: num('ROUNDS', 5),
  hideSeconds: num('HIDE_SECONDS', 60),
  seekSeconds: num('SEEK_SECONDS', 60),
  // Reward for a correct answer: your freeze is this many seconds shorter.
  earlyReleaseSeconds: num('EARLY_RELEASE_SECONDS', 10),
  // Right answers add up over the game: each one makes ALL your later freezes shorter too,
  // but a freeze never gets shorter than this.
  minFreezeSeconds: num('MIN_FREEZE_SECONDS', 5),
  // Motion check: waiting players must stay still.
  // Players need a working motion sensor (and permission) to play. Set REQUIRE_MOTION=false
  // to test with laptops, which have no motion sensor.
  requireMotion: process.env.REQUIRE_MOTION !== 'false',
  // Every phase opens with a 1 s transition on the screens; its clock starts when that ends.
  // The first phase is longer: phones first show the "You are a Hider/Seeker" reveal.
  startIntroSeconds: num('START_INTRO_SECONDS', 5.5),
  phaseIntroSeconds: num('PHASE_INTRO_SECONDS', 1),
  phaseStartGraceSeconds: num('PHASE_START_GRACE_SECONDS', 3), // time to stop when a phase begins
  afterWarningGraceSeconds: num('AFTER_WARNING_GRACE_SECONDS', 5), // time to stop after a warning
};
