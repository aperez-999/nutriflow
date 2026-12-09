import { cached } from '../utils/lookupCache.js';
import { readCalories } from './barcodeController.js';
import FoodPick from '../models/FoodPick.js';


const FOOD_STOP_WORDS = new Set(['and', '&', 'with', 'the', 'a', 'an', 'of']);
const FOOD_FALLBACKS = [
  { description: 'Chicken breast with rice', nutrition: { calories: 330, protein: 32, carbs: 28, fats: 8 } },
  { description: 'Greek yogurt bowl', nutrition: { calories: 190, protein: 17, carbs: 16, fats: 4 } },
  { description: 'Salmon with potatoes', nutrition: { calories: 410, protein: 30, carbs: 27, fats: 18 } },
  { description: 'Eggs and toast', nutrition: { calories: 280, protein: 17, carbs: 21, fats: 12 } },
  { description: 'Turkey sandwich', nutrition: { calories: 360, protein: 24, carbs: 34, fats: 11 } },
];

function tokenizeSearchText(text = '') {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .map((token) => token.trim())
    .filter((token) => token && !FOOD_STOP_WORDS.has(token));
}

// Words that describe how a food is prepared, not a different food.
const DESCRIPTORS = new Set(['raw', 'cooked', 'plain', 'whole', 'fresh', 'nfs', 'regular', 'prepared', 'boiled', 'baked',
  'grilled', 'roasted', 'steamed', 'no', 'added', 'fat', 'salt', 'skin', 'not', 'eaten', 'without', 'unsalted', 'large', 'medium', 'small',
  'boneless', 'skinless', 'meat', 'only', 'uncooked', 'unprepared', 'grade']);

/**
 * How well a food matches the search. USDA names plain foods "Rice, white, cooked" and
 * "Fish, salmon, grilled", so a name part that is the search itself counts most; then the
 * words matched; then a small preference for plainer names and foods with household measures.
 */
export function rankFoodResult(food, query) {
  const normalizedQuery = query.trim().toLowerCase();
  const description = (food.description || '').toLowerCase();
  const haystack = `${description} ${(food.brandOwner || '').toLowerCase()} ${(food.ingredients || '').toLowerCase()}`;
  const tokens = tokenizeSearchText(query);
  // "eggs" and "egg" are the same word here.
  const stem = (word) => (word.length > 3 ? word.replace(/(es|s)$/, '') : word);
  const sameWords = (a, b) => a.length === b.length && a.every((word) => b.some((other) => stem(other) === stem(word)));
  const segments = description.split(',').map((part) => tokenizeSearchText(part));
  // The name without USDA's commas, so "Chicken, breast, raw" reads like "Chicken breast, raw".
  const plainName = segments.flat().join(' ');
  const plainQuery = tokens.join(' ');

  let score = 0;
  if (description === normalizedQuery) score += 120;
  if (segments.some((part) => sameWords(part, tokens)) || sameWords(segments.slice(0, 2).flat(), tokens)) score += 45;
  if (description.startsWith(normalizedQuery) || plainName.startsWith(plainQuery)) score += 40;
  if (description.includes(normalizedQuery) || plainName.includes(plainQuery)) score += 25;

  const matchedTokens = tokens.filter((token) => haystack.includes(token)).length;
  score += matchedTokens * 18;
  if (tokens.length > 1 && matchedTokens === tokens.length) score += 40;

  // Words in the name that aren't the search or a way of preparing it.
  const extraWords = segments.flat().filter((word) => !DESCRIPTORS.has(word) && !tokens.some((token) => word.startsWith(token))).length;
  const dataType = (food.dataType || '').toLowerCase();
  // Foundation foods are USDA's measured staples ("Chicken, breast, boneless, skinless, raw"):
  // the plain food most people mean, when the name is the food and nothing else ("Rice,
  // white, puffed" is another food).
  if (dataType.includes('foundation')) score += extraWords === 0 ? 24 : 12;
  else if (dataType.includes('survey')) score += 14;
  else if (dataType.includes('legacy')) score += 12;
  else if (dataType.includes('branded')) score += 8;

  if (food.nutrition?.protein >= 15) score += 4;
  if (food.nutrition?.calories > 0) score += 8;

  // The plainer match first: "Banana, raw" before "Banana split".
  score -= Math.min(extraWords, 6) * 5;
  // A food with cups, slices or pieces is easier to log, and the common ones have the most.
  score += Math.min(food.measures?.length || 0, 5) * 1.5;

  return score;
}

/**
 * The results in the order to show them. A search that names a brand ("quest bar") shows
 * that brand first. Otherwise plain foods come first (up to five), then packaged ones: a
 * packaged food called just "BANANA" is usually a flavor or a mix, not a banana.
 */
export function orderFoodResults(foods, query, picks = {}) {
  const tokens = tokenizeSearchText(query);
  const ranked = foods
    .map((food) => ({ ...food, matchScore: rankFoodResult(food, query) }))
    .sort((a, b) => b.matchScore - a.matchScore);
  // A search word names a brand when packaged foods carry it in their maker's name and no
  // plain food is called by it ("quest" in "quest bar", but not "protein").
  const isBranded = (food) => (food.dataType || '').toLowerCase().includes('branded');
  const plainNames = ranked.filter((food) => !isBranded(food)).map((food) => (food.description || '').toLowerCase()).join(' ');
  const brandWords = tokens.filter((token) => token.length > 2 && !plainNames.includes(token));
  const fromNamedBrand = ranked.filter((food) => isBranded(food) && brandWords.some((token) => (food.brandOwner || '').toLowerCase().includes(token)));
  const rest = ranked.filter((food) => !fromNamedBrand.includes(food));
  // The ones people log most for this kind of search lead the rest, most picked first.
  const picked = (food) => picks[String(food.fdcId)] || 0;
  const popular = rest.filter((food) => picked(food) > 0).sort((a, b) => picked(b) - picked(a));
  const others = rest.filter((food) => !popular.includes(food));
  const plain = others.filter((food) => !isBranded(food));
  const packaged = others.filter(isBranded);
  return [...fromNamedBrand, ...popular, ...plain.slice(0, 5), ...packaged, ...plain.slice(5)].slice(0, 8);
}

function buildFallbackFoods(query) {
  const tokens = tokenizeSearchText(query);
  return FOOD_FALLBACKS
    .map((food, index) => ({
      fdcId: `fallback-food-${index}`,
      description: food.description,
      brandOwner: null,
      ingredients: null,
      dataType: 'Fallback',
      nutrition: {
        ...food.nutrition,
        fiber: 0,
        sugar: 0,
        sodium: 0,
      },
      servingSize: 1,
      servingSizeUnit: 'serving',
      matchScore: tokens.filter((token) => food.description.toLowerCase().includes(token)).length,
    }))
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, 5);
}

const round1 = (value) => Math.round(value * 10) / 10;

// USDA rows that aren't a measure someone would pick.
const NOT_A_MEASURE = /^(quantity not specified|guideline amount|nfs\b)/i;
// Units the app already offers on its own.
const PLAIN_UNIT = /^(oz|ounces?|fl oz|g|grams?|ml|millilit(er|re)s?)\b/i;

/**
 * A food's household measures, as "1 <label>" = grams: { label: 'cup, cooked', grams: 158 }.
 * Most useful first (USDA's rank), at most five.
 */
export function householdMeasures(food) {
  const seen = new Set();
  const measures = [];
  const ranked = [...(food.foodMeasures || [])].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  for (const measure of ranked) {
    const text = String(measure.disseminationText || '').trim();
    const grams = Number(measure.gramWeight);
    const label = text.match(/^1\s+(.+)$/)?.[1]?.trim();
    if (!label || !(grams > 0) || NOT_A_MEASURE.test(text) || NOT_A_MEASURE.test(label) || PLAIN_UNIT.test(label)) continue;
    if (seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    measures.push({ label, grams: round1(grams) });
    if (measures.length === 5) break;
  }
  return measures;
}

/** A USDA search result as the clients use it: nutrition per 100 g (or ml), plus serving and measures. */
export function toFoodResult(food) {
  const nutrients = food.foodNutrients || [];
  const found = (nutrientId) => {
    const value = Number(nutrients.find((n) => n.nutrientId === nutrientId)?.value);
    return Number.isFinite(value) ? Math.round(value * 100) / 100 : undefined;
  };
  const getNutrient = (nutrientId) => found(nutrientId) ?? 0;
  // Fat is "Total lipid" on most records and "Total fat (NLEA)" on some newer ones.
  const fats = found(1004) ?? found(1085) ?? 0;
  // Calories: newer USDA records (Foundation) often have no plain kcal (1008), only the
  // Atwater ones (2047, 2048); and a figure that doesn't fit the macros is a typo. The same
  // check as a barcode's (readCalories) picks the one to trust.
  const calories = readCalories({
    candidates: [found(1008), found(2047), found(2048)],
    protein: getNutrient(1003),
    carbs: getNutrient(1005),
    fat: fats,
    fiber: getNutrient(1079),
  }).calories ?? 0;
  // Servings only count in grams or millilitres (some labels say "45 IU").
  const servingUnit = String(food.servingSizeUnit || 'g').trim().toLowerCase();
  const hasServing = ['g', 'grm', 'gm', 'ml', 'mlt'].includes(servingUnit) && Number(food.servingSize) > 0;
  const household = hasServing && typeof food.householdServingFullText === 'string' ? food.householdServingFullText.trim() : '';

  return {
    fdcId: food.fdcId,
    description: food.description,
    // Newer packaged records name the brand only in brandName.
    brandOwner: food.brandOwner || food.brandName || null,
    ingredients: food.ingredients || null,
    dataType: food.dataType || null,
    nutrition: {
      calories: Math.round(calories * 100) / 100,
      protein: getNutrient(1003),  // Protein
      carbs: getNutrient(1005),    // Carbohydrates
      fats,
      fiber: getNutrient(1079),    // Fiber
      sugar: getNutrient(2000),    // Sugars
      sodium: getNutrient(1093),   // Sodium
    },
    servingSize: hasServing ? food.servingSize : 100,
    servingSizeUnit: hasServing ? food.servingSizeUnit : 'g',
    // A packaged food's serving as its label words it ("2 Tbsp"), when it has one.
    ...(household && { householdServing: household }),
    measures: householdMeasures(food),
  };
}

/**
 * One USDA search, trimmed to what the apps use (USDA's own answer is far larger). With
 * `allWords`, only foods with every word searched ("quest bar" is Quest's bars, not every
 * candy bar), falling back to any word when that finds nothing.
 */
async function searchUsdaFoods(query, dataType, { allWords = false } = {}) {
  let data = await searchUsda(query, dataType, allWords);
  if (allWords && !(data.foods || []).length) data = await searchUsda(query, dataType, false);
  return { foods: (data.foods || []).map(toFoodResult), totalHits: data.totalHits || 0 };
}

async function searchUsda(query, dataType, requireAllWords = false) {
  const response = await fetch(`https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(process.env.USDA_API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, dataType, pageSize: 25, requireAllWords }),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(`USDA API error: ${response.status} - ${errorData.error || response.statusText}`);
  }
  return response.json();
}

// How a food is prepared, which changes what one of it weighs (a cooked breast is lighter).
const PREPARATION = new Set(['raw', 'cooked', 'boiled', 'baked', 'grilled', 'roasted', 'steamed', 'fried', 'poached', 'scrambled']);
const stemWord = (word) => (word.length > 3 ? word.replace(/(es|s)$/, '') : word);

/** A food's name as the food it is and how it is prepared, for matching records of one food. */
function identity(food) {
  const words = tokenizeSearchText(food.description || '').map(stemWord);
  return {
    food: [...new Set(words.filter((word) => !DESCRIPTORS.has(word)))].sort().join(' '),
    preparation: [...new Set(words.filter((word) => PREPARATION.has(word)))].sort().join(' '),
  };
}

/**
 * Plain foods without household measures borrow them from another record of the same food,
 * prepared the same way, in the same results: USDA's measured "Bananas, raw" has none, while
 * "Banana, raw" says what one banana weighs. Only the same food counts ("Rice, white, puffed"
 * never borrows cooked rice's cup).
 */
export function shareMeasures(foods) {
  const isPlain = (food) => !(food.dataType || '').toLowerCase().includes('branded');
  const donors = foods.filter((food) => isPlain(food) && food.measures?.length);
  return foods.map((food) => {
    if (!isPlain(food) || food.measures?.length) return food;
    const mine = identity(food);
    if (!mine.food) return food;
    const donor = donors.find((other) => {
      const theirs = identity(other);
      return theirs.food === mine.food && theirs.preparation === mine.preparation;
    });
    return donor ? { ...food, measures: donor.measures } : food;
  });
}

/**
 * Household measures from USDA's full record of a food, which lists what one of it weighs
 * ("1 egg, whole without shell" = 50.3 g) where the search doesn't. Not the RACC, a label
 * reference amount rather than something you'd count.
 */
export function portionMeasures(details) {
  const seen = new Set();
  const measures = [];
  for (const portion of details?.foodPortions || []) {
    const unit = String(portion.measureUnit?.name || '').trim().toLowerCase();
    const amount = Number(portion.amount) || 1;
    const grams = Number(portion.gramWeight) / amount;
    if (!unit || /^(racc|undetermined)$/.test(unit) || !(grams > 0) || PLAIN_UNIT.test(unit) || seen.has(unit)) continue;
    seen.add(unit);
    measures.push({ label: unit, grams: round1(grams) });
  }
  return measures.slice(0, 5);
}

/**
 * USDA's measured foods (Foundation) shown without measures get them from their full record.
 * That record is slow to fetch, so the search waits for it only a moment: one that arrives
 * later is still kept, for the next search.
 */
async function withWholeMeasures(foods, waitMs = 2500) {
  return Promise.all(foods.map(async (food) => {
    if (food.measures?.length || !(food.dataType || '').toLowerCase().includes('foundation')) return food;
    const lookup = cached(`usda:portions:${food.fdcId}`, 30, () => foodPortionsFromUsda(food.fdcId))
      .catch((error) => {
        console.error('Food portions error:', error.message);
        return null;
      });
    const measures = await Promise.race([lookup, new Promise((resolve) => setTimeout(resolve, waitMs, null))]);
    return measures?.length ? { ...food, measures } : food;
  }));
}

async function foodPortionsFromUsda(fdcId) {
  const response = await fetch(`https://api.nal.usda.gov/fdc/v1/food/${encodeURIComponent(fdcId)}?api_key=${encodeURIComponent(process.env.USDA_API_KEY)}`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`USDA answered ${response.status}`);
  // An empty list is kept too, so a food without measures isn't asked for again each search.
  return portionMeasures(await response.json());
}

/**
 * One of each food: USDA lists the same thing many times over (the same name, maker and
 * numbers under several ids), which would fill the few rows shown.
 */
export function distinctFoods(foods) {
  const seen = new Set();
  return foods.filter((food) => {
    const key = [
      String(food.description || '').trim().toLowerCase(),
      String(food.brandOwner || '').trim().toLowerCase(),
      Math.round(food.nutrition.calories),
    ].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** How often each of these foods has been logged from a search, by fdcId. */
async function pickCounts(foods) {
  try {
    const picks = await FoodPick.find({ key: { $in: foods.map((food) => `usda:${food.fdcId}`) } }).lean();
    return Object.fromEntries(picks.map((pick) => [pick.key.slice('usda:'.length), pick.count]));
  } catch (error) {
    console.error('Food picks read error:', error.message);
    return {};
  }
}

// @desc    Count a search result as logged, so the foods people pick come first
// @route   POST /api/food/picked
export const foodPicked = async (req, res) => {
  const fdcId = String(req.body?.fdcId ?? '');
  if (!/^\d{1,10}$/.test(fdcId)) {
    return res.status(400).json({ message: 'That is not a food from the search.' });
  }
  await FoodPick.updateOne(
    { key: `usda:${fdcId}` },
    { $inc: { count: 1 }, $set: { lastPickedAt: new Date() } },
    { upsert: true }
  );
  res.json({ ok: true });
};

export const searchFood = async (req, res) => {
  try {
    const rawQuery = typeof req.query?.query === 'string' ? req.query.query : '';
    const query = rawQuery.trim();
    
    if (!query || query.length < 2) {
      return res.status(400).json({ message: 'Search query must be at least 2 characters' });
    }

    const queryTokens = tokenizeSearchText(query);
    if (queryTokens.length === 0) {
      return res.status(400).json({ message: 'Enter a more specific food search.' });
    }

    if (!process.env.USDA_API_KEY) {
      return res.status(200).json({
        foods: buildFallbackFoods(query),
        totalResults: 0,
        message: 'USDA search is unavailable right now. Showing fallback suggestions.',
      });
    }

    // Plain foods (with household measures like "1 cup, cooked") and packaged ones are asked
    // for separately, each in USDA's relevance order, so a search for "banana" finds bananas
    // before banana syrup; the ranking below then merges them.
    // Each half is cached for 30 days by the words searched.
    const words = queryTokens.join(' ');
    const [generic, branded] = await Promise.allSettled([
      cached(`usda:v2:plain:${words}`, 30, () => searchUsdaFoods(query, ['Foundation', 'SR Legacy', 'Survey (FNDDS)'])),
      // Packaged foods by every word: USDA otherwise matches any one of them.
      cached(`usda:v4:branded:${words}`, 30, () => searchUsdaFoods(query, ['Branded'], { allWords: true })),
    ]);
    if (generic.status === 'rejected' && branded.status === 'rejected') throw generic.reason;
    const halves = [generic, branded].filter((result) => result.status === 'fulfilled').map((result) => result.value);
    const transformedFoods = halves.flatMap((half) => half.foods);
    const totalHits = halves.reduce((sum, half) => sum + half.totalHits, 0);

    // No calories means an incomplete entry; over 900 per 100 g (pure fat) is a typo.
    const validFoods = shareMeasures(distinctFoods(transformedFoods.filter((food) => food.nutrition.calories > 0 && food.nutrition.calories <= 900)));
    const ordered = orderFoodResults(validFoods, query, await pickCounts(validFoods));

    res.status(200).json({
      foods: await withWholeMeasures(ordered),
      totalResults: totalHits,
    });

  } catch (error) {
    console.error('Food search error:', error);
    const rawQuery = typeof req.query?.query === 'string' ? req.query.query : '';
    const query = rawQuery.trim();
    res.status(200).json({ 
      foods: buildFallbackFoods(query),
      totalResults: 0,
      message: 'Food search is temporarily unavailable. Showing fallback suggestions instead.',
      error: error.message, 
    });
  }
};
