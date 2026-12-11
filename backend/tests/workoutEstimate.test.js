import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkoutEstimate, caloriesFromMet } from '../controllers/workoutEstimateController.js';

describe('a described workout', () => {
  it('becomes a workout to check, with calories worked out from its MET', () => {
    const workout = parseWorkoutEstimate('Sure: {"name":"push day","type":"strength","minutes":45,"intensity":"high","met":6}');
    assert.deepEqual(workout, { exercises: [], workoutName: 'Push day', type: 'Strength', duration: 45, intensity: 'High', met: 6 });
    assert.equal(caloriesFromMet(6, 80, 45), 300);
  });

  it('falls back on type and intensity it does not know', () => {
    const workout = parseWorkoutEstimate('{"name":"Climbing","type":"bouldering","minutes":60,"intensity":"spicy","met":5.8}');
    assert.equal(workout.type, 'Other');
    assert.equal(workout.intensity, 'Medium');
  });

  it('says no to what is not a workout', () => {
    assert.equal(parseWorkoutEstimate('{"name":"","minutes":0}'), null);
    assert.equal(parseWorkoutEstimate('{"name":"Run","minutes":30,"met":90}'), null);
    assert.equal(parseWorkoutEstimate('no'), null);
  });
});
