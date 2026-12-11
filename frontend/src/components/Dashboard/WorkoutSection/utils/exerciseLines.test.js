import { describe, expect, it } from 'vitest';
import { exerciseLines } from './workoutUtils';

describe('exerciseLines', () => {
  it('groups sets at the same weight', () => {
    expect(exerciseLines([
      { name: 'Bench Press', sets: [{ weightKg: 60, reps: 8 }, { weightKg: 60, reps: 8 }, { weightKg: 62.5, reps: 5 }] },
      { name: 'Push-ups', sets: [{ reps: 15 }, { reps: 12 }] },
      { name: 'Plank', sets: [{ seconds: 45 }] },
      { name: 'Empty', sets: [] },
    ])).toEqual(['Bench Press: 60 kg × 8, 8, 62.5 kg × 5', 'Push-ups: 15, 12 reps', 'Plank: 45 s']);
  });

  it('is empty for a quick log', () => {
    expect(exerciseLines(undefined)).toEqual([]);
  });
});
