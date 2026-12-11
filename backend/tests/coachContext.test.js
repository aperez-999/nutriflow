import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dayKeyIn, describeCoachContext, safeTimeZone, targetsFor } from '../ai/tools/get_coach_context.js';
import { groundedNote, takeRememberedNote } from '../ai/utils/coachMemory.js';

// Wednesday 28 October 2026, 9 pm in New York (01:00 UTC on the 29th).
const NOW = new Date('2026-10-29T01:00:00Z');
const NY = 'America/New_York';

const user = {
  username: 'Sam',
  goals: { dailyCalories: 2200, dailyProtein: 160, weeklyWorkouts: 4, fuelFollowsVerdict: true, pushCarbBoost: 20, recoveryCarbCut: 15 },
  about: { goal: 'Build muscle', diet: ['Vegetarian', 'No nuts'], injuries: 'Left knee, no jumping' },
};

describe('the coach brief', () => {
  it('counts the day on the person\'s calendar, not the server\'s', () => {
    assert.equal(dayKeyIn(NOW, NY), '2026-10-28');
    assert.equal(dayKeyIn(NOW, 'UTC'), '2026-10-29');
    assert.equal(safeTimeZone('Mars/Olympus'), 'UTC');
    assert.equal(safeTimeZone(undefined), 'UTC');
  });

  it('works out today\'s targets the way the apps do', () => {
    assert.deepEqual(targetsFor({ dailyCalories: 2000, dailyProtein: 150 }, 'moderate'), { calories: 2000, protein: 150, carbs: 199, fats: 67, carbChange: 0 });
    assert.deepEqual(targetsFor({ dailyCalories: 2000, dailyProtein: 150 }, 'low'), { calories: 1880, protein: 150, carbs: 169, fats: 67, carbChange: -30 });
    assert.equal(targetsFor({ dailyCalories: 2000, dailyProtein: 150, fuelFollowsVerdict: false }, 'high').carbChange, 0);
  });

  it('describes the person, their day and their week with real numbers', () => {
    const brief = describeCoachContext({
      user,
      timeZone: NY,
      now: NOW,
      verdict: { level: 'low', score: 44 },
      diets: [
        { date: '2026-10-28T16:00:00Z', calories: 640, protein: 38, carbs: 80, fats: 14 },
        { date: '2026-10-28T23:30:00Z', calories: 500, protein: 30, carbs: 60, fats: 15 },
        // The 29th in UTC but still the 28th in New York: counts as today.
        { date: '2026-10-29T00:30:00Z', calories: 100, protein: 10, carbs: 5, fats: 2 },
        { date: '2026-10-27T17:00:00Z', calories: 900, protein: 50, carbs: 100, fats: 30 },
        { date: '2026-10-27T23:00:00Z', calories: 1100, protein: 70, carbs: 120, fats: 40 },
        { date: '2026-10-25T17:00:00Z', calories: 2400, protein: 150, carbs: 250, fats: 80 },
      ],
      workouts: [
        { date: '2026-10-28T11:00:00Z', type: 'Cardio', workoutName: 'Run', duration: 45, intensity: 'High' },
        { date: '2026-10-26T22:00:00Z', type: 'Strength', duration: 60, intensity: 'Medium' },
      ],
      checkIns: [{ dayKey: '2026-10-28', sleepHours: 7.5, energy: 3, soreness: 2, hrvChange: -21.7, restingHrChange: 7 }],
      notes: [{ text: 'Lactose intolerant' }, { text: 'Trains at 6 am before work' }],
    });

    assert.match(brief, /Training for: Build muscle\. Diet: Vegetarian, No nuts\. Injuries or limits: Left knee, no jumping\./);
    assert.match(brief, /What they told you before: Lactose intolerant; Trains at 6 am before work\./);
    assert.match(brief, /Today \(Wednesday,? 9 PM, their time\):/);
    assert.match(brief, /Verdict: Recovery day, readiness 44\/100\./);
    assert.match(brief, /slept 7\.5 h, energy 3\/5, soreness 2\/5, measured: HRV 22% under their usual, resting heart rate 7 bpm above usual\./);
    assert.match(brief, /Targets: 2,064 kcal, 160 g protein, 192 g carbs \(34 g fewer carbs because of the verdict\), 73 g fat\./);
    assert.match(brief, /Eaten so far \(3 entries\): 1,240 kcal, 78 g protein/);
    assert.match(brief, /Left for today: 824 kcal, 82 g protein, \d+ g carbs, \d+ g fat\./);
    assert.match(brief, /Foods today: /);
    assert.match(brief, /Trained today: Run 45 min \(high\)\./);
    assert.match(brief, /2 workouts \(1 cardio, 1 strength\), 105 min, 1 hard\. Their goal is 4 a week\./);
    // Per day, not per entry: (2000 + 2400) / 2.
    assert.match(brief, /Food logged on 2 of the previous 7 days, about 2,200 kcal and 135 g protein on those days\./);
    assert.match(brief, /By day: 2026-10-27 2,000 kcal \/ 120 g P; 2026-10-25 2,400 kcal \/ 150 g P\./);
    assert.match(brief, /Latest sessions: 2026-10-28 Run 45 min high, 0 kcal; 2026-10-26 Strength 60 min medium/);
  });

  it('says what is missing instead of making it up', () => {
    const brief = describeCoachContext({ user: { username: 'New', goals: {} }, timeZone: NY, now: NOW, verdict: { level: 'nonsense', score: 500 } });
    assert.match(brief, /haven't said what they're training for yet/);
    assert.match(brief, /No check-in yet today\./);
    assert.match(brief, /Nothing eaten logged yet today\./);
    assert.match(brief, /No workouts logged\. Their goal is 5 a week\./);
    assert.doesNotMatch(brief, /What they told you before/);
  });
});

describe('the coach\'s memory tag', () => {
  it('is taken out of the reply and kept as a note', () => {
    const reply = 'Got it, I\'ll keep dairy out of your plans.\n\n[[REMEMBER: Lactose intolerant, avoids dairy.]]';
    assert.deepEqual(takeRememberedNote(reply), { content: 'Got it, I\'ll keep dairy out of your plans.', note: 'Lactose intolerant, avoids dairy' });
  });

  it('keeps only the first note, and leaves replies without one alone', () => {
    const { content, note } = takeRememberedNote('Sure.\n[[REMEMBER: Trains at 6 am]]\n[[ remember : Has a dog ]]');
    assert.equal(content, 'Sure.');
    assert.equal(note, 'Trains at 6 am');
    assert.deepEqual(takeRememberedNote('Eat 30 g of protein.'), { content: 'Eat 30 g of protein.', note: null });
    assert.deepEqual(takeRememberedNote('Hi [[REMEMBER: ]] there'), { content: 'Hi\nthere', note: null });
  });
});

describe('what the coach may remember', () => {
  const userName = 'sam42';

  it('keeps a fact from what the person just said, without their name', () => {
    assert.equal(groundedNote('sam42 is lactose intolerant', { message: "Heads up, I'm lactose intolerant.", userName }), 'Lactose intolerant');
    assert.equal(groundedNote('Trains at 6 am before work', { message: 'fyi I usually train at 6am before work', userName }), 'Trains at 6 am before work');
    assert.equal(groundedNote("sam42 has a home gym with dumbbells", { message: 'I only have dumbbells at home', userName }), 'Has a home gym with dumbbells');
  });

  it("drops a note the message didn't give it", () => {
    assert.equal(groundedNote('Vegetarian, builds muscle, left knee', { message: 'What should I eat for dinner?', userName }), null);
    assert.equal(groundedNote('Left knee limits jumping', { message: 'Should I do legs tomorrow?', userName }), null);
    assert.equal(groundedNote(null, { message: 'anything' }), null);
  });
});

describe('the coach brief and weight', () => {
  it('includes the weight trend and burn once the weekly check-in knows them', () => {
    const energy = { status: 'ready', trendKg: 78.1, weeklyChangeKg: -0.5, expenditure: 2550, suggestion: { calories: 2000 } };
    const brief = describeCoachContext({ user: { username: 'Sam', goals: {} }, energy, timeZone: NY, now: NOW });
    assert.match(brief, /Weight trend 78\.1 kg \(-0\.5 kg a week\)\. From their logs they burn about 2,550 kcal a day; for their goal NutriFlow suggests 2,000 kcal\./);
  });
});

describe('The body in the coach brief', () => {
  it('works out resting burn and maintenance, so the coach never guesses', async () => {
    const { describeBody } = await import('../ai/tools/get_coach_context.js');
    const lines = describeBody({ heightCm: 180, weightKg: 80, birthYear: 1999, sex: 'male' }, { now: new Date('2026-12-08T12:00:00Z') });
    // 10×80 + 6.25×180 − 5×27 + 5 = 1795 → 1,800; 3 to 5 workouts ×1.55 = 2,782 → 2,780.
    assert.match(lines[0], /180 cm, 80 kg, 27 years old, male/);
    assert.match(lines[1], /Resting burn about 1,800 kcal/);
    assert.match(lines[1], /3 to 5 workouts a week about 2,780/);
  });

  it('uses the logged weight over the profile one', async () => {
    const { describeBody } = await import('../ai/tools/get_coach_context.js');
    const lines = describeBody({ heightCm: 180, weightKg: 90, birthYear: 1999, sex: 'male' }, { weightKg: 80, now: new Date('2026-12-08T12:00:00Z') });
    assert.match(lines[0], /80 kg/);
  });

  it('says what is missing, so the coach asks', async () => {
    const { describeBody } = await import('../ai/tools/get_coach_context.js');
    const lines = describeBody({ weightKg: 80 });
    assert.match(lines[1], /Missing for calorie math: height, age, sex/);
  });
});

describe('patterns in the brief', () => {
  it('lists the patterns and the two weeks being tried, as correlations', () => {
    const brief = describeCoachContext({
      user, timeZone: NY, now: NOW,
      patterns: ['Rest days run 40 g lower on protein. 110 g on 5 days off, 150 g on 5 days training'],
      experiment: 'Log a breakfast every day. Day 5 of 14, kept 4 of 4 days so far',
    });
    assert.match(brief, /not proof of cause/);
    assert.match(brief, /- Rest days run 40 g lower on protein/);
    assert.match(brief, /- Trying for two weeks: Log a breakfast every day\. Day 5 of 14/);
  });

  it('keeps out anything that is not short text, and says nothing without patterns', async () => {
    const { cleanLines } = await import('../ai/tools/get_coach_context.js');
    assert.deepEqual(cleanLines([' a  b ', 3, null, 'x'.repeat(500), '', 'c', 'd', 'e', 'f'], 5), ['a b', 'x'.repeat(220), 'c', 'd', 'e']);
    assert.deepEqual(cleanLines({ not: 'a list' }, 5), []);
    assert.doesNotMatch(describeCoachContext({ user, timeZone: NY, now: NOW }), /Patterns from/);
  });
});

describe('lifts in the brief', async () => {
  const { describeLifts } = await import('../ai/tools/get_coach_context.js');
  const day = (d) => new Date(`2026-12-${String(d).padStart(2, '0')}T17:00:00.000Z`);
  const now = day(11);

  it('shows the top set of each recent session, newest first', () => {
    const workouts = [
      { date: day(4), exercises: [{ name: 'Bench Press', sets: [{ weightKg: 60, reps: 8 }, { weightKg: 60, reps: 6 }] }] },
      { date: day(8), exercises: [{ name: 'Bench Press', sets: [{ weightKg: 62.5, reps: 6 }, { weightKg: 60, reps: 8 }] },
        { name: 'Plank', sets: [{ seconds: 45 }, { seconds: 60 }] }] },
      { date: day(9), workoutName: 'Run' },
    ];
    assert.deepEqual(describeLifts(workouts, 'UTC', now), [
      'Bench Press: 2026-12-08 62.5 kg × 6, 2026-12-04 60 kg × 8',
      'Plank: 2026-12-08 60 s',
    ]);
  });

  it('compares weights as numbers, not text', () => {
    assert.deepEqual(describeLifts([
      { date: day(10), exercises: [{ name: 'Squat', sets: [{ weightKg: 9, reps: 12 }, { weightKg: 100, reps: 5 }] }] },
    ], 'UTC', now), ['Squat: 2026-12-10 100 kg × 5']);
  });

  it('leaves out empty sets, the future, and quick logs', () => {
    assert.deepEqual(describeLifts([
      { date: day(12), exercises: [{ name: 'Squat', sets: [{ weightKg: 100, reps: 5 }] }] },
      { date: day(10), exercises: [{ name: 'Curl', sets: [{ weightKg: 10 }] }] },
      { date: day(10), duration: 30 },
    ], 'UTC', now), []);
  });
});

describe('coach style in the brief', async () => {
  const { describeCoachStyle } = await import('../ai/tools/get_coach_context.js');
  const { readCoachStyle } = await import('../controllers/authController.js');

  it('turns the choices into instructions', () => {
    assert.equal(describeCoachStyle({ voice: 'direct', detail: 'brief', split: 'Upper / Lower', note: 'No cardio talk' }),
      'Be direct and plain, no cheerleading. Keep answers short, a few lines. Their split: Upper / Lower. In their words: "No cardio talk"');
    assert.equal(describeCoachStyle({}), '');
    assert.equal(describeCoachStyle(undefined), '');
  });

  it('accepts only the listed choices', () => {
    assert.deepEqual(readCoachStyle({ voice: 'tough', push: '', note: '  hi ' }), { style: { voice: 'tough', note: 'hi' } });
    assert.ok(readCoachStyle({ voice: 'mean' }).error);
    assert.ok(readCoachStyle({ note: 'x'.repeat(301) }).error);
  });
});
