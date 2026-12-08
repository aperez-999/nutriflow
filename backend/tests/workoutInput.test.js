import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkoutInput } from '../controllers/workoutController.js';

test('a workout keeps what it was, its speed and its incline', () => {
  const input = buildWorkoutInput({
    date: '2026-12-07', type: 'Cardio', duration: 30, activity: ' Treadmill ', speedKmh: 5.5, inclinePercent: 12,
  });
  assert.equal(input.activity, 'Treadmill');
  assert.equal(input.speedKmh, 5.5);
  assert.equal(input.inclinePercent, 12);
});

test('speed and incline are checked, and null clears them', () => {
  assert.throws(() => buildWorkoutInput({ speedKmh: 45 }, { partial: true }), /speed/);
  assert.throws(() => buildWorkoutInput({ inclinePercent: -1 }, { partial: true }), /incline/);
  const cleared = buildWorkoutInput({ speedKmh: null, inclinePercent: null }, { partial: true });
  assert.equal(cleared.speedKmh, null);
  assert.equal(cleared.inclinePercent, null);
});
