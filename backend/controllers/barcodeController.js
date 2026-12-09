// Barcode lookup: Open Food Facts (free, no key, wide packaged-food coverage) and USDA branded
// foods by UPC, asked together and checked against each other. Both answers become one shape,
// with nutrition per 100 g (or ml) and per serving as the label prints it.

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
export function chooseCalories(record) {
  return readCalories(record).calories;
}

/** chooseCalories, and whether the macros had to stand in for every figure on record. */
export function readCalories({ candidates, protein, carbs, fat, fiber }) {
  const figures = candidates.map(Number).filter((value) => Number.isFinite(value) && value > 0);
  const p = Number(protein) || 0;
  const c = Number(carbs) || 0;
  const f = Number(fat) || 0;
  const fib = Math.min(Number(fiber) || 0, c);
  const high = 4 * p + 4 * c + 9 * f;
  const low = high - 2 * fib;
  if (high < 20) return { calories: figures[0], fromMacros: false };
  const off = (value) => (value < low ? (low - value) / low : value > high ? (value - high) / high : 0);
  const agreeing = figures.find((value) => off(value) <= 0.08);
  if (agreeing !== undefined) return { calories: agreeing, fromMacros: false };
  const close = figures.find((value) => off(value) <= 0.35);
  if (close !== undefined) return { calories: close, fromMacros: false };
  return { calories: (low + high) / 2, fromMacros: true };
}

/**
 * A serving's numbers as a US label prints them (FDA rounding): calories to 5 up to 50 and to
 * 10 above, fat to 0.5 g under 5 g, other grams to 1, sodium to 5 mg up to 140 and to 10 above.
 * So a serving worked out from per-100 g figures reads the same as the package.
 */
export function asPrinted(n) {
  if (!n) return n;
  const to = (value, step) => Math.round(value / step) * step;
  const grams = (value) => (value === undefined ? undefined : value < 0.5 ? 0 : Math.round(value));
  return {
    calories: n.calories < 5 ? 0 : to(n.calories, n.calories <= 50 ? 5 : 10),
    protein: grams(n.protein),
    carbs: grams(n.carbs),
    fats: n.fats < 0.5 ? 0 : n.fats < 5 ? to(n.fats, 0.5) : Math.round(n.fats),
    ...(n.fiber !== undefined && { fiber: grams(n.fiber) }),
    ...(n.sugar !== undefined && { sugar: grams(n.sugar) }),
    ...(n.sodium !== undefined && { sodium: n.sodium < 5 ? 0 : to(n.sodium, n.sodium <= 140 ? 5 : 10) }),
  };
}

/** The kcal per 100 g of an Open Food Facts record (see readCalories). */
export function openFoodFactsCalories(n, servingAmount) {
  return readOpenFoodFactsCalories(n, servingAmount).calories;
}

function readOpenFoodFactsCalories(n, servingAmount) {
  const perServing = Number(n['energy-kcal_serving']);
  const kj = Number(n['energy-kj_100g'] ?? n.energy_100g);
  return readCalories({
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
  const read = readOpenFoodFactsCalories(n, servingAmount);
  const per100 = nutrition(read.calories, n.proteins_100g, n.carbohydrates_100g, n.fat_100g, n.fiber_100g, n.sugars_100g, mg(n.sodium_100g));
  const servingNutrition = nutrition(n['energy-kcal_serving'], n.proteins_serving, n.carbohydrates_serving, n.fat_serving, n.fiber_serving, n.sugars_serving, mg(n.sodium_serving));
  const unit = unitOf(product.serving_quantity_unit || product.product_quantity_unit);

  let serving = null;
  if (Number.isFinite(servingAmount) && servingAmount > 0 && per100) {
    const scaled = nutrition(
        (per100.calories * servingAmount) / 100,
        (per100.protein * servingAmount) / 100,
        (per100.carbs * servingAmount) / 100,
        (per100.fats * servingAmount) / 100,
        per100.fiber === undefined ? undefined : (per100.fiber * servingAmount) / 100,
        per100.sugar === undefined ? undefined : (per100.sugar * servingAmount) / 100,
        per100.sodium === undefined ? undefined : (per100.sodium * servingAmount) / 100
      );
    serving = {
      label: product.serving_size || `1 serving (${round(servingAmount)} ${unit})`,
      amount: round(servingAmount),
      // The label's own serving line when it agrees with the per-100 g figures (labels round,
      // so a little apart is fine): that is the number printed on the package.
      nutrition: printedMatches(servingNutrition, scaled) ? servingNutrition : scaled,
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
    fromMacros: read.fromMacros,
  };
}

/** A label's serving line and the same serving worked out per 100 g say the same thing. */
function printedMatches(printed, scaled) {
  if (!printed || !scaled) return false;
  const near = (a, b, slack) => Math.abs(a - b) <= Math.max(slack, b * 0.12);
  return near(printed.calories, scaled.calories, 10) && near(printed.protein, scaled.protein, 1)
    && near(printed.carbs, scaled.carbs, 1) && near(printed.fats, scaled.fats, 1);
}

/** A USDA branded food (nutrients are per 100 g or ml), or null without calories. */
export function foodFromUsda(food, barcode) {
  if (!food) return null;
  const value = (id) => food.foodNutrients?.find((item) => item.nutrientId === id)?.value;
  const read = readCalories({ candidates: [value(1008)], protein: value(1003), carbs: value(1005), fat: value(1004), fiber: value(1079) });
  const per100 = nutrition(read.calories, value(1003), value(1005), value(1004), value(1079), value(2000), value(1093));
  if (!per100) return null;

  const amount = Number(food.servingSize);
  const unit = unitOf(food.servingSizeUnit);
  const serving = Number.isFinite(amount) && amount > 0
    ? {
        label: food.householdServingFullText
          ? `${food.householdServingFullText} (${round(amount)} ${unit})`
          : `1 serving (${round(amount)} ${unit})`,
        amount: round(amount),
        // USDA keeps branded foods per 100 g, worked back from the label; rounded the way the
        // label rounds, the serving reads as printed.
        nutrition: asPrinted(nutrition(
          (per100.calories * amount) / 100,
          (per100.protein * amount) / 100,
          (per100.carbs * amount) / 100,
          (per100.fats * amount) / 100,
          per100.fiber === undefined ? undefined : (per100.fiber * amount) / 100,
          per100.sugar === undefined ? undefined : (per100.sugar * amount) / 100,
          per100.sodium === undefined ? undefined : (per100.sodium * amount) / 100
        )),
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
    fromMacros: read.fromMacros,
  };
}

/** How far a food's calories sit from its own macros, as a share (0 when they agree). */
function macroGap(n) {
  if (!n) return Infinity;
  const fiber = Math.min(n.fiber ?? 0, n.carbs);
  const high = 4 * n.protein + 4 * n.carbs + 9 * n.fats;
  const low = high - 2 * fiber;
  if (high < 20) return 0;
  return n.calories < low ? (low - n.calories) / low : n.calories > high ? (n.calories - high) / high : 0;
}

const close = (a, b, share, slack) => Math.abs(a - b) <= Math.max(slack, Math.max(a, b) * share);

/**
 * One answer from both databases, with how sure it is (`check`):
 * - 'agree': both have the product with the same numbers.
 * - 'single': one has it, and its numbers add up.
 * - 'differ': they disagree; the one whose calories fit its own macros is shown.
 * - 'macros': the record's calories didn't fit its macros, so they were worked out from them.
 * When they agree, the one with a serving wins, then USDA (from the maker's own data), under
 * Open Food Facts' name.
 */
export function combineSources(fromOff, fromUsda) {
  const clean = ({ fromMacros, ...food }, check) => ({ ...food, check: fromMacros ? 'macros' : check });
  const found = [fromUsda, fromOff].filter(Boolean);
  if (found.length === 0) return null;
  if (found.length === 1) return clean(found[0], 'single');

  const [usda, off] = found;
  if (!usda.per100 || !off.per100) return clean(usda.per100 ? usda : off, 'single');
  const agree = close(usda.per100.calories, off.per100.calories, 0.1, 15)
    && close(usda.per100.protein, off.per100.protein, 0.15, 2)
    && close(usda.per100.carbs, off.per100.carbs, 0.15, 3)
    && close(usda.per100.fats, off.per100.fats, 0.15, 2);
  if (agree) {
    const pick = !usda.serving && off.serving ? off : usda;
    // USDA's names carry package sizes and capitals ("PRINGLES CRISPS ORIGINAL 5.2OZ"); Open
    // Food Facts' read like the product.
    const named = off.name !== 'Unnamed product' ? { name: off.name, brand: off.brand ?? pick.brand } : {};
    return { ...clean(pick, 'agree'), ...named, check: 'agree' };
  }
  const quality = (food) => (food.fromMacros ? 1 : macroGap(food.per100));
  return clean(quality(off) < quality(usda) ? off : usda, 'differ');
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

  // Both at once, so they can be checked against each other. A product found once is kept
  // for 30 days; one source being down shouldn't hide an answer from the other.
  const [off, usda] = await Promise.allSettled([
    cached(`barcode:v2:off:${barcode}`, 30, () => fromOpenFoodFacts(barcode)),
    cached(`barcode:v2:usda:${barcode}`, 30, () => fromUsda(barcode)),
  ]);
  for (const result of [off, usda]) {
    if (result.status === 'rejected') console.error('Barcode lookup error:', result.reason?.message);
  }
  const food = combineSources(off.value ?? null, usda.value ?? null);
  if (food) return res.json({ food });

  if (off.status === 'rejected' && usda.status === 'rejected') {
    return res.status(503).json({ message: 'Barcode lookup is unavailable right now. You can still log it by typing the numbers.' });
  }
  return res.status(404).json({ message: NOT_FOUND });
};
