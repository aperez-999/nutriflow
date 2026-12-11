import express from 'express';
import { check } from 'express-validator';
import {
  register,
  login,
  getMe,
  updateProfile,
  changePassword,
  updateGoals,
  forgotPassword,
  resetPassword,
  exportAccount,
  deleteAccount,
  updateAbout,
  updateMeals,
  updateSavedMeals,
  updateFavoriteFoods,
  updateCoachStyle,
  updateBody,
  updateAvatar,
  getAvatar,
  deleteAvatar,
  getInvites,
  getCoachNotes,
  deleteCoachNote,
  googleSignIn,
  googleRegister,
  logout,
  signOutEverywhere,
  verifyEmail,
  resendVerification,
} from '../controllers/authController.js';
import { ABOUT_DIETS, ABOUT_GOALS } from '../models/User.js';
import { disableTwoFactor, enableTwoFactor, resendLoginCode, startTwoFactor, verifyLoginCode } from '../controllers/twoFactorController.js';
import { protect } from '../middleware/authMiddleware.js';
import { forgotPasswordLimiter, logInLimiter, photoLimiter, signUpLimiter } from '../middleware/rateLimits.js';
import { PASSWORD_MIN, PASSWORD_RULE } from '../utils/session.js';

const router = express.Router();

router.post(
  '/register',
  signUpLimiter,
  [
    check('username', 'Username is required').trim().not().isEmpty(),
    check('email', 'Please include a valid email').trim().isEmail().normalizeEmail(),
    check('password', PASSWORD_RULE).isLength({ min: PASSWORD_MIN }),
  ],
  register
);

// A Google ID token from either client; the same limit as logging in.
router.post('/google', logInLimiter, googleSignIn);
router.post(
  '/google/register',
  signUpLimiter,
  [check('username', 'Username is required').trim().not().isEmpty().isLength({ max: 40 }).withMessage('Keep the name under 40 characters')],
  googleRegister
);
router.post('/logout', logout);
router.post('/verify-email/:token', verifyEmail);

router.post(
  '/login',
  logInLimiter,
  [
    check('email', 'Please include a valid email').trim().isEmail().normalizeEmail(),
    check('password', 'Password is required').exists(),
  ],
  login
);

// The second step of a two-step sign-in, limited like logging in.
router.post('/login/code', logInLimiter, verifyLoginCode);
router.post('/login/code/resend', forgotPasswordLimiter, resendLoginCode);
router.post('/me/two-factor/start', protect, forgotPasswordLimiter, startTwoFactor);
router.post('/me/two-factor', protect, logInLimiter, enableTwoFactor);
router.delete('/me/two-factor', protect, disableTwoFactor);

router.put(
  '/me',
  protect,
  [
    check('username', 'Username is required').trim().not().isEmpty(),
    check('email', 'Please include a valid email').trim().isEmail().normalizeEmail(),
  ],
  updateProfile
);

router.put(
  '/me/password',
  protect,
  [
    // Google accounts set a first password without a current one; the controller checks the rest.
    check('newPassword', `New p${PASSWORD_RULE.slice(1)}`).isLength({ min: PASSWORD_MIN }),
  ],
  changePassword
);
router.post('/me/sessions/revoke', protect, signOutEverywhere);
router.post('/me/verify-email', protect, forgotPasswordLimiter, resendVerification);

router.get('/me', protect, getMe);
router.put(
  '/me/about',
  protect,
  [
    check('goal', 'Pick one of the listed goals').optional({ values: 'falsy' }).isIn(ABOUT_GOALS),
    check('diet', 'Diet must be a list').optional({ values: 'null' }).isArray({ max: ABOUT_DIETS.length }),
    check('diet.*', 'Pick from the listed diets').isIn(ABOUT_DIETS),
    check('injuries', 'Keep injuries under 200 characters').optional({ values: 'null' }).isString().isLength({ max: 200 }),
    check('note', 'Keep the note under 300 characters').optional({ values: 'null' }).isString().isLength({ max: 300 }),
  ],
  updateAbout
);
router.put(
  '/me/body',
  protect,
  [
    check('heightCm', 'Height must be between 100 and 250 cm').optional({ values: 'null' }).isFloat({ min: 100, max: 250 }),
    check('weightKg', 'Weight must be between 30 and 300 kg').optional({ values: 'null' }).isFloat({ min: 30, max: 300 }),
    check('birthYear', 'Birth year must be between 1920 and 2015').optional({ values: 'null' }).isInt({ min: 1920, max: 2015 }),
    check('sex', 'Sex must be female or male').optional({ values: 'null' }).isIn(['female', 'male']),
    check('goalKg', 'Goal weight must be between 25 and 350 kg').optional({ values: 'null' }).isFloat({ min: 25, max: 350 }),
  ],
  updateBody
);
router.get('/me/avatar', protect, getAvatar);
router.put('/me/avatar', protect, photoLimiter, updateAvatar);
router.delete('/me/avatar', protect, deleteAvatar);
router.get('/me/invites', protect, getInvites);
router.put('/me/meals', protect, updateMeals);
router.put('/me/saved-meals', protect, updateSavedMeals);
router.put('/me/favorite-foods', protect, updateFavoriteFoods);
router.put('/me/coach-style', protect, updateCoachStyle);
router.get('/me/notes', protect, getCoachNotes);
router.delete('/me/notes/:id', protect, deleteCoachNote);
router.get('/me/export', protect, exportAccount);
router.delete('/me', protect, deleteAccount);

router.put(
  '/me/goals',
  protect,
  [
    check('dailyCalories', 'Daily calories must be between 800 and 6000').isInt({ min: 800, max: 6000 }),
    check('dailyProtein', 'Daily protein must be between 20 and 400 grams').isInt({ min: 20, max: 400 }),
    check('weeklyWorkouts', 'Weekly workouts must be between 0 and 14').isInt({ min: 0, max: 14 }),
    check('dailyCarbs', 'Daily carbs must be between 0 and 1000 grams').optional({ values: 'null' }).isInt({ min: 0, max: 1000 }),
    check('dailyFats', 'Daily fat must be between 0 and 400 grams').optional({ values: 'null' }).isInt({ min: 0, max: 400 }),
    check('fuelFollowsVerdict', 'fuelFollowsVerdict must be true or false').optional().isBoolean({ strict: true }),
    check('pushCarbBoost', 'The push-day carb boost must be between 0 and 50 percent').optional().isInt({ min: 0, max: 50 }),
    check('recoveryCarbCut', 'The recovery-day carb cut must be between 0 and 40 percent').optional().isInt({ min: 0, max: 40 }),
  ],
  updateGoals
);

router.post(
  '/forgot-password',
  forgotPasswordLimiter,
  [check('email', 'Please include a valid email').trim().isEmail().normalizeEmail()],
  forgotPassword
);

// PUT is what the frontend sends; POST is kept for links from older emails and clients.
const resetPasswordChain = [check('password', PASSWORD_RULE).isLength({ min: PASSWORD_MIN }), resetPassword];
router.post('/reset-password/:token', resetPasswordChain);
router.put('/reset-password/:token', resetPasswordChain);

export default router;
