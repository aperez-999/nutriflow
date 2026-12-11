import { toDayKey } from '../../../../utils/dateUtils';

// Calculate daily totals for selected date
export const getDailyTotals = (workouts, selectedDate) => {
  const todaysWorkouts = workouts.filter(workout => 
    workout.date && toDayKey(workout.date) === selectedDate
  );
  
  return todaysWorkouts.reduce((totals, workout) => ({
    duration: totals.duration + (workout.duration || 0),
    caloriesBurned: totals.caloriesBurned + (workout.caloriesBurned || 0),
    count: totals.count + 1
  }), { duration: 0, caloriesBurned: 0, count: 0 });
};

// Calculate calories per minute
export const calculateCaloriesPerMinute = (caloriesBurned, duration) => {
  if (caloriesBurned && duration) {
    return Math.round((caloriesBurned / duration) * 10) / 10;
  }
  return 0;
};

/** "Bench Press: 60 kg × 8, 8, 6", one line per exercise logged set by set. */
export function exerciseLines(exercises = []) {
  return (exercises || [])
    .filter((exercise) => exercise?.name && exercise.sets?.length)
    .map((exercise) => {
      const groups = [];
      exercise.sets.forEach((set) => {
        if (set.seconds && !set.reps) {
          groups.push({ text: `${Math.round(set.seconds)} s` });
          return;
        }
        const weight = set.weightKg ? `${Math.round(set.weightKg * 10) / 10} kg` : null;
        const reps = String(Math.round(set.reps || 0));
        const last = groups[groups.length - 1];
        // Sets at the same weight in a row read as "60 kg × 8, 8, 6".
        if (last?.reps && last.weight === weight) last.reps.push(reps);
        else groups.push({ weight, reps: [reps] });
      });
      const text = groups.map((group) => group.text
        ?? (group.weight ? `${group.weight} × ${group.reps.join(', ')}` : `${group.reps.join(', ')} reps`));
      return `${exercise.name}: ${text.join(', ')}`;
    });
}
