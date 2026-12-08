import mongoose from 'mongoose';

const dietSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        required: true,
        ref: 'User'
    },
    date: {
        type: Date,
        required: true
    },
    mealType: {
        type: String,
        required: true,
        // One of the account's meals (User.meals): the usual four, or names the user chose.
        trim: true,
        maxlength: 30
    },
    foodName: {
        type: String,
        required: true
    },
    calories: {
        type: Number,
        required: true
    },
    protein: {
        type: Number,
        default: 0
    },
    carbs: {
        type: Number,
        default: 0
    },
    fats: {
        type: Number,
        default: 0
    },
    // Optional, since many foods and older entries don't say: fiber and sugar in grams,
    // sodium in milligrams.
    fiber: { type: Number, min: 0 },
    sugar: { type: Number, min: 0 },
    sodium: { type: Number, min: 0 },
    notes: {
        type: String
    },
    // How much was eaten, when known: its weight in grams (millilitres for a drink, with
    // unit 'ml'), so the amount can be changed later and the numbers follow.
    grams: { type: Number, min: 0, max: 5000 },
    unit: { type: String, enum: ['g', 'ml'] },
    // The amount as it was picked: how many of which measure ("1.5" of "cup, cooked", 158 g
    // each), so it reads the same in the diary and can be changed in the same measure.
    portion: {
      type: new mongoose.Schema({
        quantity: { type: Number, min: 0, max: 5000, required: true },
        kind: { type: String, enum: ['serving', 'measure', 'gram', 'ounce', 'millilitre', 'fluidOunce'], required: true },
        name: { type: String, trim: true, maxlength: 80, required: true },
        // Grams (or ml) in one of it; unknown for a serving the label doesn't weigh.
        size: { type: Number, min: 0, max: 5000 }
      }, { _id: false }),
      default: undefined
    }
}, {
  timestamps: true
});

dietSchema.index({ user: 1, date: -1 });

export default mongoose.model('Diet', dietSchema);