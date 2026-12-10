import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFavoriteFoods } from '../controllers/authController.js';

describe('starred foods', () => {
  it('are kept by name, in lower case, each once', () => {
    assert.deepEqual(readFavoriteFoods({ favoriteFoods: [' Greek Yogurt ', 'banana', 'greek yogurt'] }),
      { favoriteFoods: ['banana', 'greek yogurt'] });
    assert.deepEqual(readFavoriteFoods({ favoriteFoods: [] }), { favoriteFoods: [] });
  });

  it('turn away anything but a short list of names', () => {
    assert.ok(readFavoriteFoods({}).error);
    assert.ok(readFavoriteFoods({ favoriteFoods: 'banana' }).error);
    assert.ok(readFavoriteFoods({ favoriteFoods: ['', 'banana'] }).error);
    assert.ok(readFavoriteFoods({ favoriteFoods: [7] }).error);
    assert.ok(readFavoriteFoods({ favoriteFoods: ['x'.repeat(121)] }).error);
    assert.ok(readFavoriteFoods({ favoriteFoods: Array.from({ length: 201 }, (_, i) => `food ${i}`) }).error);
  });
});
