import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { asPrinted, chooseCalories, combineSources, foodFromOpenFoodFacts, foodFromUsda, normalizeBarcode, usdaBarcodeQuery } from '../controllers/barcodeController.js';

describe('barcode lookup', () => {
  it('accepts 8 to 14 digits only', () => {
    assert.equal(normalizeBarcode('3017620422003'), '3017620422003');
    assert.equal(normalizeBarcode(' 038000138416 '), '038000138416');
    assert.equal(normalizeBarcode('1234567'), null);
    assert.equal(normalizeBarcode('12345678901234567'), null);
    assert.equal(normalizeBarcode('30176204220a3'), null);
    assert.equal(normalizeBarcode(undefined), null);
    assert.equal(normalizeBarcode('00000000'), null, 'USDA has all-zero placeholders');
    assert.equal(normalizeBarcode('0000000012345'), null);
  });

  it('asks USDA for every padding of a UPC', () => {
    assert.equal(
      usdaBarcodeQuery('818290019790'),
      'gtinUpc:818290019790 OR gtinUpc:0818290019790 OR gtinUpc:00818290019790'
    );
    assert.equal(
      usdaBarcodeQuery('0038000138416'),
      'gtinUpc:0038000138416 OR gtinUpc:38000138416 OR gtinUpc:038000138416 OR gtinUpc:00038000138416'
    );
  });

  it('reads an Open Food Facts product with a serving', () => {
    const food = foodFromOpenFoodFacts({
      product_name: 'Original Potato Crisps',
      brands: 'Pringles, Kellogg',
      serving_size: '1 portion (28.349 g)',
      serving_quantity: '28.349',
      nutriments: { 'energy-kcal_100g': 536, proteins_100g: 3.5, carbohydrates_100g: 51, fat_100g: 34 },
    }, '038000138416');

    assert.equal(food.name, 'Original Potato Crisps');
    assert.equal(food.brand, 'Pringles');
    assert.equal(food.unit, 'g');
    assert.deepEqual(food.per100, { calories: 536, protein: 3.5, carbs: 51, fats: 34 });
    assert.equal(food.serving.amount, 28.3);
    assert.equal(food.serving.nutrition.calories, 152);
  });

  it('reads drinks per 100 ml', () => {
    const food = foodFromOpenFoodFacts({
      product_name: 'Coca-Cola Original',
      serving_quantity: 330,
      serving_quantity_unit: 'ml',
      nutriments: { 'energy-kcal_100g': 42.4, proteins_100g: 0, carbohydrates_100g: 10.6, fat_100g: 0 },
    }, '5449000000996');

    assert.equal(food.unit, 'ml');
    assert.equal(food.serving.nutrition.calories, 139.9);
  });

  it('falls back to per-serving numbers when there are no per-100 g ones', () => {
    const food = foodFromOpenFoodFacts({
      product_name: 'Protein bar',
      serving_size: '1 bar',
      nutriments: { 'energy-kcal_serving': 210, proteins_serving: 20 },
    }, '12345678');

    assert.equal(food.per100, null);
    assert.deepEqual(food.serving, { label: '1 bar', amount: null, nutrition: { calories: 210, protein: 20, carbs: 0, fats: 0 } });
  });

  it('skips products without calories', () => {
    assert.equal(foodFromOpenFoodFacts({ product_name: 'Mystery', nutriments: {} }, '12345678'), null);
    assert.equal(foodFromOpenFoodFacts(undefined, '12345678'), null);
  });

  it('reads a USDA branded food', () => {
    const food = foodFromUsda({
      description: 'GREEK YOGURT',
      brandOwner: 'Chobani',
      gtinUpc: '818290014337',
      servingSize: 150,
      servingSizeUnit: 'GRM',
      householdServingFullText: '1 container',
      foodNutrients: [
        { nutrientId: 1008, value: 53 },
        { nutrientId: 1003, value: 10 },
        { nutrientId: 1005, value: 3.6 },
        { nutrientId: 1004, value: 0 },
      ],
    }, '818290014337');

    assert.equal(food.source, 'USDA');
    assert.equal(food.brand, 'Chobani');
    assert.equal(food.serving.label, '1 container (150 g)');
    assert.equal(food.serving.nutrition.protein, 15);
  });
});

describe('Barcode calories, read the way a label is', () => {
  const product = (nutriments, serving = 28) => ({ product_name: 'Test', serving_size: `${serving} g`, serving_quantity: serving, nutriments });
  const servingKcal = (food) => food.serving.nutrition.calories;

  it('a bagel whose kcal disagrees with its macros takes the kJ figure that agrees', () => {
    const food = foodFromOpenFoodFacts(product({
      'energy-kcal_100g': 228.57, 'energy-kj_100g': 1076.5, proteins_100g: 10.53, carbohydrates_100g: 48.42, fat_100g: 1.58,
      'energy-kcal_serving': 217,
    }, 95), '1');
    assert.ok(servingKcal(food) > 240 && servingKcal(food) < 248, `${servingKcal(food)} kcal`);
  });

  it('pepperoni reads exactly its label line, not a rounded per-100 g figure', () => {
    const food = foodFromOpenFoodFacts(product({
      'energy-kcal_100g': 257, proteins_100g: 32.1, carbohydrates_100g: 0, fat_100g: 12.5, 'energy-kcal_serving': 70,
    }), '2');
    assert.equal(servingKcal(food), 70);
  });

  it('rice cakes recorded at 30 kcal for 28 g, with macros of 120, read from the macros', () => {
    const food = foodFromOpenFoodFacts(product({
      'energy-kcal_100g': 107, 'energy-kj_100g': 448, proteins_100g: 3.57, carbohydrates_100g: 75, fat_100g: 14.29,
    }), '3');
    assert.ok(servingKcal(food) > 110 && servingKcal(food) < 130, `${servingKcal(food)} kcal`);
  });

  it('a high-fiber food keeps its label, which counts fiber for less', () => {
    // 30 g: 90 kcal on the label; 4 g protein, 24 g carbs with 10 g fiber, 1 g fat.
    assert.equal(chooseCalories({ candidates: [300], protein: 13.3, carbs: 80, fat: 3.3, fiber: 33.3 }), 300);
  });

  it('keeps a figure that agrees, and anything when there are no macros', () => {
    assert.equal(chooseCalories({ candidates: [250, 900 / 4.184], protein: 10, carbs: 48, fat: 1.5 }), 250);
    assert.equal(chooseCalories({ candidates: [42] }), 42);
  });

  it('shows the serving line the label prints, when it agrees with the per-100 g figures', () => {
    const bar = foodFromOpenFoodFacts({
      product_name: 'Protein bar',
      serving_quantity: 60,
      nutriments: {
        'energy-kcal_100g': 346.7, proteins_100g: 33.3, carbohydrates_100g: 36.7, fat_100g: 11.7,
        'energy-kcal_serving': 210, proteins_serving: 20, carbohydrates_serving: 22, fat_serving: 7,
      },
    }, '012345678905');
    assert.equal(bar.serving.nutrition.calories, 210, 'as printed, not 208');
    assert.equal(bar.serving.nutrition.protein, 20);

    // A serving line from another product size is ignored: the per-100 g figures stand.
    const wrong = foodFromOpenFoodFacts({
      product_name: 'Protein bar',
      serving_quantity: 60,
      nutriments: { 'energy-kcal_100g': 346.7, proteins_100g: 33.3, carbohydrates_100g: 36.7, fat_100g: 11.7, 'energy-kcal_serving': 380, proteins_serving: 36, carbohydrates_serving: 40, fat_serving: 13 },
    }, '012345678905');
    assert.equal(wrong.serving.nutrition.calories, 208);
  });

  it('rounds a worked-out serving the way a US label does', () => {
    assert.deepEqual(asPrinted({ calories: 208.2, protein: 19.98, carbs: 22.02, fats: 7.02, fiber: 0.3, sugar: 1.6, sodium: 147 }),
      { calories: 210, protein: 20, carbs: 22, fats: 7, fiber: 0, sugar: 2, sodium: 150 });
    assert.deepEqual(asPrinted({ calories: 42, protein: 0.2, carbs: 10.6, fats: 2.3 }),
      { calories: 40, protein: 0, carbs: 11, fats: 2.5 });
  });

  describe('both databases together', () => {
    const per100 = (calories, protein, carbs, fats) => ({ calories, protein, carbs, fats });
    const off = (n, extra = {}) => ({ name: 'Bar', source: 'Open Food Facts', unit: 'g', per100: n, serving: null, fromMacros: false, ...extra });
    const usda = (n, extra = {}) => ({ name: 'BAR', source: 'USDA', unit: 'g', per100: n, serving: { label: '1 bar (60 g)', amount: 60, nutrition: n }, fromMacros: false, ...extra });

    it('says when they agree, and keeps the one with a serving', () => {
      const food = combineSources(off(per100(347, 33, 37, 12)), usda(per100(350, 33.3, 36.7, 11.7)));
      assert.equal(food.check, 'agree');
      assert.equal(food.source, 'USDA');
      assert.equal(food.name, 'Bar', "Open Food Facts' name");
      assert.equal('fromMacros' in food, false, 'internal only');
    });

    it('trusts the one whose calories fit its macros when they disagree', () => {
      // A crowd-sourced record with a serving's calories typed in as per 100 g.
      const food = combineSources(off(per100(210, 33, 37, 12)), usda(per100(350, 33.3, 36.7, 11.7)));
      assert.equal(food.check, 'differ');
      assert.equal(food.source, 'USDA');
      const other = combineSources(off(per100(347, 33, 37, 12)), usda(per100(520, 10, 20, 5)));
      assert.equal(other.source, 'Open Food Facts');
    });

    it('marks a lone record whose calories came from its macros', () => {
      assert.equal(combineSources(off(per100(347, 33, 37, 12)), null).check, 'single');
      assert.equal(combineSources(null, usda(per100(350, 33, 37, 12), { fromMacros: true })).check, 'macros');
      assert.equal(combineSources(null, null), null);
    });
  });
});
