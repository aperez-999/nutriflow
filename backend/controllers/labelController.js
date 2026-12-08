import { generateVisionCompletion } from '../ai/config/aiProvider.js';
import { chooseCalories } from './barcodeController.js';
import { readMealPhoto } from './mealEstimateController.js';

/**
 * A photo of a package's Nutrition Facts panel, read into the same shape as a barcode lookup,
 * for products the databases don't know. The numbers are what the label prints, per serving;
 * the client shows them for the user to name and check before anything is logged. The photo
 * is passed to the model and never stored.
 */

const LABEL_PROMPT = `You read a photo of a food package's Nutrition Facts panel, for a food log.
Reply with JSON only, no other text:
{"name": "<the product's name if it shows, else "">", "servingLabel": "<the serving size as printed, e.g. "1 bagel (95g)">", "servingGrams": <grams or ml in one serving, or null>, "unit": "<g, or ml for a drink>", "calories": <number>, "protein": <g>, "carbs": <g, total carbohydrate>, "fat": <g, total fat>, "fiber": <g>, "sugar": <g, total sugars>, "sodium": <mg>}
- Copy the numbers exactly as printed for one serving (the "per serving" column when there are two).
- Leave out a nutrient the label doesn't show.
- If the photo isn't a nutrition label, reply {"calories": null}.`;

const amount = (value, max) => {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= max ? Math.round(parsed * 10) / 10 : undefined;
};

/** The model's reading as a barcode food, or null when it isn't a label. */
export function parseLabel(content, barcode) {
  if (typeof content !== 'string') return null;
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let label;
  try {
    label = JSON.parse(content.slice(start, end + 1));
  } catch {
    return null;
  }
  const printed = amount(label?.calories, 5000);
  if (printed === undefined) return null;
  const protein = amount(label.protein, 500) ?? 0;
  const carbs = amount(label.carbs, 500) ?? 0;
  const fats = amount(label.fat, 500) ?? 0;
  const fiber = amount(label.fiber, 200);
  const sugar = amount(label.sugar, 500);
  const sodium = amount(label.sodium, 20000);
  // A misread digit shows as calories far from the macros; those then decide.
  const calories = chooseCalories({ candidates: [printed], protein, carbs, fat: fats, fiber });
  const perServing = {
    calories: Math.round(calories * 10) / 10, protein, carbs, fats,
    ...(fiber !== undefined && { fiber }), ...(sugar !== undefined && { sugar }), ...(sodium !== undefined && { sodium: Math.round(sodium) }),
  };
  const grams = amount(label.servingGrams, 2000);
  const unit = label.unit === 'ml' ? 'ml' : 'g';
  const per100 = grams
    ? Object.fromEntries(Object.entries(perServing).map(([key, value]) => [key, Math.round((value * 1000) / grams) / 10]))
    : null;
  const servingLabel = typeof label.servingLabel === 'string' && label.servingLabel.trim()
    ? label.servingLabel.trim().slice(0, 60)
    : grams ? `1 serving (${grams} ${unit})` : '1 serving';
  return {
    barcode: barcode || null,
    name: typeof label.name === 'string' ? label.name.trim().slice(0, 80) : '',
    brand: null,
    source: 'Nutrition label',
    unit,
    per100,
    serving: { label: servingLabel, amount: grams ?? null, nutrition: perServing },
  };
}

/** POST /api/food/read-label { photo, barcode? } */
export const readLabel = async (req, res) => {
  const { photo, error } = readMealPhoto(req.body);
  if (error) return res.status(400).json({ message: error.replace('of your meal', 'of the label') });
  const barcode = typeof req.body?.barcode === 'string' && /^\d{8,14}$/.test(req.body.barcode) ? req.body.barcode : null;
  try {
    const { content } = await generateVisionCompletion({
      system: LABEL_PROMPT,
      text: 'Read this Nutrition Facts label.',
      jpegBase64: photo,
      temperature: 0,
    });
    const food = parseLabel(content, barcode);
    if (!food) {
      return res.status(422).json({ message: "That didn't look like a Nutrition Facts label. Try a closer, straighter photo of it." });
    }
    return res.json(food);
  } catch (err) {
    console.error('Label read error:', err);
    return res.status(503).json({ message: "Labels can't be read right now. Type the numbers instead." });
  }
};
