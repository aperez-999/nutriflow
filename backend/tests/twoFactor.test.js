import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { passwordProblem } from '../utils/session.js';
import { checkCode, issueCode, newCode, readChallenge, signChallenge } from '../utils/loginCodes.js';
import { maskEmail } from '../controllers/authController.js';

describe('new passwords', () => {
  it('need 10 characters and must not be easy to guess', () => {
    assert.match(passwordProblem('short1'), /10 or more/);
    assert.match(passwordProblem('password123'), /easy to guess/);
    assert.match(passwordProblem('aaaaaaaaaaaa'), /easy to guess/);
    assert.match(passwordProblem('1234567890'), /easy to guess/);
    assert.match(passwordProblem('9876543210'), /easy to guess/);
    assert.match(passwordProblem('alexperez12', { email: 'alexperez@example.com' }), /name or email/);
    assert.match(passwordProblem('Jordan2026!', { username: 'Jordan' }), /name or email/);
    assert.equal(passwordProblem('green tea at noon'), null);
    assert.equal(passwordProblem('jordan likes blue kayaks', { username: 'Jordan' }), null, 'A name inside a long passphrase is fine');
  });
});

const fakeUser = () => ({ _id: 'u1', email: 'sam@example.com', username: 'Sam', saves: 0, async save() { this.saves += 1; } });

describe('emailed codes', () => {
  it('are six digits, and work once', async () => {
    assert.match(newCode(), /^\d{6}$/);
    const user = fakeUser();
    let sent;
    assert.equal(await issueCode(user, 'login', { configured: () => true, send: async (mail) => { sent = mail; } }), true);
    const code = sent.subject.slice(0, 6);
    assert.equal(await checkCode(user, 'enable', code), 'expired', 'A sign-in code does not turn anything on');
    assert.equal(await checkCode(user, 'login', code), 'ok');
    assert.equal(await checkCode(user, 'login', code), 'expired', 'Used up');
  });

  it('lock after five wrong tries, and are not sent without email', async () => {
    const user = fakeUser();
    let sent;
    await issueCode(user, 'login', { configured: () => true, send: async (mail) => { sent = mail; } });
    const right = sent.subject.slice(0, 6);
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i += 1) assert.equal(await checkCode(user, 'login', wrong), 'wrong');
    assert.equal(await checkCode(user, 'login', wrong), 'locked');
    assert.equal(await checkCode(user, 'login', right), 'locked', 'Even the right one, once locked');
    assert.equal(await issueCode(fakeUser(), 'login', { configured: () => false }), false);
  });

  it('expire after ten minutes', async () => {
    const user = fakeUser();
    let sent;
    await issueCode(user, 'login', { configured: () => true, send: async (mail) => { sent = mail; } });
    user.emailCode.expires = new Date(Date.now() - 1);
    assert.equal(await checkCode(user, 'login', sent.subject.slice(0, 6)), 'expired');
  });
});

describe('sign-in challenges', () => {
  it('carry the account and nothing else passes for one', () => {
    process.env.JWT_SECRET ||= 'test-secret';
    const challenge = signChallenge({ _id: 'abc', tokenVersion: 3 });
    assert.equal(readChallenge(challenge).id, 'abc');
    assert.equal(readChallenge(challenge).v, 3);
    assert.equal(readChallenge('nope'), null);
    assert.equal(maskEmail('sam@example.com'), 's••@example.com');
  });
});
