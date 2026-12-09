import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readSavedMeals } from '../controllers/authController.js';

const oats = { name: 'Oats', calories: 300, protein: 10, carbs: 54, fats: 6, fiber: 8 };

describe('saved meals', () => {
  it('are kept with their foods, numbers rounded, and an existing id', () => {
    const { savedMeals } = readSavedMeals({ savedMeals: [
      { id: '65a1b2c3d4e5f60718293a4b', name: '  My   usual breakfast ', items: [oats, { name: 'Banana', calories: 105.04, protein: 1.3 }] },
    ] });
    assert.equal(savedMeals[0]._id, '65a1b2c3d4e5f60718293a4b');
    assert.equal(savedMeals[0].name, 'My usual breakfast');
    assert.deepEqual(savedMeals[0].items[0], oats);
    assert.deepEqual(savedMeals[0].items[1], { name: 'Banana', calories: 105, protein: 1.3, carbs: 0, fats: 0 });
  });

  it('can be emptied, and a made-up id is dropped', () => {
    assert.deepEqual(readSavedMeals({ savedMeals: [] }), { savedMeals: [] });
    assert.equal(readSavedMeals({ savedMeals: [{ id: 'x', name: 'Lunch', items: [oats] }] }).savedMeals[0]._id, undefined);
  });

  it('keep a batch\'s cooked weight, and turn away an impossible one', () => {
    const batch = readSavedMeals({ savedMeals: [{ name: 'Chili', items: [oats], cookedGrams: 2150.04 }] });
    assert.equal(batch.savedMeals[0].cookedGrams, 2150);
    assert.equal(readSavedMeals({ savedMeals: [{ name: 'Lunch', items: [oats] }] }).savedMeals[0].cookedGrams, undefined);
    assert.ok(readSavedMeals({ savedMeals: [{ name: 'Chili', items: [oats], cookedGrams: 0 }] }).error);
    assert.ok(readSavedMeals({ savedMeals: [{ name: 'Chili', items: [oats], cookedGrams: 90000 }] }).error);
  });

  it('turn away a missing name, no foods, impossible numbers or too many', () => {
    assert.ok(readSavedMeals({}).error);
    assert.ok(readSavedMeals({ savedMeals: [{ name: '', items: [oats] }] }).error);
    assert.ok(readSavedMeals({ savedMeals: [{ name: 'Empty', items: [] }] }).error);
    assert.ok(readSavedMeals({ savedMeals: [{ name: 'Rock', items: [{ name: 'Rock', calories: -5 }] }] }).error);
    assert.ok(readSavedMeals({ savedMeals: Array.from({ length: 31 }, () => ({ name: 'A', items: [oats] })) }).error);
  });
});
