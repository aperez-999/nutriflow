import mongoose from 'mongoose';

// What the user is training for and how they eat, so the coach's answers and plans fit them.
// How the coach talks and trains them, picked in their settings.
export const COACH_STYLE = {
  voice: ['direct', 'encouraging', 'tough'],
  detail: ['brief', 'detailed'],
  push: ['gentle', 'steady', 'hard'],
  split: ['Push / Pull / Legs', 'Upper / Lower', 'Full body', 'Body-part split'],
  equipment: ['Full gym', 'Home gym', 'Dumbbells only', 'Bodyweight only'],
};
export const COACH_STYLE_NOTE_MAX = 300;

export const ABOUT_GOALS = ['Lose fat', 'Build muscle', 'Get stronger', 'Train for an event', 'Feel better'];
export const ABOUT_DIETS = ['Vegetarian', 'Vegan', 'Pescatarian', 'Halal', 'Kosher', 'Gluten-free', 'Dairy-free', 'No nuts'];

// Saved meals: a few foods logged together under one name ("My usual breakfast").
export const SAVED_MEALS_MAX = 30;
export const SAVED_MEAL_ITEMS_MAX = 15;

const savedFoodSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  calories: { type: Number, required: true, min: 0 },
  protein: { type: Number, default: 0, min: 0 },
  carbs: { type: Number, default: 0, min: 0 },
  fats: { type: Number, default: 0, min: 0 },
  fiber: { type: Number, min: 0 },
  sugar: { type: Number, min: 0 },
  sodium: { type: Number, min: 0 },
}, { _id: false });

const savedMealSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 40 },
  items: { type: [savedFoodSchema], default: [] },
  // A batch cooked at once: what the whole pot weighed cooked, in grams, so a share of it
  // can be logged by weight.
  cookedGrams: { type: Number, min: 1, max: 20000 },
});

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  // Accounts made with Google have no password until they set one.
  password: { type: String, required() { return !this.googleId; } },
  googleId: { type: String, unique: true, sparse: true },
  emailVerified: { type: Boolean, default: false },
  // Bumped when the password changes or every session is signed out; older tokens stop working.
  tokenVersion: { type: Number, default: 0 },
  preferences: {
    notificationsEnabled: { type: Boolean, default: true },
  },
  goals: {
    dailyCalories: { type: Number, default: 2000, min: 800, max: 6000 },
    dailyProtein: { type: Number, default: 150, min: 20, max: 400 },
    weeklyWorkouts: { type: Number, default: 5, min: 0, max: 14 },
    // Carb and fat targets are optional: without them, clients split the remaining calories.
    dailyCarbs: { type: Number, min: 0, max: 1000 },
    dailyFats: { type: Number, min: 0, max: 400 },
    // Whether the day's verdict moves the carb target (more on push days, less on recovery days).
    fuelFollowsVerdict: { type: Boolean, default: true },
    // How far it moves them, in percent of the carb target.
    pushCarbBoost: { type: Number, default: 20, min: 0, max: 50 },
    recoveryCarbCut: { type: Number, default: 15, min: 0, max: 40 },
  },
  // Optional, for suggesting targets. Birth year rather than a date: enough for the formula.
  body: {
    heightCm: { type: Number, min: 100, max: 250 },
    weightKg: { type: Number, min: 30, max: 300 },
    birthYear: { type: Number, min: 1920, max: 2015 },
    sex: { type: String, enum: ['female', 'male'] },
    // Where they want their weight to be, for the weight timeline.
    goalKg: { type: Number, min: 25, max: 350 },
  },
  // A small square photo (the apps send it already cropped and compressed). The bytes are only
  // read by the avatar route, never with the rest of the account.
  avatar: {
    data: { type: Buffer, select: false },
    contentType: { type: String, enum: ['image/jpeg', 'image/png'] },
    updatedAt: Date,
  },
  // A friend's link signs people up with this code; referredBy is whose link it was.
  inviteCode: { type: String, unique: true, sparse: true },
  referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  // The meals of a day, in order; the four usual ones unless the user renamed or added some.
  meals: { type: [{ type: String, trim: true, maxlength: 30 }], default: undefined },
  savedMeals: { type: [savedMealSchema], default: undefined },
  // Foods starred to keep at hand when logging, by name in lower case.
  favoriteFoods: { type: [{ type: String, trim: true, maxlength: 120 }], default: undefined },
  about: {
    goal: { type: String, enum: ABOUT_GOALS },
    diet: { type: [{ type: String, enum: ABOUT_DIETS }], default: undefined },
    injuries: { type: String, trim: true, maxlength: 200 },
    note: { type: String, trim: true, maxlength: 300 },
  },
  coachStyle: {
    voice: { type: String, enum: COACH_STYLE.voice },
    detail: { type: String, enum: COACH_STYLE.detail },
    push: { type: String, enum: COACH_STYLE.push },
    split: { type: String, enum: COACH_STYLE.split },
    equipment: { type: String, enum: COACH_STYLE.equipment },
    note: { type: String, trim: true, maxlength: COACH_STYLE_NOTE_MAX },
  },
  // Two-step sign-in: after the password, a 6-digit code sent to the account's email.
  twoFactorEnabled: { type: Boolean, default: false },
  // The one code waiting to be used (hashed): to sign in, or to turn two-step sign-in on.
  emailCode: {
    hash: String,
    purpose: { type: String, enum: ['login', 'enable'] },
    expires: Date,
    attempts: { type: Number, default: 0 },
  },
  resetPasswordToken: String,
  resetPasswordExpires: Date,
  verifyEmailToken: String,
  verifyEmailExpires: Date,
});

const User = mongoose.model('User', userSchema);

export default User;
