import express from 'express';
import { foodPicked, searchFood } from '../controllers/foodController.js';
import { lookUpBarcode } from '../controllers/barcodeController.js';
import { estimateMeal, estimateMealPhoto } from '../controllers/mealEstimateController.js';
import { readLabel } from '../controllers/labelController.js';
import { protect } from '../middleware/authMiddleware.js';
import { aiBurstLimiter, dailyAllowance, foodLookupLimiter } from '../middleware/rateLimits.js';

const router = express.Router();

router.get('/search', foodLookupLimiter, searchFood);
router.get('/barcode/:code', foodLookupLimiter, lookUpBarcode);
// Which search result was logged: counted with no account attached, to rank common foods first.
router.post('/picked', foodLookupLimiter, protect, foodPicked);
// An AI estimate costs a model call, so it needs an account and has its own daily allowance.
router.post('/estimate', aiBurstLimiter, protect, dailyAllowance('estimate'), estimateMeal);
// A photo shares the same allowance: either way it is one estimate.
router.post('/estimate-photo', aiBurstLimiter, protect, dailyAllowance('estimate'), estimateMealPhoto);
// A photo of a Nutrition Facts label, for a barcode the databases don't know.
router.post('/read-label', aiBurstLimiter, protect, dailyAllowance('estimate'), readLabel);

export default router;
