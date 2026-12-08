// The database's daily health: how much of the storage plan is used, what grew in the last
// day, today's AI use against its limits, and how long until the storage runs out at this
// week's pace. Read-only: it changes nothing.
//
//   npm run health                       (the database in backend/.env)
//   MONGO_URI=... npm run health         (another one)
//   STORAGE_LIMIT_MB=5120 npm run health (a plan other than the free 512 MB)
//
// It exits with 1 when something needs doing, so a scheduler can flag it.

import 'dotenv/config';
import mongoose from 'mongoose';
import { DAILY_ALLOWANCE } from '../middleware/rateLimits.js';

const LIMIT_MB = Number(process.env.STORAGE_LIMIT_MB) || 512;
const AI_BUDGET = Number(process.env.AI_DAILY_BUDGET) || 950;
const DAY = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;

const mb = (bytes) => `${(bytes / MB).toFixed(1)} MB`;
const since = (ms) => new Date(Date.now() - ms);

/** Documents created since `from`, for collections with createdAt. */
async function created(db, name, from) {
  return db.collection(name).countDocuments({ createdAt: { $gte: from } });
}

export async function healthReport(db, now = new Date()) {
  const stats = await db.stats();
  // Atlas counts data and indexes against the plan.
  const used = (stats.dataSize ?? 0) + (stats.indexSize ?? 0);
  const collections = [];
  for (const { name } of await db.listCollections().toArray()) {
    const s = await db.command({ collStats: name });
    collections.push({ name, count: s.count ?? 0, size: s.size ?? 0, avg: s.avgObjSize ?? 0 });
  }
  collections.sort((a, b) => b.size - a.size);
  const sizeOf = Object.fromEntries(collections.map((c) => [c.name, c]));

  const logs = ['diets', 'workouts', 'checkins', 'weighins'];
  const day = Object.fromEntries(await Promise.all(logs.map(async (name) => [name, sizeOf[name] ? await created(db, name, since(DAY)) : 0])));
  const week = Object.fromEntries(await Promise.all(logs.map(async (name) => [name, sizeOf[name] ? await created(db, name, since(7 * DAY)) : 0])));
  const chatToday = sizeOf.conversations
    ? (await db.collection('conversations').aggregate([
      { $unwind: '$messages' },
      { $match: { 'messages.createdAt': { $gte: since(DAY) } } },
      { $count: 'n' },
    ]).toArray())[0]?.n ?? 0
    : 0;
  const newAccounts = sizeOf.users ? await db.collection('users').countDocuments({ _id: { $gte: mongoose.Types.ObjectId.createFromTime(Math.floor(since(DAY) / 1000)) } }) : 0;

  // Today's AI use, from the counters the limits keep.
  const today = now.toISOString().slice(0, 10);
  const counters = sizeOf.counters ? await db.collection('counters').find({ key: { $regex: `:${today}$` } }).toArray() : [];
  const ai = {};
  for (const { key, hits } of counters) {
    const [kind, what] = key.split(':');
    if (kind === 'allowance') {
      ai[what] ??= { requests: 0, accounts: 0, atLimit: 0 };
      ai[what].requests += hits;
      ai[what].accounts += 1;
      if (hits >= (DAILY_ALLOWANCE[what]?.limit ?? Infinity)) ai[what].atLimit += 1;
    } else if (kind === 'ai-budget') {
      ai.models ??= {};
      ai.models[what] = hits;
    }
  }

  // The pace: what the logs added this week, at their average size.
  const weekBytes = logs.reduce((sum, name) => sum + week[name] * (sizeOf[name]?.avg ?? 0), 0);
  const perDay = weekBytes / 7;
  const left = LIMIT_MB * MB - used;
  const daysLeft = perDay > 0 ? Math.floor(left / perDay) : null;
  const share = used / (LIMIT_MB * MB);

  const warnings = [];
  if (share >= 0.9) warnings.push(`Storage is ${Math.round(share * 100)}% full: move to a bigger plan or trim old data now.`);
  else if (share >= 0.7) warnings.push(`Storage is ${Math.round(share * 100)}% full: plan for a bigger plan.`);
  if (daysLeft !== null && daysLeft < 60) warnings.push(`At this week's pace the storage runs out in about ${daysLeft} days.`);
  for (const [model, hits] of Object.entries(ai.models ?? {})) {
    if (hits >= AI_BUDGET * 0.8) warnings.push(`${model} has used ${hits} of its ${AI_BUDGET} calls today.`);
  }

  return { used, share, collections, day, chatToday, newAccounts, ai, perDay, daysLeft, warnings };
}

function print(report) {
  const lines = [];
  lines.push(`NutriFlow database health, ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, '');
  lines.push(`Storage: ${mb(report.used)} of ${LIMIT_MB} MB (${(report.share * 100).toFixed(1)}%)`);
  lines.push(report.daysLeft === null
    ? 'Pace: nothing logged this week'
    : `Pace: about ${(report.perDay / 1024).toFixed(1)} KB a day, so roughly ${report.daysLeft.toLocaleString()} days of room`);
  lines.push('', 'Last 24 hours:');
  lines.push(`  foods ${report.day.diets}, workouts ${report.day.workouts}, check-ins ${report.day.checkins}, weigh-ins ${report.day.weighins}`);
  lines.push(`  coach messages ${report.chatToday}, new accounts ${report.newAccounts}`);
  lines.push('', 'AI today:');
  for (const [kind, { limit }] of Object.entries(DAILY_ALLOWANCE)) {
    const use = report.ai[kind] ?? { requests: 0, accounts: 0, atLimit: 0 };
    lines.push(`  ${kind}: ${use.requests} requests from ${use.accounts} accounts, ${use.atLimit} at the daily ${limit}`);
  }
  for (const [model, hits] of Object.entries(report.ai.models ?? {})) lines.push(`  ${model}: ${hits} of ${AI_BUDGET} calls`);
  lines.push('', 'Largest collections:');
  for (const c of report.collections.slice(0, 8)) {
    lines.push(`  ${c.name.padEnd(16)} ${String(c.count).padStart(8)} docs  ${mb(c.size).padStart(9)}  ~${Math.round(c.avg)} B each`);
  }
  lines.push('', report.warnings.length ? report.warnings.map((w) => `! ${w}`).join('\n') : 'All fine.');
  console.log(lines.join('\n'));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set.');
    process.exit(2);
  }
  await mongoose.connect(process.env.MONGO_URI);
  try {
    const report = await healthReport(mongoose.connection.db);
    print(report);
    process.exitCode = report.warnings.length ? 1 : 0;
  } finally {
    await mongoose.disconnect();
  }
}
