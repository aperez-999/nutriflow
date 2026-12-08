// Barcode lookup: Open Food Facts first (free, no key, wide packaged-food coverage), then
// USDA branded foods by UPC. Both answers become one shape, with nutrition per 100 g (or ml)
// and per serving when the label gives one.

import { cached } from '../utils/lookupCache.js';

const LOOKUP_TIMEOUT_MS = 6000;
const USER_AGENT = 'NutriFlow/1.0 (https://nutriflowdev.vercel.app)';
const NOT_FOUND = "We couldn't find that barcode. You can still log it by typing the numbers.";

/**
 * Digits only, 8 to 14 of them (EAN-8, UPC-A, EAN-13, GTIN-14); otherwise null. Codes that are
 * mostly leading zeros are refused: USDA stores some products under all-zero placeholders.
 */
export function normalizeBarcode(value) {
  const digits = String(value ?? '').trim();
  if (!/^\d{8,14}$/.test(digits)) return null;
  return digits.replace(/^0+/, '').length >= 6 ? digits : null;
}

const round = (value) => Math.round(Number(value) * 10) / 10;

function nutrition(calories, protein, carbs, fats, fiber, sugar, sodium) {
  if (!Number.isFinite(Number(calories)) || calories === null || calories === undefined) return null;
  return {
    calories: round(calories),
    protein: round(protein ?? 0),
    carbs: round(carbs ?? 0),
    fats: round(fats ?? 0),
    // Only when the label gives it.
    ...(Number.isFinite(Number(fiber)) && fiber !== null && fiber !== undefined && { fiber: round(fiber) }),
    ...(Number.isFinite(Number(sugar)) && sugar !== null && sugar !== undefined && { sugar: round(sugar) }),
    ...(Number.isFinite(Number(sodium)) && sodium !== null && sodium !== undefined && { sodium: Math.round(Number(sodium)) }),
  };
}

/**
 * Calories per 100 g, chosen the way a person reads a package. Records often hold the label's
 * per-serving calories, a per-100 g figure and a kJ figure entered separately, and some are
 * wrong; the macros say which to trust. In order: the label's serving line, the per-100 g kcal,
 * the kJ, the first that agrees with the macros (4 kcal a gram of protein and carbs, 9 of fat,
 * fiber counting 2 to 4). When none agrees but one is close, the label's figure stands, since
 * fiber and sugar alcohols move real labels a little. When every figure is far off (a serving's
 * calories entered as per 100 g, say), the macros give the calories.
 */
export function chooseCalories({ candidates, protein, carbs, fat, fiber }) {
  const figures = candidates.map(Number).filter((value) => Number.isFinite(value) && value > 0);
  const p = Number(protein) || 0;
  const c = Number(carbs) || 0;
  const f = Number(fat) || 0;
  const fib = Math.min(Number(fiber) || 0, c);
  const high = 4 * p + 4 * c + 9 * f;
  const low = high - 2 * fib;
  if (high < 20) return figures[0];
  const off = (value) => (value < low ? (low - value) / low : value > high ? (value - high) / high : 0);
  const agreeing = figures.find((value) => off(value) <= 0.08);
  if (agreeing !== undefined) return agreeing;
  const close = figures.find((value) => off(value) <= 0.35);
  if (close !== undefined) return close;
  return (low + high) / 2;
}

/** The kcal per 100 g of an Open Food Facts record (see chooseCalories). */
export function openFoodFactsCalories(n, servingAmount) {
  const perServing = Number(n['energy-kcal_serving']);
  const kj = Number(n['energy-kj_100g'] ?? n.energy_100g);
  return chooseCalories({
    candidates: [
      servingAmount > 0 && Number.isFinite(perServing) ? (perServing * 100) / servingAmount : null,
      n['energy-kcal_100g'],
      Number.isFinite(kj) ? kj / 4.184 : null,
    ],
    protein: n.proteins_100g,
    carbs: n.carbohydrates_100g,
    fat: n.fat_100g,
    fiber: n.fiber_100g,
  });
}

const unitOf = (unit) => (/^(ml|mlt|l)$/i.test(String(unit || '').trim()) ? 'ml' : 'g');

/** An Open Food Facts product, or null when it has no calories to log. */
export function foodFromOpenFoodFacts(product, barcode) {
  if (!product) return null;
  const n = product.nutriments || {};
  const mg = (grams) => (grams === undefined || grams === null ? undefined : Number(grams) * 1000);
  const servingAmount = Number(product.serving_quantity);
  const per100 = nutrition(openFoodFactsCalories(n, servingAmount), n.proteins_100g, n.carbohydrates_100g, n.fat_100g, n.fiber_100g, n.sugars_100g, mg(n.sodium_100g));
  const servingNutrition = nutrition(n['energy-kcal_serving'], n.proteins_serving, n.carbohydrates_serving, n.fat_serving, n.fiber_serving, n.sugars_serving, mg(n.sodium_serving));
  const unit = unitOf(product.serving_quantity_unit || product.product_quantity_unit);

  let serving = null;
  if (Number.isFinite(servingAmount) && servingAmount > 0 && per100) {
    serving = {
      label: product.serving_size || `1 serving (${round(servingAmount)} ${unit})`,
      amount: round(servingAmount),
      nutrition: nutrition(
        (per100.calories * servingAmount) / 100,
        (per100.protein * servingAmount) / 100,
        (per100.carbs * servingAmount) / 100,
        (per100.fats * servingAmount) / 100,
        per100.fiber === undefined ? undefined : (per100.fiber * servingAmount) / 100,
        per100.sugar === undefined ? undefined : (per100.sugar * servingAmount) / 100,
        per100.sodium === undefined ? undefined : (per100.sodium * servingAmount) / 100
      ),
    };
  } else if (servingNutrition) {
    serving = { label: product.serving_size || '1 serving', amount: null, nutrition: servingNutrition };
  }

  if (!per100 && !serving) return null;
  return {
    barcode,
    name: String(product.product_name || '').trim() || 'Unnamed product',
    brand: String(product.brands || '').split(',')[0].trim() || null,
    source: 'Open Food Facts',
    unit,
    per100,
    serving,
  };
}

/** A USDA branded food (nutrients are per 100 g or ml), or null without calories. */
export function foodFromUsda(food, barcode) {
  if (!food) return null;
  const value = (id) => food.foodNutrients?.find((item) => item.nutrientId === id)?.value;
  const kcal = chooseCalories({ candidates: [value(1008)], protein: value(1003), carbs: value(1005), fat: value(1004), fiber: value(1079) });
  const per100 = nutrition(kcal, value(1003), value(1005), value(1004), value(1079), value(2000), value(1093));
  if (!per100) return null;

  const amount = Number(food.servingSize);
  const unit = unitOf(food.servingSizeUnit);
  const serving = Number.isFinite(amount) && amount > 0
    ? {
        label: food.householdServingFullText
          ? `${food.householdServingFullText} (${round(amount)} ${unit})`
          : `1 serving (${round(amount)} ${unit})`,
        amount: round(amount),
        nutrition: nutrition(
          (per100.calories * amount) / 100,
          (per100.protein * amount) / 100,
          (per100.carbs * amount) / 100,
          (per100.fats * amount) / 100,
          per100.fiber === undefined ? undefined : (per100.fiber * amount) / 100,
          per100.sugar === undefined ? undefined : (per100.sugar * amount) / 100,
          per100.sodium === undefined ? undefined : (per100.sodium * amount) / 100
        ),
      }
    : null;

  return {
    barcode,
    name: String(food.description || '').trim() || 'Unnamed product',
    brand: food.brandName || food.brandOwner || null,
    source: 'USDA',
    unit,
    per100,
    serving,
  };
}

/**
 * USDA matches only the exact digits it stored, and it stores the same product as 12, 13 or
 * 14 digits (sometimes 11), while a scanner reads UPC-A (12) or EAN-13 (13). Ask for every padding.
 */
export function usdaBarcodeQuery(barcode) {
  const digits = barcode.replace(/^0+/, '');
  const forms = new Set([barcode, digits, ...[11, 12, 13, 14].map((length) => digits.padStart(length, '0'))]);
  return [...forms].filter((form) => form.length >= 8).map((form) => `gtinUpc:${form}`).join(' OR ');
}

async function fromOpenFoodFacts(barcode) {
  const fields = 'product_name,brands,nutriments,serving_size,serving_quantity,serving_quantity_unit,product_quantity_unit';
  const response = await fetch(`https://world.openfoodfacts.org/api/v2/product/${barcode}?fields=${fields}`, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Open Food Facts answered ${response.status}`);
  const data = await response.json();
  return data.status === 1 ? foodFromOpenFoodFacts(data.product, barcode) : null;
}

async function fromUsda(barcode) {
  if (!process.env.USDA_API_KEY) return null;
  const response = await fetch(
    `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(process.env.USDA_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: usdaBarcodeQuery(barcode), dataType: ['Branded'], pageSize: 10 }),
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    }
  );
  if (!response.ok) throw new Error(`USDA answered ${response.status}`);
  const data = await response.json();
  // UPC-A and EAN-13 differ by a leading zero, so compare without them.
  const wanted = barcode.replace(/^0+/, '');
  const match = data.foods?.find((food) => String(food.gtinUpc || '').replace(/^0+/, '') === wanted);
  return foodFromUsda(match, barcode);
}

// @desc    Look up a packaged food by its barcode
// @route   GET /api/food/barcode/:code
export const lookUpBarcode = async (req, res) => {
  const barcode = normalizeBarcode(req.params.code);
  if (!barcode) {
    return res.status(400).json({ message: 'That does not look like a product barcode.' });
  }

  // One source being down shouldn't hide an answer from the other.
  let failures = 0;
  for (const [name, source] of [['off', fromOpenFoodFacts], ['usda', fromUsda]]) {
    try {
      // A product found once is kept for 30 days.
      const food = await cached(`barcode:${name}:${barcode}`, 30, () => source(barcode));
      if (food) return res.json({ food });
    } catch (error) {
      failures += 1;
      console.error('Barcode lookup error:', error.message);
    }
  }

  if (failures === 2) {
    return res.status(503).json({ message: 'Barcode lookup is unavailable right now. You can still log it by typing the numbers.' });
  }
  return res.status(404).json({ message: NOT_FOUND });
};
