# API

Every route is under `/api` and speaks JSON. Routes marked **(signed in)** need a session: the
website's cookie, or `Authorization: Bearer <token>` with the token that sign-in returns. A write
signed only by the cookie must also send `X-Requested-With: NutriFlow`. A `401` always means the
session is over (expired, or ended by a password change); sign in again.

## Accounts

| Route | |
| --- | --- |
| `POST /auth/register` | `{ username, email, password, invite? }`. Passwords need 10 characters and can’t be a well-known one or built from the name or email. Sends a confirmation email when email is set up |
| `POST /auth/login` | `{ email, password }` → `{ user, token }`, or with two-step sign-in on, `{ twoFactor: true, challenge, email }` and a code is emailed |
| `POST /auth/login/code` | `{ challenge, code }` → `{ user, token }`. A code lasts 10 minutes and allows 5 tries |
| `POST /auth/login/code/resend` | `{ challenge }` → emails a new code |
| `POST /auth/google` | `{ credential }` (a Google ID token). Signs in a known Google account, or links an account with the same Google-verified email. For a Google account with no account yet, answers `{ needsSignUp, signUp: { token, email, name } }` and makes nothing |
| `POST /auth/google/register` | `{ signUpToken, username, invite? }`: makes the account a Google sign-in asked for (the token lasts 15 minutes) |
| `POST /auth/logout` | Ends the session cookie |
| `POST /auth/forgot-password` | `{ email }`: emails a one-hour reset link. The answer is the same whether or not the email has an account |
| `PUT /auth/reset-password/:token` | `{ password }`. Signs out every session. `POST` works too |
| `POST /auth/verify-email/:token` | Confirms the email from the emailed link |

## The signed-in account (signed in)

| Route | |
| --- | --- |
| `GET /auth/me` | The account, so other devices pick up changes |
| `PUT /auth/me` | `{ username, email, preferences? }`. A new email has to be confirmed again |
| `PUT /auth/me/password` | `{ currentPassword, newPassword }` → `{ token }`. Every other session ends; this one continues with the new token. Accounts made with Google set their first password without `currentPassword` |
| `POST /auth/me/two-factor/start` | Emails a code to turn two-step sign-in on (needs a password and a confirmed email) |
| `POST /auth/me/two-factor` | `{ code }` → turns it on → `{ user }` |
| `DELETE /auth/me/two-factor` | `{ password }` → turns it off → `{ user }` |
| `POST /auth/me/sessions/revoke` | Signs out every other session → `{ token }` for this one |
| `POST /auth/me/verify-email` | Sends the confirmation link again |
| `PUT /auth/me/goals` | `dailyCalories`, `dailyProtein`, `weeklyWorkouts`, and optionally `dailyCarbs`, `dailyFats` (grams; `null` clears), `fuelFollowsVerdict`, `pushCarbBoost`, `recoveryCarbCut`. Fields left out keep their values |
| `PUT /auth/me/body` | `heightCm`, `weightKg`, `birthYear`, `sex`, `goalKg`. Fields left out keep their values; `null` clears |
| `PUT /auth/me/about` | `goal`, `diet`, `injuries`, `note`: what the coach should know |
| `PUT /auth/me/meals` | `{ meals: [...] }`: the day's meal names, 1 to 6 |
| `PUT /auth/me/saved-meals` | `{ savedMeals: [{ id?, name, items: [{ name, calories, protein, carbs, fats }] }] }`: the whole list of saved meals (up to 30, each 1 to 15 foods); returns the account |
| `GET` · `PUT` · `DELETE /auth/me/avatar` | The profile photo: JPEG or PNG, up to 200 KB, sent as base64 `{ image }` |
| `GET /auth/me/invites` | Your invite code and how many friends joined with it |
| `GET /auth/me/notes`, `DELETE /auth/me/notes/:id` | What the coach remembers about you |
| `GET /auth/me/export` | Everything stored for the account, as one JSON file |
| `DELETE /auth/me` | `{ password }` (or, without a password, the account's email): deletes the account and everything it owns |

## Logs (signed in)

| Route | |
| --- | --- |
| `GET` · `POST /diets`, `PUT` · `DELETE /diets/:id` | Meals: `foodName`, `mealType`, `calories`, `protein`, `carbs`, `fats`, and optionally `fiber`, `sugar` (g), `sodium` (mg), `grams` with `unit` (`g` or `ml`) for how much was eaten, and `portion` (`{ quantity, kind, name, size }`, e.g. 1.5 of `cup, cooked` at 158 g) for the amount as it was picked; `null` clears it |
| `GET` · `POST /workouts`, `PUT` · `DELETE /workouts/:id` | Workouts. Optional `activity` (what it was, e.g. `Push`, `Treadmill`), `speedKmh` (0–30) and `inclinePercent` (0–20); `null` clears speed and incline |
| `GET /checkins?limit=30`, `PUT /checkins/:dayKey` | Morning check-ins, one per `YYYY-MM-DD`: sleep, energy and soreness (1 to 5), water, and optionally `soreAreas` (legs, back, chest, shoulders, arms, core) and `minutesAvailable` (0 is a rest day) |
| `GET /weights`, `PUT` · `DELETE /weights/:dayKey` | Weigh-ins, one per day |
| `GET /weights/energy?timeZone=...` | The weekly check-in: what you burn, worked out from four weeks of weigh-ins and full days of food, and a calorie target for your goal. Says what it still needs while it's learning |

## Food and exercises

| Route | |
| --- | --- |
| `GET /food/search?query=...` | USDA FoodData Central |
| `GET /food/barcode/:code` | A packaged food by its 8 to 14 digit barcode, from Open Food Facts or USDA branded foods, per 100 g and per serving. `404` when neither knows it |
| `POST /food/estimate` | (signed in) `{ description }` → the meal described in words, as foods with their numbers. Counts toward a daily allowance |
| `POST /food/estimate-photo` | (signed in) `{ photo, note? }` → the meal in a photo (base64 JPEG, under about 650 KB; not stored), as foods with their numbers. Shares the estimate allowance |
| `POST /food/read-label` | (signed in) `{ photo, barcode? }` → a photographed Nutrition Facts label read into the barcode lookup's shape (`source: "Nutrition label"`, per serving as printed, and per 100 g when the serving weight shows; not stored). Shares the estimate allowance |
| `POST /workouts/estimate` | (signed in) Reads a described workout (`description`) into `workoutName`, `type`, `duration`, `intensity` and `met`; `caloriesBurned` is active calories, (MET − 1) × weight × hours. Shares the daily estimate allowance |
| `GET /exercise/search?query=...` | API Ninjas |
| `GET /exercises` | (signed in) The exercise library with muscle maps and cues. Filters: `muscleGroup`, `equipment`, `difficulty`, `q` |

Food and barcode results are cached for 30 days.

## Coach

| Route | |
| --- | --- |
| `POST /ai/chat` | `{ message, context?, history? }` → `{ content, suggestions, source }`. Uses your own log when signed in. 20 a minute, and a daily allowance |
| `GET /chat/conversations`, `PUT` · `DELETE /chat/conversations/:id` | Saved conversations (the newest 50 are kept) |
| `GET` · `POST` · `DELETE /chat/history` | The single saved conversation older clients use |
| `GET /plans`, `PUT` · `DELETE /plans/:id` | Saved training and meal plans (the newest 60 are kept) |

## Other

| Route | |
| --- | --- |
| `POST /contact` | The contact form, emailed to the site's address |
| `GET /health` | Which AI provider and model are active |

## Limits

Counted in MongoDB so they hold across serverless instances (`middleware/rateLimits.js`): 300
requests a minute per address overall, plus tighter limits on log in, sign-up, password reset,
photo changes, the contact form and the coach. Each account gets 30 coach messages and 15 meal
estimates a day.
