import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseLabel } from '../controllers/labelController.js';

describe('A photographed Nutrition Facts label', () => {
  it('becomes a food with its serving and per-100 g numbers', () => {
    const food = parseLabel('{"name":"Plain Bagels","servingLabel":"1 bagel (95g)","servingGrams":95,"unit":"g","calories":240,"protein":9,"carbs":48,"fat":1.5,"fiber":2,"sugar":5,"sodium":410}', '4099100024975');
    assert.equal(food.serving.label, '1 bagel (95g)');
    assert.equal(food.serving.amount, 95);
    assert.equal(food.serving.nutrition.calories, 240);
    assert.equal(food.per100.calories, 252.6);
    assert.equal(food.barcode, '4099100024975');
  });

  it('a misread calorie figure gives way to the macros', () => {
    const food = parseLabel('{"servingGrams":28,"calories":30,"protein":1,"carbs":21,"fat":4}');
    assert.ok(food.serving.nutrition.calories > 100, `${food.serving.nutrition.calories}`);
  });

  it('says no to what is not a label', () => {
    assert.equal(parseLabel('{"calories": null}'), null);
    assert.equal(parseLabel('not json'), null);
  });
});
