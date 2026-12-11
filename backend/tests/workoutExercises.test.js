import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkoutInput, readExercises } from '../controllers/workoutController.js';

describe('a workout, exercise by exercise', () => {
  it('keeps each set as weight and reps, or seconds for a hold', () => {
    assert.deepEqual(readExercises([
      { name: ' Bench press ', slug: 'bench-press', sets: [{ weightKg: 60, reps: 8 }, { weightKg: '62.5', reps: 6 }] },
      { name: 'Plank', sets: [{ seconds: 60 }] },
      { name: 'Push-ups', sets: [{ reps: 20, weightKg: null }] },
    ]), [
      { name: 'Bench press', slug: 'bench-press', sets: [{ weightKg: 60, reps: 8 }, { weightKg: 62.5, reps: 6 }] },
      { name: 'Plank', sets: [{ seconds: 60 }] },
      { name: 'Push-ups', sets: [{ reps: 20 }] },
    ]);
    assert.deepEqual(readExercises([]), []);
  });

  it('turns away anything that isn’t a real exercise or set', () => {
    assert.throws(() => readExercises('bench'));
    assert.throws(() => readExercises([{ sets: [] }]));
    assert.throws(() => readExercises([{ name: 'Bench', sets: [{ weightKg: -5, reps: 8 }] }]));
    assert.throws(() => readExercises([{ name: 'Bench', sets: [{ weightKg: 'heavy' }] }]));
    assert.throws(() => readExercises([{ name: 'Bench', sets: [{ reps: 5000 }] }]));
    assert.throws(() => readExercises(Array.from({ length: 31 }, () => ({ name: 'Curl' }))));
    assert.throws(() => readExercises([{ name: 'Curl', sets: Array.from({ length: 31 }, () => ({ reps: 10 })) }]));
  });

  it('says where the calories came from', () => {
    const base = { date: '2026-12-11T17:00:00.000Z', type: 'Strength', duration: 55 };
    assert.equal(buildWorkoutInput({ ...base, calorieSource: 'watch' }).calorieSource, 'watch');
    assert.equal(buildWorkoutInput({ ...base, calorieSource: '' }).calorieSource, undefined);
    assert.throws(() => buildWorkoutInput({ ...base, calorieSource: 'guess' }));
    assert.equal(buildWorkoutInput(base).exercises, undefined, 'a quick log has no exercises');
  });
});

describe('reading exercises from a note', async () => {
  const { parseWorkoutEstimate, readExercises } = await import('../controllers/workoutEstimateController.js');

  it('keeps each set and turns pounds into kilograms', () => {
    assert.deepEqual(readExercises([
      { name: 'Bench Press', sets: [{ weight: 135, unit: 'lb', reps: 8 }, { weight: 60, unit: 'kg', reps: 6 }] },
      { name: 'Plank', sets: [{ weight: null, seconds: 45 }] },
      { name: 'Nothing', sets: [{ weight: 20 }] },
      { name: '', sets: [{ reps: 5 }] },
    ]), [
      { name: 'Bench Press', sets: [{ weightKg: 61.23, reps: 8 }, { weightKg: 60, reps: 6 }] },
      { name: 'Plank', sets: [{ seconds: 45 }] },
    ]);
    assert.deepEqual(readExercises('nope'), []);
  });

  it('reads them with the rest of the workout', () => {
    const read = parseWorkoutEstimate('{"name":"Push","type":"Strength","minutes":50,"intensity":"High","met":6,"exercises":[{"name":"Dips","sets":[{"reps":12}]}]}');
    assert.deepEqual(read.exercises, [{ name: 'Dips', sets: [{ reps: 12 }] }]);
    assert.equal(parseWorkoutEstimate('{"name":"Run","minutes":30,"met":9.8}').exercises.length, 0);
  });
});
