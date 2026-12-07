import { generateChatCompletion, generateVisionCompletion } from '../ai/config/aiProvider.js';

/**
 * "Describe a meal" and "photo of a meal": a sentence like "chipotle bowl, chicken, rice, beans, guac" becomes an
 * estimate per item that the user checks and adjusts before logging. It is always shown as
 * an estimate; the clients never log it without the user seeing it.
 */

const MAX_ITEMS = 12;

const ESTIMATE_PROMPT = `You estimate the nutrition of a meal someone describes, for a food log.
Reply with JSON only, no other text:
{"title": "<what they'd call the meal, under 40 characters>", "items": [{"name": "<short food name>", "grams": <number>, "calories": <number>, "protein": <number>, "carbs": <number>, "fats": <number>, "fiber": <number>, "sugar": <number>, "sodium": <milligrams>}]}
- One item per food. Use the amounts they give (convert cups, pieces or ounces to grams); otherwise a typical single portion.
- Numbers are for that amount, not per 100 g. Drinks: grams equal millilitres.
- Use USDA values, and a chain's published numbers for its items (a Big Mac is McDonald's own figure). Don't round everything to tens.
- Read every word that changes the numbers: plant milks (oat, almond, soy) are not dairy milk, "light" or "diet" versions are not the regular one, and fried is not grilled.
- If it isn't food, reply {"title": "", "items": []}.`;

const number = (value, max) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= max ? Math.round(parsed * 10) / 10 : null;
};

/**
 * The model's reply as a checked estimate, or null when it isn't one. Items with impossible
 * numbers are dropped; when calories disagree with the macros by more than a quarter, the
 * macros win (4 kcal per gram of protein and carbs, 9 per gram of fat).
 */
export function parseMealEstimate(content) {
  if (typeof content !== 'string') return null;
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed;
  try {
    parsed = JSON.parse(content.slice(start, end + 1));
  } catch {
    return null;
  }
  const items = (Array.isArray(parsed?.items) ? parsed.items : [])
    .slice(0, MAX_ITEMS)
    .map((item) => {
      const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 60) : '';
      const grams = number(item?.grams, 2000);
      const protein = number(item?.protein, 300);
      const carbs = number(item?.carbs, 500);
      const fats = number(item?.fats, 300);
      const fiber = number(item?.fiber, 100);
      const sugar = number(item?.sugar, 300);
      const sodium = number(item?.sodium, 20000);
      let calories = number(item?.calories, 4000);
      if (!name || !grams || calories === null || protein === null || carbs === null || fats === null) return null;
      const fromMacros = protein * 4 + carbs * 4 + fats * 9;
      if (fromMacros > 0 && Math.abs(calories - fromMacros) > fromMacros * 0.25) calories = Math.round(fromMacros);
      return { name: name.charAt(0).toUpperCase() + name.slice(1), grams, calories, protein, carbs, fats, ...(fiber !== null && { fiber }), ...(sugar !== null && { sugar }), ...(sodium !== null && { sodium }) };
    })
    .filter(Boolean);
  if (!items.length) return null;
  const title = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 60) : items.map((item) => item.name).join(', ').slice(0, 60);
  return { title, items };
}

/** POST /api/food/estimate { description } */
export const estimateMeal = async (req, res) => {
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  if (description.length < 3) {
    return res.status(400).json({ message: 'Describe what you ate, e.g. "two eggs and toast".' });
  }
  if (description.length > 300) {
    return res.status(400).json({ message: 'Keep it under 300 characters.' });
  }
  try {
    const { content } = await generateChatCompletion([
      { role: 'system', content: ESTIMATE_PROMPT },
      { role: 'user', content: description },
    ], { temperature: 0, light: true });
    const estimate = parseMealEstimate(content);
    if (!estimate) {
      return res.status(422).json({ message: "That didn't read as a meal. Try naming the foods, like \"chicken, rice and broccoli\"." });
    }
    return res.json(estimate);
  } catch (error) {
    console.error('Meal estimate error:', error);
    return res.status(503).json({ message: 'Estimates are unavailable right now. Search the foods or type the numbers instead.' });
  }
};

const PHOTO_PROMPT = `You estimate the nutrition of the meal in a photo, for a food log.
Reply with JSON only, no other text:
{"title": "<what they'd call the meal, under 40 characters>", "items": [{"name": "<short food name>", "grams": <number>, "calories": <number>, "protein": <number>, "carbs": <number>, "fats": <number>, "fiber": <number>, "sugar": <number>, "sodium": <milligrams>}]}
- One item per food you can see. Judge each portion from the plate, bowl, hand or packaging around it.
- If a note says what's in it or how much, trust the note over the photo.
- Numbers are for that amount, not per 100 g. Drinks: grams equal millilitres.
- Use USDA values, and a chain's published numbers for its items (a Big Mac is McDonald's own figure). Don't round everything to tens.
- Read every word that changes the numbers: plant milks (oat, almond, soy) are not dairy milk, "light" or "diet" versions are not the regular one, and fried is not grilled.
- If there is no food in the photo, reply {"title": "", "items": []}.`;

/** A shrunk JPEG is well under this; anything larger isn't a photo this endpoint expects. */
const MAX_PHOTO_BASE64 = 900_000;

/**
 * The photo and note from a request body, or an error message. The photo is base64 JPEG
 * (the client shrinks it first); it is passed to the model and never stored.
 */
export function readMealPhoto(body) {
  const photo = typeof body?.photo === 'string' ? body.photo.replace(/^data:image\/jpeg;base64,/, '').trim() : '';
  if (!photo) return { error: 'Add a photo of your meal.' };
  if (photo.length > MAX_PHOTO_BASE64) return { error: 'That photo is too large. Try again with a smaller one.' };
  // Base64 of a JPEG always starts with /9j/ (the bytes FF D8 FF).
  if (!/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo)) return { error: 'That photo couldn’t be read. Try another one.' };
  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 200) : '';
  return { photo, note };
}

/** POST /api/food/estimate-photo { photo, note? } */
export const estimateMealPhoto = async (req, res) => {
  const { photo, note, error } = readMealPhoto(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const { content } = await generateVisionCompletion({
      system: PHOTO_PROMPT,
      text: note ? `Estimate this meal. Note from me: ${note}` : 'Estimate this meal.',
      jpegBase64: photo,
      temperature: 0,
    });
    const estimate = parseMealEstimate(content);
    if (!estimate) {
      return res.status(422).json({ message: "No food showed up in that photo. Try one that's closer to the plate, or describe it instead." });
    }
    return res.json(estimate);
  } catch (err) {
    console.error('Meal photo estimate error:', err);
    return res.status(503).json({ message: 'Photo estimates are unavailable right now. Describe the meal or search the foods instead.' });
  }
};
