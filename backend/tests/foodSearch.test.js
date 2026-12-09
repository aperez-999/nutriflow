import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { distinctFoods, householdMeasures, orderFoodResults, portionMeasures, shareMeasures, toFoodResult } from '../controllers/foodController.js';

const food = (description, dataType, extra = {}) => ({
  description,
  dataType,
  brandOwner: null,
  nutrition: { calories: 100, protein: 2, carbs: 20, fats: 1 },
  measures: [],
  ...extra,
});

describe('household measures', () => {
  it('keeps the ones a person would pick, most useful first', () => {
    const measures = householdMeasures({
      foodMeasures: [
        { disseminationText: 'Quantity not specified', gramWeight: 126, rank: 1 },
        { disseminationText: '1 cup, mashed', gramWeight: 225, rank: 5 },
        { disseminationText: '1 banana', gramWeight: 126.4, rank: 2 },
        { disseminationText: '1 oz, raw', gramWeight: 28.35, rank: 3 },
        { disseminationText: 'Guideline amount per fl oz of beverage', gramWeight: 2.5, rank: 4 },
        { disseminationText: '1 Banana', gramWeight: 126, rank: 6 },
        { disseminationText: '2 slices', gramWeight: 12, rank: 7 },
      ],
    });
    assert.deepEqual(measures, [{ label: 'banana', grams: 126.4 }, { label: 'cup, mashed', grams: 225 }]);
    assert.deepEqual(householdMeasures({}), []);
  });

  it("uses a packaged food's own serving words, but only for grams and millilitres", () => {
    const yogurt = toFoodResult({ fdcId: 1, description: 'GREEK YOGURT', dataType: 'Branded', servingSize: 150, servingSizeUnit: 'g', householdServingFullText: '1 container', foodNutrients: [{ nutrientId: 1008, value: 59 }] });
    assert.equal(yogurt.householdServing, '1 container');
    assert.equal(yogurt.servingSize, 150);
    assert.equal(yogurt.nutrition.calories, 59);
    const odd = toFoodResult({ fdcId: 2, description: 'OATMEAL', dataType: 'Branded', servingSize: 45, servingSizeUnit: 'IU', householdServingFullText: '1/2 cup', foodNutrients: [] });
    assert.equal(odd.householdServing, undefined);
    assert.equal(odd.servingSize, 100);
  });
});

describe('the order of search results', () => {
  it('shows the plain food before packaged ones named the same', () => {
    const ordered = orderFoodResults([
      food('BANANA', 'Branded', { brandOwner: 'Wonder Natural Foods' }),
      food('Banana split', 'Survey (FNDDS)', { measures: [{ label: 'banana split', grams: 490 }] }),
      food('Banana, raw', 'Survey (FNDDS)', { measures: [{ label: 'banana', grams: 126 }, { label: 'cup', grams: 150 }, { label: 'slice', grams: 6 }] }),
    ], 'banana');
    assert.deepEqual(ordered.map((f) => f.description), ['Banana, raw', 'Banana split', 'BANANA']);
  });

  it("reads USDA's names the way they're written", () => {
    const ordered = orderFoodResults([
      food('Beans and white rice', 'Survey (FNDDS)'),
      food('Rice, white, cooked, no added fat', 'Survey (FNDDS)', { measures: [{ label: 'cup, cooked', grams: 158 }] }),
    ], 'white rice');
    assert.equal(ordered[0].description, 'Rice, white, cooked, no added fat');
  });

  it('puts a named brand first, without taking plain words for brands', () => {
    const ordered = orderFoodResults([
      food('Nutrition bar (protein)', 'Survey (FNDDS)'),
      food('PROTEIN BAR', 'Branded', { brandOwner: 'Supreme Protein' }),
      food('QUEST BAR, CHOCOLATE CHIP', 'Branded', { brandOwner: 'Quest Nutrition' }),
    ], 'quest protein bar');
    assert.equal(ordered[0].description, 'QUEST BAR, CHOCOLATE CHIP');
    assert.equal(ordered[1].description, 'Nutrition bar (protein)', '"protein" names a food, not a brand');
  });

  it('finds calories on records that only have the Atwater figures, and fixes typos', () => {
    const chicken = toFoodResult({ fdcId: 3, description: 'Chicken, breast, boneless, skinless, raw', dataType: 'Foundation',
      foodNutrients: [{ nutrientId: 2047, value: 113 }, { nutrientId: 1003, value: 22.5 }, { nutrientId: 1005, value: 0 }, { nutrientId: 1004, value: 1.93 }] });
    assert.equal(chicken.nutrition.calories, 113, 'Foundation foods were dropped as 0 kcal');
    const typo = toFoodResult({ fdcId: 4, description: 'RICE', dataType: 'Branded',
      foodNutrients: [{ nutrientId: 1008, value: 13 }, { nutrientId: 1003, value: 2.7 }, { nutrientId: 1005, value: 28 }, { nutrientId: 1085, value: 0.3 }] });
    assert.equal(typo.nutrition.fats, 0.3, 'Total fat (NLEA) when there is no Total lipid');
    assert.ok(Math.abs(typo.nutrition.calories - 125) < 5, `calories from the macros, got ${typo.nutrition.calories}`);
  });

  it('shows each food once', () => {
    const food = (fdcId, description, calories) => ({ fdcId, description, brandOwner: 'Kirkland', nutrition: { calories } });
    assert.deepEqual(distinctFoods([food(1, 'CHICKEN BREAST', 120), food(2, 'Chicken breast ', 120), food(3, 'CHICKEN BREAST', 165)]).map((f) => f.fdcId), [1, 3]);
  });

  it('puts the foods people log most first', () => {
    const food = (fdcId, description, dataType = 'SR Legacy') => ({ fdcId, description, dataType, nutrition: { calories: 160, protein: 30 } });
    const foods = [food(1, 'Chicken, broilers or fryers, breast, meat only, raw'), food(2, 'Chicken breast, baked, skin not eaten', 'Survey (FNDDS)'), food(3, 'Chicken breast tenders, breaded')];
    assert.equal(orderFoodResults(foods, 'chicken breast', { 3: 1, 2: 7 })[0].fdcId, 2);
    assert.equal(orderFoodResults(foods, 'chicken breast', { 3: 1, 2: 7 })[1].fdcId, 3);
  });

  it('lends household measures between records of the same food, prepared the same way', () => {
    const food = (fdcId, description, measures = []) => ({ fdcId, description, dataType: 'SR Legacy', measures, nutrition: { calories: 100 } });
    const medium = [{ label: 'medium', grams: 118 }];
    const shared = shareMeasures([
      food(1, 'Bananas, raw'),
      food(2, 'Banana, raw', medium),
      food(3, 'Rice, white, puffed'),
      food(4, 'Rice, white, cooked', [{ label: 'cup', grams: 158 }]),
      food(5, 'Chicken breast, raw'),
      food(6, 'Chicken breast, roasted', [{ label: 'breast', grams: 140 }]),
    ]);
    assert.deepEqual(shared[0].measures, medium, 'one banana, from the record that weighs one');
    assert.deepEqual(shared[2].measures, [], 'puffed rice is another food');
    assert.deepEqual(shared[4].measures, [], 'a roasted breast weighs less than a raw one');
  });

  it("reads what one of a food weighs from USDA's full record", () => {
    assert.deepEqual(portionMeasures({ foodPortions: [
      { amount: 1, modifier: 'whole without shell', measureUnit: { name: 'egg' }, gramWeight: 50.3 },
      { amount: 1, measureUnit: { name: 'RACC' }, gramWeight: 50 },
      { amount: 2, measureUnit: { name: 'slice' }, gramWeight: 56 },
      { amount: 1, measureUnit: { name: 'oz' }, gramWeight: 28.35 },
    ] }), [{ label: 'egg', grams: 50.3 }, { label: 'slice', grams: 28 }]);
    assert.deepEqual(portionMeasures({}), []);
  });
});
