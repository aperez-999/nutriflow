import mongoose from 'mongoose';

const workoutSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  date: {
    type: Date,
    required: true
  },
  type: {
    type: String,
    required: true,
    enum: ['Cardio', 'Strength', 'Flexibility', 'Sports', 'Other']
  },
  workoutName: {
    type: String,
    required: false
  },
  duration: {
    type: Number,
    required: true
  },
  caloriesBurned: {
    type: Number,
    default: 0
  },
  intensity: {
    type: String,
    enum: ['Low', 'Medium', 'High']
  },
  // What it was, when picked from a list: a lifting day ("Push") or a machine ("Treadmill").
  activity: {
    type: String,
    trim: true,
    maxlength: 40
  },
  // For the treadmill, runs and walks.
  speedKmh: {
    type: Number,
    min: 0,
    max: 30
  },
  inclinePercent: {
    type: Number,
    min: 0,
    max: 20
  },
  equipment: {
    type: String
  },
  notes: {
    type: String
  },
  // What was done, exercise by exercise: each set's weight and reps, or seconds for a hold.
  exercises: [{
    _id: false,
    name: { type: String, trim: true, maxlength: 80, required: true },
    slug: { type: String, trim: true, maxlength: 80 },
    sets: [{
      _id: false,
      weightKg: { type: Number, min: 0, max: 1000 },
      reps: { type: Number, min: 0, max: 1000 },
      seconds: { type: Number, min: 0, max: 36000 }
    }]
  }],
  // Where caloriesBurned came from: a watch, an estimate from the sets and body weight, or typed.
  calorieSource: {
    type: String,
    enum: ['watch', 'estimate', 'manual']
  },
  // The id a workout had where it was recorded (a watch, another app), so importing it again
  // finds this one instead of logging it twice.
  externalId: {
    type: String,
    trim: true,
    maxlength: 200
  }
}, {
  timestamps: true
});

workoutSchema.index({ user: 1, date: -1 });
workoutSchema.index(
  { user: 1, externalId: 1 },
  { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } }
);

export default mongoose.model('Workout', workoutSchema);