import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDietInput, parsePortion } from '../controllers/dietController.js';

test('a food keeps the amount as it was picked', () => {
  const input = buildDietInput({
    date: '2026-12-07', mealType: 'Lunch', foodName: 'Rice', calories: 300, grams: 237,
    portion: { quantity: 1.5, kind: 'measure', name: 'cup, cooked', size: 158 },
  });
  assert.deepEqual(input.portion, { quantity: 1.5, kind: 'measure', name: 'cup, cooked', size: 158 });
  assert.deepEqual(parsePortion({ quantity: 1, kind: 'serving', name: '1 bar' }), { quantity: 1, kind: 'serving', name: '1 bar' });
});

test('a portion is checked, and null clears it', () => {
  assert.equal(parsePortion(null), null);
  assert.throws(() => parsePortion({ quantity: 0, kind: 'gram', name: 'g', size: 1 }), /portion/);
  assert.throws(() => parsePortion({ quantity: 1, kind: 'handful', name: 'x' }), /portion/);
  assert.throws(() => parsePortion('two'), /portion/);
});
