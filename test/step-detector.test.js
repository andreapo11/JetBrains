import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStepDetector } from '../src/step-detector.js';

const G = 9.81;
const HZ = 60; // phones deliver motion data ~60 times per second

/** Run a simulated signal through the detector; returns how many times walking was detected. */
function run(seconds, accelAt) {
  const detect = createStepDetector();
  let detections = 0;
  for (let i = 0; i < seconds * HZ; i++) {
    const t = (i * 1000) / HZ;
    if (detect(0, accelAt(t / 1000), 0, t)) detections++;
  }
  return detections;
}
// Small random noise, like a hand holding the phone.
const noise = (amount) => (Math.random() - 0.5) * 2 * amount;

test('standing still (hand tremor) is not walking', () => {
  assert.equal(run(30, () => G + noise(0.3)), 0);
});

test('normal walking (~2 steps/s) is detected within a few seconds', () => {
  const detections = run(4, (s) => G + 3 * Math.sin(2 * Math.PI * 2 * s) + noise(0.3));
  assert.ok(detections >= 1);
});

test('slow walking (~1.3 steps/s, gentle) is detected', () => {
  assert.ok(run(6, (s) => G + 2 * Math.sin(2 * Math.PI * 1.3 * s) + noise(0.2)) >= 1);
});

test('a few taps on the screen are not walking', () => {
  // A sharp bump every ~2.5 s, like tapping answers.
  const tap = (s) => (s % 2.5 < 0.05 ? 3 : 0);
  assert.equal(run(30, (s) => G + tap(s) + noise(0.3)), 0);
});

test('one or two steps (shifting position) are allowed', () => {
  // Two step bumps, then standing still.
  const twoSteps = (s) => (s < 1 ? 3 * Math.max(0, Math.sin(2 * Math.PI * 2 * s)) : 0);
  assert.equal(run(10, (s) => G + twoSteps(s) + noise(0.3)), 0);
});

test('turning the phone around slowly (gravity shifting between axes) is not walking', () => {
  const detect = createStepDetector();
  let detections = 0;
  for (let i = 0; i < 10 * HZ; i++) {
    const t = (i * 1000) / HZ;
    const angle = (t / 10000) * Math.PI; // half a turn over 10 s
    if (detect(G * Math.sin(angle), G * Math.cos(angle), noise(0.2), t)) detections++;
  }
  assert.equal(detections, 0);
});
