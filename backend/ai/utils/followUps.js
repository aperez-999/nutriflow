/**
 * followUps: the (at most four) suggestions shown under a coach reply.
 *
 * They continue what was just discussed. The coach writes its own next questions at the end of
 * a reply ([[NEXT: ... | ... | ...]]), which are taken out before anyone sees the reply; when it
 * doesn't, a list for the topic is used instead, leaving out what was already asked. Entries that match a chat quick action
 * ('Generate Weekly Plan', 'Create Meal Plan', 'Analyze My Progress', 'How ready am I?')
 * are sent as those actions by the frontend; everything else is sent as a question.
 * Every entry must be something the coach can actually answer in chat.
 */

import { categorizeMessage } from '../../utils/aiUtils.js';

export const MAX_FOLLOW_UPS = 4;

export const NEXT_RULES = `Next questions:
- End every reply with one line: [[NEXT: <question> | <question> | <question>]]
- Three short things they might ask next about what you just said, written as they would ask them, each under 8 words and ending with "?". Specific to this conversation, e.g. "What if I train fasted?" rather than "Tell me more?".
- Never one they already asked in this conversation.`;

const NEXT_TAG = /\n?\s*\[\[\s*NEXT\s*:\s*([^\]]*)\]\]\s*/gi;

/** Splits a reply into what the user sees and the coach's next questions (none if it wrote none). */
export function takeNextQuestions(content) {
  if (typeof content !== 'string') return { content, next: [] };
  let next = [];
  const visible = content.replace(NEXT_TAG, (_, list) => {
    if (!next.length) {
      next = list.split('|')
        .map((item) => item.replace(/\s+/g, ' ').trim().replace(/^["']|["']$/g, ''))
        .filter((item) => item.length >= 4 && item.length <= 70);
    }
    return '\n';
  }).trim();
  return { content: visible, next };
}

const asKey = (text) => String(text || '').trim().toLowerCase().replace(/[?.!]+$/, '');

const FOLLOW_UPS = {
  workout_plan: ['Make the week easier', 'Make the sessions shorter', 'Create Meal Plan', 'How ready am I?'],
  meal_plan: ['Make it higher in protein', 'Make it vegetarian', 'Generate Weekly Plan', 'How ready am I?'],
  readiness: ['What should I train today?', 'What helps me recover faster?', 'Generate Weekly Plan', 'Create Meal Plan'],
  insights: ['What should I change first?', 'Generate Weekly Plan', 'Create Meal Plan', 'How ready am I?'],
  greeting: ['How ready am I?', 'Generate Weekly Plan', 'Create Meal Plan', 'Analyze My Progress'],
  muscle: ['How much protein do I need?', 'Generate Weekly Plan', 'Create Meal Plan', 'How ready am I?'],
  workout: ['Make it shorter', 'Make it harder', 'What should I eat after?', 'Generate Weekly Plan'],
  nutrition: ['What should I eat before training?', 'How much protein do I need?', 'Create Meal Plan', 'Analyze My Progress'],
  form: ['What are the common mistakes?', 'Give me an easier variation', 'Give me a harder variation', 'Generate Weekly Plan'],
  progress: ['What should I change first?', 'Generate Weekly Plan', 'Create Meal Plan', 'How ready am I?'],
  plan: ['Make it easier', 'Make it shorter', 'Create Meal Plan', 'How ready am I?'],
  default: ['How ready am I?', 'Generate Weekly Plan', 'Create Meal Plan', 'Analyze My Progress'],
};

/**
 * @param {{ message: string, intent: string, history?: Array<{ type: string, content: string }>, next?: string[] }} params
 *   intent from the orchestrator; history is the conversation before this message; next is what
 *   the coach suggested itself.
 * @returns {string[]}
 */
export function followUpsFor({ message, intent, history = [], next = [] }) {
  const isPlanRequest = /\[\[RETURN_JSON_WORKOUT_PLAN\]\]/i.test(message || '');
  const key = isPlanRequest ? 'workout_plan' : FOLLOW_UPS[intent] ? intent : categorizeMessage(message);
  // Anything already asked in this conversation isn't offered again.
  const asked = new Set([message, ...history.filter((m) => m.type === 'user').map((m) => m.content)].map(asKey));
  const fresh = (items) => [...new Map(items.map((item) => [asKey(item), item])).values()]
    .filter((item) => !asked.has(asKey(item)));
  const topical = fresh(FOLLOW_UPS[key] || FOLLOW_UPS.default);
  const own = fresh(next).slice(0, 3);
  // The coach's own questions first, then one action from the topic's list to round them out.
  const items = own.length >= 2 ? [...own, ...topical.filter((item) => QUICK_ACTIONS.has(item)).slice(0, 1)] : topical;
  return items.slice(0, MAX_FOLLOW_UPS);
}

const QUICK_ACTIONS = new Set(['Generate Weekly Plan', 'Create Meal Plan', 'Analyze My Progress', 'How ready am I?']);
