import Diet from '../models/Diet.js';
import asyncHandler from 'express-async-handler';
import { validationResult } from 'express-validator';

// The usual four in their usual spelling; any other name an account gave its meals is kept as typed.
const STANDARD_MEALS = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

export function normalizeMealType(value) {
  const mealType = String(value || '').trim().replace(/\s+/g, ' ');
  if (!mealType || mealType.length > 30) return null;
  return STANDARD_MEALS[mealType.toLowerCase()] || mealType;
}

function parseNumber(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function buildDietInput(body, { partial = false } = {}) {
  const next = {};

  if (body.date !== undefined) {
    const parsedDate = new Date(body.date);
    if (Number.isNaN(parsedDate.getTime())) {
      throw new Error('Please provide a valid date');
    }
    next.date = parsedDate;
  } else if (!partial) {
    throw new Error('Please provide a valid date');
  }

  if (body.mealType !== undefined) {
    const mealType = normalizeMealType(body.mealType);
    if (!mealType) {
      throw new Error('Please provide a valid meal type');
    }
    next.mealType = mealType;
  } else if (!partial) {
    throw new Error('Please provide a valid meal type');
  }

  if (body.foodName !== undefined) {
    const foodName = String(body.foodName || '').trim();
    if (!foodName) {
      throw new Error('Please provide a food name');
    }
    next.foodName = foodName;
  } else if (!partial) {
    throw new Error('Please provide a food name');
  }

  if (body.calories !== undefined) {
    const calories = parseNumber(body.calories);
    if (calories === null || calories < 0) {
      throw new Error('Please provide valid calories');
    }
    next.calories = calories;
  } else if (!partial) {
    throw new Error('Please provide valid calories');
  }

  if (body.protein !== undefined) {
    const protein = parseNumber(body.protein);
    if (protein === null || protein < 0) {
      throw new Error('Please provide valid protein');
    }
    next.protein = protein;
  }

  if (body.carbs !== undefined) {
    const carbs = parseNumber(body.carbs);
    if (carbs === null || carbs < 0) {
      throw new Error('Please provide valid carbs');
    }
    next.carbs = carbs;
  }

  if (body.fats !== undefined) {
    const fats = parseNumber(body.fats);
    if (fats === null || fats < 0) {
      throw new Error('Please provide valid fats');
    }
    next.fats = fats;
  }

  for (const field of ['fiber', 'sugar', 'sodium']) {
    if (body[field] === undefined || body[field] === null || body[field] === '') continue;
    const value = parseNumber(body[field]);
    if (value === null || value < 0) {
      throw new Error(`Please provide valid ${field}`);
    }
    next[field] = value;
  }

  if (body.notes !== undefined) {
    const notes = String(body.notes || '').trim();
    next.notes = notes || undefined;
  }

  if (body.grams !== undefined && body.grams !== null && body.grams !== '') {
    const grams = parseNumber(body.grams);
    if (grams === null || grams <= 0 || grams > 5000) {
      throw new Error('Please provide an amount between 0 and 5000 g');
    }
    next.grams = Math.round(grams * 10) / 10;
    next.unit = body.unit === 'ml' ? 'ml' : 'g';
  }

  if (body.portion !== undefined) {
    next.portion = parsePortion(body.portion);
  }

  return next;
}

const PORTION_KINDS = ['serving', 'measure', 'gram', 'ounce', 'millilitre', 'fluidOunce'];

/** The amount as picked ({ quantity, kind, name, size }); null clears it. */
export function parsePortion(value) {
  if (value === null || value === '') return null;
  if (typeof value !== 'object') throw new Error('Please provide a valid portion');
  const quantity = parseNumber(value.quantity);
  const name = String(value.name ?? '').trim();
  const size = value.size === undefined || value.size === null ? undefined : parseNumber(value.size);
  if (quantity === null || quantity <= 0 || quantity > 5000 || !PORTION_KINDS.includes(value.kind)
      || !name || name.length > 80 || size === null || (size !== undefined && (size <= 0 || size > 5000))) {
    throw new Error('Please provide a valid portion');
  }
  return { quantity, kind: value.kind, name, ...(size !== undefined && { size }) };
}

// @desc    Get all diets for a user
// @route   GET /api/diets
// @access  Private
export const getDiets = asyncHandler(async (req, res) => {
    const diets = await Diet.find({ user: req.user._id });
    res.status(200).json(diets);
});

// @desc    Create a new diet
// @route   POST /api/diets
// @access  Private
export const createDiet = asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        res.status(400);
        throw new Error(errors.array()[0]?.msg || 'Invalid diet input');
    }

    let dietInput;
    try {
      dietInput = buildDietInput(req.body);
    } catch (error) {
      res.status(400);
      throw new Error(error.message);
    }

    const diet = await Diet.create({
        user: req.user._id,
        ...dietInput,
        protein: dietInput.protein ?? 0,
        carbs: dietInput.carbs ?? 0,
        fats: dietInput.fats ?? 0
    });

    res.status(201).json(diet);
});

// @desc    Update a diet
// @route   PUT /api/diets/:id
// @access  Private
export const updateDiet = asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        res.status(400);
        throw new Error(errors.array()[0]?.msg || 'Invalid diet input');
    }

    const diet = await Diet.findById(req.params.id);

    if (!diet) {
        res.status(404);
        throw new Error('Diet record not found');
    }

    // Verify ownership
    if (diet.user.toString() !== req.user._id.toString()) {
        res.status(403);
        throw new Error('Not authorized to update this diet record');
    }

    let updates;
    try {
      updates = buildDietInput(req.body, { partial: true });
    } catch (error) {
      res.status(400);
      throw new Error(error.message);
    }

    const updatedDiet = await Diet.findByIdAndUpdate(
        req.params.id,
        updates,
        { new: true, runValidators: true }
    );

    res.status(200).json(updatedDiet);
});

// @desc    Delete a diet
// @route   DELETE /api/diets/:id
// @access  Private
export const deleteDiet = asyncHandler(async (req, res) => {
    const diet = await Diet.findById(req.params.id);

    if (!diet) {
        res.status(404);
        throw new Error('Diet record not found');
    }

    // Verify ownership
    if (diet.user.toString() !== req.user._id.toString()) {
        res.status(403);
        throw new Error('Not authorized to delete this diet record');
    }

    await diet.deleteOne();
    res.status(200).json({ id: req.params.id });
});
