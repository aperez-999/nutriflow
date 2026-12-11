import { generateChatCompletion } from '../ai/config/aiProvider.js';
import WeighIn from '../models/WeighIn.js';

/**
 * "Describe a workout": a sentence like "45 min push day, heavy bench and dips" becomes a
 * workout to check before logging. The model only reads the sentence (what, how long, how
 * hard, and a MET value from the Compendium of Physical Activities); the calories are worked
 * out here, from the MET, the minutes and the person's weight, so they are the same every time.
 */

const TYPES = ['Cardio', 'Strength', 'Flexibility', 'Sports', 'Other'];
const INTENSITIES = ['Low', 'Medium', 'High'];
const FALLBACK_KG = 70;

const ESTIMATE_PROMPT = `You read a workout someone describes, for a training log.
Reply with JSON only, no other text:
{"name": "<short name without the time, under 40 characters, e.g. Push day, 5 km run, Yoga>", "type": "Cardio|Strength|Flexibility|Sports|Other", "minutes": <number>, "intensity": "Low|Medium|High", "met": <number>,
 "exercises": [{"name": "<the exercise's usual full name, e.g. Bench Press, Incline Dumbbell Press, Pull-ups, Running>", "sets": [{"weight": <number or null>, "unit": "kg|lb", "reps": <number or null>, "seconds": <number or null>}]}]}
- exercises: every exercise they name, in order, one entry per set ("3 sets of 8 at 135" is three sets). Weight as they said it, with its unit (lb when they say lbs, pounds or a plate count in pounds, else kg); null for bodyweight. Timed work (a plank, a run) goes in seconds. An empty list when they name none.
- minutes: the time they give; otherwise a typical session for it (strength 60, a run at an easy pace from its distance).
- met: the Compendium of Physical Activities value for that activity at that effort (weight lifting: hard 6, moderate 5, light 3.5; running 10 km/h 9.8, 12 km/h 11.5; brisk walking 4.3; yoga: easy or hatha 2.5, vinyasa 4; cycling moderate 8; basketball game 6.5, casual 4.5).
- intensity: from the words they use (easy, light, heavy, hard, intervals) or the pace.
- If it isn't exercise, reply {"name": "", "minutes": 0}.`;

const number = (value, min, max) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
};

/** The model's reply as a checked workout (without calories), or null when it isn't one. */
export function parseWorkoutEstimate(content) {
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
  const name = typeof parsed?.name === 'string' ? parsed.name.trim().slice(0, 60) : '';
  const minutes = number(parsed?.minutes, 1, 600);
  const met = number(parsed?.met, 1, 20);
  if (!name || !minutes || !met) return null;
  const pick = (value, options, fallback) =>
    options.find((option) => option.toLowerCase() === String(value || '').toLowerCase()) || fallback;
  return {
    exercises: readExercises(parsed.exercises),
    workoutName: name.charAt(0).toUpperCase() + name.slice(1),
    type: pick(parsed.type, TYPES, 'Other'),
    duration: Math.round(minutes),
    intensity: pick(parsed.intensity, INTENSITIES, 'Medium'),
    met: Math.round(met * 10) / 10,
  };
}

const LB_TO_KG = 0.45359237;

/** The model's exercises, checked, with every weight in kilograms. */
export function readExercises(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 30).map((exercise) => {
    const name = typeof exercise?.name === 'string' ? exercise.name.trim().slice(0, 60) : '';
    const sets = (Array.isArray(exercise?.sets) ? exercise.sets : []).slice(0, 30).map((set) => {
      const weight = number(set?.weight, 0.5, 1000);
      const reps = number(set?.reps, 1, 500);
      const seconds = number(set?.seconds, 1, 6 * 3600);
      const kg = weight && (String(set?.unit).toLowerCase() === 'lb' ? weight * LB_TO_KG : weight);
      return {
        ...(kg && { weightKg: Math.round(kg * 100) / 100 }),
        ...(reps && { reps: Math.round(reps) }),
        ...(seconds && { seconds: Math.round(seconds) }),
      };
    }).filter((set) => set.reps || set.seconds);
    return { name, sets };
  }).filter((exercise) => exercise.name && exercise.sets.length);
}

/**
 * Active calories from a MET value: (MET − 1) × body weight (kg) × hours. One MET is what resting
 * burns, which the day's calorie target already counts, so it is left out, as watches do.
 */
export function caloriesFromMet(met, kg, minutes) {
  return Math.round(Math.max(met - 1, 0) * kg * (minutes / 60));
}

/** The latest weigh-in, else the weight on the profile, else a typical adult's. */
async function weightOf(user) {
  const latest = await WeighIn.findOne({ user: user._id }).sort({ date: -1 }).select('kg').lean();
  return latest?.kg || user.body?.weightKg || FALLBACK_KG;
}

/** POST /api/workouts/estimate { description } */
export const estimateWorkout = async (req, res) => {
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  if (description.length < 3) {
    return res.status(400).json({ message: 'Describe the workout, e.g. "45 min push day".' });
  }
  // A whole notebook page fits, not only a sentence.
  if (description.length > 1500) {
    return res.status(400).json({ message: 'Keep it under 1,500 characters.' });
  }
  try {
    const { content } = await generateChatCompletion([
      { role: 'system', content: ESTIMATE_PROMPT },
      { role: 'user', content: description },
    ], { temperature: 0, light: true });
    const workout = parseWorkoutEstimate(content);
    if (!workout) {
      return res.status(422).json({ message: 'That didn\'t read as a workout. Try "30 min easy run" or "legs, 1 hour".' });
    }
    const kg = await weightOf(req.user);
    return res.json({
      workout: { ...workout, caloriesBurned: caloriesFromMet(workout.met, kg, workout.duration) },
      // So the client can work the calories out again when the minutes change.
      kg,
    });
  } catch (error) {
    console.error('Workout estimate error:', error.message);
    return res.status(503).json({ message: 'Estimates are unavailable right now. You can still log it by hand.' });
  }
};
