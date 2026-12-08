import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { escapeHtml, isMailConfigured, sendMail } from './mailer.js';

/**
 * Six-digit codes by email: the second step of signing in, and the check that the inbox gets
 * them before two-step sign-in is turned on. One code waits at a time, hashed; it lasts ten
 * minutes and allows five tries.
 */

export const LOGIN_CODE = 'login';
export const ENABLE_CODE = 'enable';
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const CHALLENGE_PURPOSE = 'login-code';

const hashCode = (user, code) =>
  crypto.createHash('sha256').update(`${user._id}:${String(code).trim()}`).digest('hex');

export const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

/** Saves a new code on the user and emails it. False when it couldn't be sent. */
export async function issueCode(user, purpose, { send = sendMail, configured = isMailConfigured } = {}) {
  if (!configured()) return false;
  const code = newCode();
  user.emailCode = { hash: hashCode(user, code), purpose, expires: new Date(Date.now() + CODE_TTL_MS), attempts: 0 };
  await user.save();
  const what = purpose === LOGIN_CODE ? 'sign in' : 'turn on two-step sign-in';
  try {
    await send({
      to: user.email,
      subject: `${code} is your NutriFlow code`,
      html: `
        <div style="max-width: 600px; margin: 0 auto; padding: 20px; font-family: sans-serif; color: #0A0A0A;">
          <p>Hi ${escapeHtml(user.username)}, here's your code to ${what}:</p>
          <p style="font-size: 32px; font-weight: 700; letter-spacing: 6px; margin: 16px 0;">${code}</p>
          <p style="color: #525252;">It works for 10 minutes. If you didn't try to ${what}, someone may have your password: reset it now.</p>
        </div>
      `,
    });
    return true;
  } catch (error) {
    console.error('Code email error:', error.message);
    return false;
  }
}

/**
 * 'ok' (and the code is used up), 'wrong', 'expired' or 'locked'. Saves the user when it changed.
 */
export async function checkCode(user, purpose, code) {
  const saved = user.emailCode;
  if (!saved?.hash || saved.purpose !== purpose || !saved.expires || saved.expires.getTime() < Date.now()) {
    return 'expired';
  }
  if ((saved.attempts || 0) >= MAX_ATTEMPTS) return 'locked';
  const given = Buffer.from(hashCode(user, String(code || '').replace(/\D/g, '')), 'hex');
  const expected = Buffer.from(saved.hash, 'hex');
  if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) {
    user.emailCode = undefined;
    await user.save();
    return 'ok';
  }
  user.emailCode.attempts = (saved.attempts || 0) + 1;
  await user.save();
  return user.emailCode.attempts >= MAX_ATTEMPTS ? 'locked' : 'wrong';
}

export const CODE_MESSAGES = {
  wrong: "That code isn't right. Check the email and try again.",
  expired: 'That code has expired. Send a new one.',
  locked: 'Too many tries. Send a new code.',
};

/** What the sign-in screen sends back with the code: who, for ten minutes, for this session version. */
export function signChallenge(user) {
  return jwt.sign({ id: user._id, purpose: CHALLENGE_PURPOSE, v: user.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '10m' });
}

/** The user id in a challenge, or null when it isn't a valid one. */
export function readChallenge(challenge) {
  try {
    const payload = jwt.verify(String(challenge || ''), process.env.JWT_SECRET);
    return payload?.purpose === CHALLENGE_PURPOSE ? payload : null;
  } catch {
    return null;
  }
}
