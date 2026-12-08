import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import { buildUserPayload, sendAccountNotice } from './authController.js';
import { CODE_MESSAGES, ENABLE_CODE, LOGIN_CODE, checkCode, issueCode, readChallenge } from '../utils/loginCodes.js';
import { isMailConfigured } from '../utils/mailer.js';
import { startSession } from '../utils/session.js';

/** The account a sign-in challenge is for, while its sessions are still the ones it was issued under. */
async function challengedUser(challenge) {
  const payload = readChallenge(challenge);
  if (!payload) return null;
  const user = await User.findById(payload.id);
  return user && (user.tokenVersion || 0) === payload.v && user.twoFactorEnabled ? user : null;
}

const EXPIRED_SIGN_IN = 'This sign-in has expired. Enter your email and password again.';

// @desc    Second step of signing in: the emailed code
// @route   POST /api/auth/login/code { challenge, code }
export const verifyLoginCode = async (req, res) => {
  try {
    const user = await challengedUser(req.body?.challenge);
    if (!user) return res.status(401).json({ message: EXPIRED_SIGN_IN });
    const result = await checkCode(user, LOGIN_CODE, req.body?.code);
    if (result !== 'ok') return res.status(401).json({ message: CODE_MESSAGES[result], code: result });
    const token = startSession(req, res, user);
    return res.status(200).json({ user: buildUserPayload(user), token });
  } catch (error) {
    console.error('Login code error:', error);
    return res.status(500).json({ message: 'Something went wrong' });
  }
};

// @route   POST /api/auth/login/code/resend { challenge }
export const resendLoginCode = async (req, res) => {
  try {
    const user = await challengedUser(req.body?.challenge);
    if (!user) return res.status(401).json({ message: EXPIRED_SIGN_IN });
    if (!(await issueCode(user, LOGIN_CODE))) {
      return res.status(503).json({ message: "We couldn't send a code. Try again in a few minutes." });
    }
    return res.json({ message: 'A new code is on its way.' });
  } catch (error) {
    console.error('Resend login code error:', error);
    return res.status(500).json({ message: 'Something went wrong' });
  }
};

// @desc    Turning two-step sign-in on, step one: send a code, so we know the inbox gets them
// @route   POST /api/auth/me/two-factor/start
export const startTwoFactor = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user?.password) {
      return res.status(400).json({ message: 'Add a password first. Google accounts are protected by Google.' });
    }
    if (!user.emailVerified) {
      return res.status(400).json({ message: 'Confirm your email first, so the codes reach you.' });
    }
    if (!isMailConfigured() || !(await issueCode(user, ENABLE_CODE))) {
      return res.status(503).json({ message: "We couldn't send a code. Try again in a few minutes." });
    }
    return res.json({ message: 'Code sent.' });
  } catch (error) {
    console.error('Start two-factor error:', error);
    return res.status(500).json({ message: 'Something went wrong' });
  }
};

// @desc    Turning it on, step two: the code that arrived
// @route   POST /api/auth/me/two-factor { code }
export const enableTwoFactor = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    const result = await checkCode(user, ENABLE_CODE, req.body?.code);
    if (result !== 'ok') return res.status(400).json({ message: CODE_MESSAGES[result], code: result });
    user.twoFactorEnabled = true;
    await user.save();
    await sendAccountNotice(user, 'Two-step sign-in is on',
      'from now on, signing in to NutriFlow with your password also needs a code we email you.');
    return res.json({ user: buildUserPayload(user) });
  } catch (error) {
    console.error('Enable two-factor error:', error);
    return res.status(500).json({ message: 'Something went wrong' });
  }
};

// @desc    Turning it off needs the password, so a borrowed phone can't do it
// @route   DELETE /api/auth/me/two-factor { password }
export const disableTwoFactor = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (user.password && !(await bcrypt.compare(String(req.body?.password || ''), user.password))) {
      return res.status(400).json({ message: 'That password isn’t right.' });
    }
    user.twoFactorEnabled = false;
    user.emailCode = undefined;
    await user.save();
    await sendAccountNotice(user, 'Two-step sign-in is off',
      'signing in to NutriFlow now needs only your password again.');
    return res.json({ user: buildUserPayload(user) });
  } catch (error) {
    console.error('Disable two-factor error:', error);
    return res.status(500).json({ message: 'Something went wrong' });
  }
};
