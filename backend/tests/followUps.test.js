import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { followUpsFor, MAX_FOLLOW_UPS } from '../ai/utils/followUps.js';

describe('followUpsFor', () => {
  it('offers at most four unique follow-ups', () => {
    for (const [message, intent] of [['hi', 'coach'], ['How much protein?', 'coach'], ['How ready am I?', 'readiness'], ['Make a meal plan', 'meal_plan']]) {
      const items = followUpsFor({ message, intent });
      assert.ok(items.length > 0 && items.length <= MAX_FOLLOW_UPS);
      assert.equal(new Set(items).size, items.length);
    }
  });

  it('does not suggest the same plan again right after making one', () => {
    const items = followUpsFor({ message: 'Plan my week [[RETURN_JSON_WORKOUT_PLAN]]', intent: 'coach' });
    assert.ok(!items.includes('Generate Weekly Plan'));
    assert.ok(items.includes('Make the week easier'));
  });

  it('continues the topic of a free question', () => {
    const items = followUpsFor({ message: 'What should I eat before a run?', intent: 'coach' });
    assert.ok(items.includes('What should I eat before training?') || items.includes('Create Meal Plan'));
  });
});

describe('the coach\'s own next questions', () => {
  it('takes the hidden line out of the reply', async () => {
    const { takeNextQuestions } = await import('../ai/utils/followUps.js');
    const { content, next } = takeNextQuestions('Eat 30 g protein.\n[[NEXT: What about dinner? | Is whey fine? | How late can I eat?]]');
    assert.equal(content, 'Eat 30 g protein.');
    assert.deepEqual(next, ['What about dinner?', 'Is whey fine?', 'How late can I eat?']);
  });

  it('prefers them, and never offers what was already asked', () => {
    const items = followUpsFor({
      message: 'How much protein?',
      intent: 'coach',
      history: [{ type: 'user', content: 'How ready am I?' }],
      next: ['What about dinner?', 'Is whey fine?', 'How much protein?'],
    });
    assert.deepEqual(items.slice(0, 2), ['What about dinner?', 'Is whey fine?']);
    assert.ok(!items.includes('How much protein?'));
    assert.ok(!items.includes('How ready am I?'));
    assert.ok(items.length <= 4);
  });

  it('falls back to the topic, still leaving out what was asked', () => {
    const items = followUpsFor({ message: 'hi', intent: 'coach', history: [{ type: 'user', content: 'How ready am I?' }] });
    assert.ok(items.length > 0);
    assert.ok(!items.includes('How ready am I?'));
  });
});
