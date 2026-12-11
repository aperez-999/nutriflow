/**
 * get_coach_context: everything the coach should know about one person before answering,
 * read from their account each time (so it is always current, and the user can see and
 * change every part of it): who they are and what they're after, their day so far against
 * today's targets, the last seven days, and what the coach has saved from earlier chats.
 */

import Diet from '../../models/Diet.js';
import Workout from '../../models/Workout.js';
import User from '../../models/User.js';
import CheckIn from '../../models/CheckIn.js';
import CoachNote from '../../models/CoachNote.js';
import { calculateReadinessScore } from '../../../shared/readinessScore.js';
import WeighIn from '../../models/WeighIn.js';
import { energyBalance } from '../../utils/energyBalance.js';

const LEVEL_LABEL = { high: 'Push day', moderate: 'Steady day', low: 'Recovery day' };
const DAY_MS = 86400000;
const NOTE_LIMIT = 30;

/** A time zone the runtime knows, or UTC. */
export function safeTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return typeof timeZone === 'string' && timeZone ? timeZone : 'UTC';
  } catch {
    return 'UTC';
  }
}

/** "2026-10-28": the calendar day a moment falls on where the user is. */
export function dayKeyIn(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(date));
}

/** Short lines of plain text a client sent, at most `max` of them, each cut to 220 characters. */
export function cleanLines(value, max) {
  const list = Array.isArray(value) ? value : value == null ? [] : [value];
  return list
    .filter((line) => typeof line === 'string')
    .map((line) => line.replace(/\s+/g, ' ').trim().slice(0, 220))
    .filter(Boolean)
    .slice(0, max);
}

/** The verdict a client showed, if it is well formed. */
function cleanVerdict(verdict) {
  const score = Number(verdict?.score);
  if (!LEVEL_LABEL[verdict?.level] || !Number.isInteger(score) || score < 0 || score > 100) return null;
  return { level: verdict.level, score };
}

/** Activity levels for maintenance, with their usual multipliers of resting burn. */
const ACTIVITY = [
  ['mostly sitting, little exercise', 1.2],
  ['1 to 3 workouts a week', 1.375],
  ['3 to 5 workouts a week', 1.55],
  ['6 or 7 workouts a week', 1.725],
];

/**
 * Their body, and the calorie math from it, worked out here so the coach never has to guess:
 * resting burn by Mifflin-St Jeor, and maintenance at each activity level. Also what's missing,
 * so the coach can ask for it instead of assuming.
 */
export function describeBody(body = {}, { weightKg, now = new Date() } = {}) {
  const kg = weightKg ?? body.weightKg;
  const age = body.birthYear ? now.getUTCFullYear() - body.birthYear : null;
  const known = [
    body.heightCm && `${Math.round(body.heightCm)} cm`,
    kg && `${Math.round(kg * 10) / 10} kg`,
    age && `${age} years old`,
    body.sex,
  ].filter(Boolean);
  const missing = [
    !body.heightCm && 'height',
    !kg && 'weight',
    !age && 'age',
    !body.sex && 'sex',
  ].filter(Boolean);
  const lines = [known.length ? `- Body: ${known.join(', ')}.` : '- Body: not set in their profile.'];
  if (!missing.length) {
    const resting = 10 * kg + 6.25 * body.heightCm - 5 * age + (body.sex === 'male' ? 5 : -161);
    const round = (value) => Math.round(value / 10) * 10;
    lines.push(`- Resting burn about ${round(resting).toLocaleString('en-US')} kcal a day (Mifflin-St Jeor). Maintenance by activity: ${
      ACTIVITY.map(([label, factor]) => `${label} about ${round(resting * factor).toLocaleString('en-US')}`).join('; ')}.`);
  } else {
    lines.push(`- Missing for calorie math: ${missing.join(', ')}. Ask for these before giving a maintenance or calorie number.`);
  }
  return lines;
}

/** Today's macro targets, as the clients work them out: fat 30% of calories unless set, carbs the rest, moved by the verdict. */
export function targetsFor(goals = {}, level) {
  const calories = goals.dailyCalories ?? 2000;
  const protein = goals.dailyProtein ?? 150;
  const fats = goals.dailyFats ?? Math.round((calories * 0.3) / 9);
  const carbs = goals.dailyCarbs ?? Math.max(0, Math.round((calories - protein * 4 - fats * 9) / 4));
  if (goals.fuelFollowsVerdict === false || level === 'moderate' || !level) {
    return { calories, protein, carbs, fats, carbChange: 0 };
  }
  const percent = level === 'high' ? (goals.pushCarbBoost ?? 20) : -(goals.recoveryCarbCut ?? 15);
  const carbChange = Math.round(carbs * (1 + percent / 100)) - carbs;
  return { calories: calories + carbChange * 4, protein, carbs: carbs + carbChange, fats, carbChange };
}

const sum = (items, field) => items.reduce((total, item) => total + (Number(item[field]) || 0), 0);
const grams = (value) => `${Math.round(value)} g`;
const kcal = (value) => `${Math.round(value).toLocaleString('en-US')} kcal`;

/** Where they said they're sore and the time they have today, when the check-in asked. */
function planLine(checkIn) {
  const parts = [];
  if (Array.isArray(checkIn.soreAreas)) parts.push(checkIn.soreAreas.length ? `sore: ${checkIn.soreAreas.join(', ')}` : 'nothing sore');
  if (typeof checkIn.minutesAvailable === 'number') {
    parts.push(checkIn.minutesAvailable === 0 ? 'taking a rest day' : `${checkIn.minutesAvailable} min to train`);
  }
  return parts.length ? `; ${parts.join('; ')}` : '';
}

function heartLine(checkIn) {
  const parts = [];
  if (Number.isFinite(checkIn.hrvChange)) {
    const hrv = Math.round(checkIn.hrvChange);
    parts.push(hrv === 0 ? 'HRV at their usual' : `HRV ${Math.abs(hrv)}% ${hrv < 0 ? 'under' : 'above'} their usual`);
  }
  if (Number.isFinite(checkIn.restingHrChange)) {
    const resting = Math.round(checkIn.restingHrChange);
    parts.push(`resting heart rate ${Math.abs(resting)} bpm ${resting < 0 ? 'under' : 'above'} usual`);
  }
  return parts.length ? `, measured: ${parts.join(', ')}` : '';
}

/**
 * The brief the coach reads before answering, as plain lines. Pure, so it can be tested:
 * `diets` and `workouts` cover at least the last eight days, `now` is the moment of the question.
 */
export function describeCoachContext({ user, diets = [], workouts = [], checkIns = [], notes = [], energy = null, latestKg = null, timeZone = 'UTC', verdict = null, patterns = [], experiment = null, now = new Date() }) {
  const today = dayKeyIn(now, timeZone);
  const name = user?.username || 'this person';
  const lines = [`About ${name} (fit every answer to them; don't recite this back):`];

  const about = user?.about || {};
  const aboutParts = [
    about.goal && `Training for: ${about.goal}.`,
    about.diet?.length && `Diet: ${about.diet.join(', ')}.`,
    about.injuries && `Injuries or limits: ${about.injuries}.`,
    about.note && `In their words: "${about.note}"`,
  ].filter(Boolean);
  lines.push(aboutParts.length ? `- ${aboutParts.join(' ')}` : '- They haven\'t said what they\'re training for yet.');
  const style = describeCoachStyle(user?.coachStyle);
  if (style) lines.push(`- How they want to be coached: ${style}`);
  if (notes.length) {
    lines.push(`- What they told you before: ${notes.map((note) => note.text).join('; ')}.`);
  }
  lines.push(...describeBody(user?.body, { weightKg: energy?.trendKg ?? latestKg, now }));

  // Today, on their calendar.
  const todayCheckIn = checkIns.find((checkIn) => checkIn.dayKey === today) || null;
  const shown = cleanVerdict(verdict);
  const readiness = shown || calculateReadinessScore({ workouts, diets, checkIn: todayCheckIn, now });
  const targets = targetsFor(user?.goals, readiness.level);
  const mealsToday = diets.filter((diet) => dayKeyIn(diet.date, timeZone) === today);
  const workoutsToday = workouts.filter((workout) => dayKeyIn(workout.date, timeZone) === today);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', hour: 'numeric' }).format(now);

  lines.push('', `Today (${weekday}, their time):`);
  lines.push(`- Verdict: ${LEVEL_LABEL[readiness.level]}, readiness ${readiness.score}/100.`);
  lines.push(todayCheckIn
    ? `- Check-in: slept ${todayCheckIn.sleepHours} h, energy ${todayCheckIn.energy}/5, soreness ${todayCheckIn.soreness}/5${heartLine(todayCheckIn)}${planLine(todayCheckIn)}.`
    : '- No check-in yet today.');
  const carbNote = targets.carbChange
    ? ` (${Math.abs(targets.carbChange)} g ${targets.carbChange > 0 ? 'more' : 'fewer'} carbs because of the verdict)`
    : '';
  lines.push(`- Targets: ${kcal(targets.calories)}, ${grams(targets.protein)} protein, ${grams(targets.carbs)} carbs${carbNote}, ${grams(targets.fats)} fat.`);
  if (mealsToday.length) {
    const eaten = { calories: sum(mealsToday, 'calories'), protein: sum(mealsToday, 'protein'), carbs: sum(mealsToday, 'carbs'), fats: sum(mealsToday, 'fats') };
    lines.push(`- Eaten so far (${mealsToday.length} ${mealsToday.length === 1 ? 'entry' : 'entries'}): ${kcal(eaten.calories)}, ${grams(eaten.protein)} protein, ${grams(eaten.carbs)} carbs, ${grams(eaten.fats)} fat.`);
    const left = (target, value) => Math.max(0, target - value);
    const over = eaten.calories - targets.calories;
    lines.push(over > 0
      ? `- Over today's calories by ${kcal(over)}; protein left ${grams(left(targets.protein, eaten.protein))}.`
      : `- Left for today: ${kcal(left(targets.calories, eaten.calories))}, ${grams(left(targets.protein, eaten.protein))} protein, ${grams(left(targets.carbs, eaten.carbs))} carbs, ${grams(left(targets.fats, eaten.fats))} fat.`);
    // What they ate, so "what did I have" and "was that a good lunch" get real answers.
    const foods = mealsToday
      .slice()
      .sort((a, b) => new Date(a.date) - new Date(b.date))
      .slice(-12)
      .map((meal) => `${meal.mealType ? `${meal.mealType}: ` : ''}${meal.foodName || 'Food'} (${Math.round(meal.calories)} kcal, ${Math.round(meal.protein || 0)} g P)`);
    lines.push(`- Foods today: ${foods.join('; ')}.`);
  } else {
    lines.push('- Nothing eaten logged yet today.');
  }
  lines.push(workoutsToday.length
    ? `- Trained today: ${workoutsToday.map((w) => `${w.workoutName || w.type} ${Math.round(w.duration)} min${w.intensity ? ` (${w.intensity.toLowerCase()})` : ''}`).join(', ')}.`
    : '- No training logged today.');

  // The week before today.
  const weekStart = now.getTime() - 7 * DAY_MS;
  const week = workouts.filter((workout) => new Date(workout.date).getTime() >= weekStart && new Date(workout.date) <= now);
  const pastMeals = diets.filter((diet) => {
    const time = new Date(diet.date).getTime();
    return time >= weekStart && dayKeyIn(diet.date, timeZone) !== today;
  });
  const days = new Map();
  for (const meal of pastMeals) {
    const key = dayKeyIn(meal.date, timeZone);
    const day = days.get(key) || { calories: 0, protein: 0 };
    day.calories += Number(meal.calories) || 0;
    day.protein += Number(meal.protein) || 0;
    days.set(key, day);
  }

  lines.push('', 'Last 7 days:');
  if (week.length) {
    const kinds = {};
    week.forEach((workout) => { kinds[workout.type] = (kinds[workout.type] || 0) + 1; });
    const hard = week.filter((workout) => workout.intensity === 'High').length;
    lines.push(`- ${week.length} ${week.length === 1 ? 'workout' : 'workouts'} (${Object.entries(kinds).map(([kind, count]) => `${count} ${kind.toLowerCase()}`).join(', ')}), ${Math.round(sum(week, 'duration'))} min, ${hard} hard. Their goal is ${user?.goals?.weeklyWorkouts ?? 5} a week.`);
  } else {
    lines.push(`- No workouts logged. Their goal is ${user?.goals?.weeklyWorkouts ?? 5} a week.`);
  }
  if (week.length) {
    // The latest sessions by name, for "what did I do last time" and progressing them.
    const recent = week
      .slice()
      .sort((a, b) => new Date(b.date) - new Date(a.date))
      .slice(0, 5)
      .map((w) => `${dayKeyIn(w.date, timeZone)} ${w.workoutName || w.type} ${Math.round(w.duration)} min${w.intensity ? ` ${w.intensity.toLowerCase()}` : ''}, ${Math.round(w.caloriesBurned || 0)} kcal`);
    lines.push(`- Latest sessions: ${recent.join('; ')}.`);
  }
  const lifts = describeLifts(workouts, timeZone, now);
  if (lifts.length) {
    lines.push('- Lifts, the top set of each of the last sessions (weights in kg):');
    lines.push(...lifts.map((line) => `  ${line}`));
  }
  if (days.size) {
    const values = [...days.values()];
    lines.push(`- Food logged on ${days.size} of the previous 7 days, about ${kcal(sum(values, 'calories') / days.size)} and ${grams(sum(values, 'protein') / days.size)} protein on those days.`);
    const byDay = [...days.entries()]
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([key, day]) => `${key} ${kcal(day.calories)} / ${grams(day.protein)} P`);
    lines.push(`- By day: ${byDay.join('; ')}.`);
  } else {
    lines.push('- No food logged on the previous 7 days.');
  }
  if (energy?.status === 'ready') {
    const change = energy.weeklyChangeKg === 0 ? 'steady' : `${energy.weeklyChangeKg > 0 ? '+' : ''}${energy.weeklyChangeKg} kg a week`;
    lines.push(`- Weight trend ${energy.trendKg} kg (${change}). From their logs they burn about ${kcal(energy.expenditure)} a day; for their goal NutriFlow suggests ${kcal(energy.suggestion.calories)}.`);
  } else if (energy?.trendKg) {
    lines.push(`- Weight about ${energy.trendKg} kg.`);
  }

  // What the app's Patterns screen found in their logs, and the two weeks they're trying.
  const found = cleanLines(patterns, 5);
  const [trying] = cleanLines(experiment, 1);
  if (found.length || trying) {
    lines.push('', 'Patterns from their own logs (things that went together, not proof of cause):');
    found.forEach((pattern) => lines.push(`- ${pattern}`));
    if (trying) lines.push(`- Trying for two weeks: ${trying}`);
  }
  return lines.join('\n');
}

const VOICE = {
  direct: 'Be direct and plain, no cheerleading.',
  encouraging: 'Be warm and encouraging.',
  tough: 'Be blunt and hold them to what they said they would do.',
};
const DETAIL = { brief: 'Keep answers short, a few lines.', detailed: 'Explain the reasoning and give numbers.' };
const PUSH = {
  gentle: 'Progress slowly and favour recovery.',
  steady: 'Progress at a steady, sustainable pace.',
  hard: 'Push for progress every week when recovery allows.',
};

/** The coaching style as instructions for the brief, or '' when they left it to the coach. */
export function describeCoachStyle(style = {}) {
  if (!style) return '';
  const parts = [
    VOICE[style.voice],
    DETAIL[style.detail],
    PUSH[style.push],
    style.split && `Their split: ${style.split}.`,
    style.equipment && `Equipment: ${style.equipment}.`,
    style.note && `In their words: "${style.note}"`,
  ].filter(Boolean);
  return parts.join(' ');
}

/**
 * Each exercise logged set by set in the last weeks, newest first, with its top set from each
 * of the last three sessions: enough to see a lift going up or stalling.
 */
export function describeLifts(workouts = [], timeZone = 'UTC', now = new Date(), { exercises = 8, sessions = 3 } = {}) {
  const byName = new Map();
  workouts
    .filter((workout) => new Date(workout.date) <= now && Array.isArray(workout.exercises))
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .forEach((workout) => {
      workout.exercises.forEach((exercise) => {
        const sets = (exercise.sets || []).filter((set) => (set.reps || 0) > 0 || (set.seconds || 0) > 0);
        if (!exercise.name || !sets.length) return;
        // Heaviest first, then most reps at that weight, then the longest hold.
        const better = (a, b) => ((a.weightKg || 0) - (b.weightKg || 0))
          || ((a.reps || 0) - (b.reps || 0))
          || ((a.seconds || 0) - (b.seconds || 0));
        const top = sets.reduce((best, set) => (better(set, best) > 0 ? set : best));
        const shown = top.seconds && !top.reps
          ? `${Math.round(top.seconds)} s`
          : `${top.weightKg ? `${Math.round(top.weightKg * 10) / 10} kg × ` : ''}${Math.round(top.reps || 0)}`;
        const key = exercise.name.trim().toLowerCase();
        if (!byName.has(key)) byName.set(key, { name: exercise.name.trim(), tops: [] });
        const entry = byName.get(key);
        if (entry.tops.length < sessions) entry.tops.push(`${dayKeyIn(workout.date, timeZone)} ${shown}`);
      });
    });
  return [...byName.values()]
    .slice(0, exercises)
    .map((entry) => `${entry.name}: ${entry.tops.join(', ')}`);
}

/** Loads the account and builds the brief. `timeZone` and `verdict` come from the client that asked. */
export async function get_coach_context(userId, { timeZone, verdict, patterns, experiment, now = new Date() } = {}) {
  const since = new Date(now.getTime() - 29 * DAY_MS);
  const [user, diets, workouts, checkIns, notes, weighIns] = await Promise.all([
    User.findById(userId).select('username goals about body coachStyle').lean(),
    Diet.find({ user: userId, date: { $gte: since } }).lean(),
    Workout.find({ user: userId, date: { $gte: since } }).lean(),
    CheckIn.find({ user: userId }).sort({ dayKey: -1 }).limit(2).lean(),
    CoachNote.find({ user: userId }).sort({ createdAt: -1 }).limit(NOTE_LIMIT).lean(),
    WeighIn.find({ user: userId, dayKey: { $gte: since.toISOString().slice(0, 10) } }).select('dayKey kg').lean(),
  ]);
  const zone = safeTimeZone(timeZone);
  const energy = energyBalance({ weighIns, diets, today: dayKeyIn(now, zone), timeZone: zone, goal: user?.about?.goal, currentTarget: user?.goals?.dailyCalories });
  return {
    user,
    summary: describeCoachContext({
      user, diets, workouts, checkIns, notes, energy, timeZone: zone, verdict, patterns, experiment, now,
      latestKg: [...weighIns].sort((a, b) => b.dayKey.localeCompare(a.dayKey))[0]?.kg ?? null,
    }),
  };
}
