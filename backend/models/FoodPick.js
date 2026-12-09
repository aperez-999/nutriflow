import mongoose from 'mongoose';

// How often each search result has been logged, across everyone and with no account attached:
// the foods people actually pick for "chicken breast" come first next time.
const foodPickSchema = new mongoose.Schema({
  // 'usda:<fdcId>'.
  key: { type: String, required: true, unique: true },
  count: { type: Number, default: 0 },
  lastPickedAt: { type: Date },
}, { versionKey: false });

export default mongoose.model('FoodPick', foodPickSchema);
