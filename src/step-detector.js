// Detects walking from the phone's accelerometer, like a pedometer.
//
// Every step gives the phone a small bump. We track the overall acceleration,
// subtract a slow-moving baseline (mostly gravity), and count bumps that rise
// above a threshold. A few bumps in a steady rhythm = walking. Single bumps
// (tapping the screen, turning around, shifting weight) are ignored.
//
// Kept free of browser APIs so it can be tested with simulated data.

export const STEP_DEFAULTS = {
  threshold: 1.5, // m/s² above the baseline that counts as a step bump
  minGapMs: 300, // steps can't be closer than this (~3 steps/s max)
  maxGapMs: 1500, // a longer pause breaks the rhythm
  stepsToWalk: 4, // this many rhythmic steps = walking
  baselineAlpha: 0.02, // how fast the baseline follows (smaller = slower)
};

export function createStepDetector(options = {}) {
  const o = { ...STEP_DEFAULTS, ...options };
  let baseline = null;
  let inBump = false;
  let lastStepAt = -Infinity;
  let steps = 0;

  /**
   * Feed one accelerometer sample (m/s², including gravity) with its time in ms.
   * Returns true at the moment walking is detected.
   */
  return function sample(x, y, z, t) {
    const magnitude = Math.hypot(x, y, z);
    baseline = baseline === null ? magnitude : baseline + o.baselineAlpha * (magnitude - baseline);
    const bump = magnitude - baseline;

    if (!inBump && bump > o.threshold) {
      inBump = true;
      const gap = t - lastStepAt;
      if (gap < o.minGapMs) return false; // same bump, or too fast to be a step
      steps = gap > o.maxGapMs ? 1 : steps + 1; // rhythm broken → start counting again
      lastStepAt = t;
      if (steps >= o.stepsToWalk) {
        steps = 0;
        return true;
      }
    } else if (inBump && bump < o.threshold / 2) {
      inBump = false;
    }
    return false;
  };
}
