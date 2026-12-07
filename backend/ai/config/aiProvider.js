/**
 * aiProvider: central AI provider configuration.
 *
 * This module is responsible for:
 * - Choosing provider (Groq in production, Ollama in development)
 * - Model selection
 * - Temperature and request formatting
 * - Making the HTTP call via fetchCompat
 *
 * Agents should NOT talk directly to Groq/Ollama HTTP APIs. Instead they call
 * generateChatCompletion(messages, options) and receive { content, provider }.
 */

import { fetchCompat } from '../utils/fetchCompat.js';
import { bump, nextUtcMidnight } from '../../utils/counters.js';

const DEFAULT_GROQ_TIMEOUT_MS = 20000;
/** Used when GROQ_MODEL is unset, and when the configured model has been retired by Groq. */
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
const RETIRED_MODEL_ERROR = /decommissioned|model_not_found|does not exist/i;
/** A smaller model with its own free allowance: small jobs start here, and the coach falls over to it. */
export const LIGHT_GROQ_MODEL = 'openai/gpt-oss-20b';
/**
 * Groq's free tier allows each model about 1,000 requests a day for the whole app. Each model
 * stops a little short of that, so a busy day falls over to the next model, and then to the
 * coach's built-in answers, instead of to errors.
 */
const DAILY_BUDGET_PER_MODEL = Number(process.env.AI_DAILY_BUDGET) || 950;
const DEFAULT_OLLAMA_TIMEOUT_MS = 45000;

function getTimeoutMs(envKey, fallback) {
  const raw = Number(process.env[envKey]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

/**
 * @typedef {{ role: 'system'|'user'|'assistant', content: string }} ChatMessage
 */

/**
 * Returns the active provider id: 'groq' in production, 'ollama' otherwise.
 */
function isLocalOllamaUrl(url = '') {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(String(url).trim());
}

function hasGroqConfig() {
  return Boolean(process.env.GROQ_API_KEY?.trim());
}

function getExplicitProviderOverride() {
  const explicit = String(process.env.AI_PROVIDER || '').trim().toLowerCase();
  return explicit === 'ollama' || explicit === 'groq' ? explicit : null;
}

function shouldPreferLocalOllama() {
  const ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
  return !process.env.VERCEL && isLocalOllamaUrl(ollamaUrl);
}

export function selectProvider() {
  const explicit = getExplicitProviderOverride();
  if (explicit) return explicit;
  if (shouldPreferLocalOllama()) return 'ollama';
  return process.env.NODE_ENV === 'production' ? 'groq' : 'ollama';
}

function getProviderAttemptOrder() {
  const explicit = getExplicitProviderOverride();
  if (explicit === 'ollama') return ['ollama'];
  if (explicit === 'groq') return ['groq'];

  if (shouldPreferLocalOllama()) {
    return hasGroqConfig() ? ['ollama', 'groq'] : ['ollama'];
  }

  if (process.env.NODE_ENV === 'production') {
    return hasGroqConfig() ? ['groq', 'ollama'] : ['ollama'];
  }

  return hasGroqConfig() ? ['ollama', 'groq'] : ['ollama'];
}

function requestGroq(model, messages, temperature) {
  return fetchCompat('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    timeoutMs: getTimeoutMs('GROQ_TIMEOUT_MS', DEFAULT_GROQ_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature,
      // gpt-oss models reason before answering; low effort keeps chat replies fast.
      ...(model.startsWith('openai/gpt-oss') && { reasoning_effort: 'low' }),
    }),
  });
}

/** True while a model still has today's budget; counts this request against it. */
async function takeFromBudget(model) {
  try {
    const day = new Date().toISOString().slice(0, 10);
    return (await bump(`ai-budget:${model}:${day}`, nextUtcMidnight())) <= DAILY_BUDGET_PER_MODEL;
  } catch {
    // Without the database the budget can't be checked; Groq's own limit still applies.
    return true;
  }
}

/** The models to try, in order: the configured one first, or the light one for small jobs. */
export function groqModelOrder({ light = false } = {}) {
  const main = process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
  return [...new Set(light ? [LIGHT_GROQ_MODEL, main] : [main, LIGHT_GROQ_MODEL, DEFAULT_GROQ_MODEL])];
}

async function callGroq(messages, temperature, { light = false } = {}) {
  if (!process.env.GROQ_API_KEY) {
    throw new Error('Missing GROQ_API_KEY');
  }

  const errors = [];
  for (const model of groqModelOrder({ light })) {
    if (!(await takeFromBudget(model))) {
      errors.push(`${model}: daily budget used`);
      continue;
    }
    const response = await requestGroq(model, messages, temperature);
    if (response.ok) {
      const data = await response.json();
      return { content: data?.choices?.[0]?.message?.content?.trim() || '', provider: 'groq' };
    }
    const body = await response.text().catch(() => '');
    // Busy (429), retired (Groq retires models over time) or down: try the next model.
    if (RETIRED_MODEL_ERROR.test(body)) {
      console.warn(`Groq model "${model}" is no longer available. Update GROQ_MODEL in backend/.env.`);
    }
    errors.push(`${model}: Groq error ${response.status}`);
  }
  throw new Error(errors.join(' | '));
}

async function callOllama(messages, temperature) {
  const base = process.env.OLLAMA_URL || 'http://localhost:11434';
  const response = await fetchCompat(`${base.replace(/\/$/, '')}/api/chat`, {
    method: 'POST',
    timeoutMs: getTimeoutMs('OLLAMA_TIMEOUT_MS', DEFAULT_OLLAMA_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OLLAMA_MODEL || 'llama3:latest',
      messages,
      stream: false,
      temperature,
    }),
  });

  if (!response.ok) {
    throw new Error(`Ollama error ${response.status}`);
  }

  const data = await response.json();
  const content = data?.message?.content?.trim() || '';
  return { content, provider: 'ollama' };
}

/** The Groq model that reads images. GROQ_VISION_MODEL overrides it when Groq changes its list. */
export const DEFAULT_GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';

/**
 * One question about one JPEG image, answered as JSON. Only Groq reads images here, so without
 * a Groq key this throws, and the caller says estimates from photos are unavailable.
 *
 * @param {{ system: string, text: string, jpegBase64: string, temperature?: number }} request
 * @returns {Promise<{ content: string, provider: 'groq' }>}
 */
export async function generateVisionCompletion({ system, text, jpegBase64, temperature = 0.2 }) {
  if (!hasGroqConfig()) throw new Error('Missing GROQ_API_KEY');
  const model = process.env.GROQ_VISION_MODEL?.trim() || DEFAULT_GROQ_VISION_MODEL;
  if (!(await takeFromBudget(model))) throw new Error(`${model}: daily budget used`);
  const response = await fetchCompat('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    timeoutMs: getTimeoutMs('GROQ_TIMEOUT_MS', DEFAULT_GROQ_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      temperature,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: [
            { type: 'text', text },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpegBase64}` } },
          ],
        },
      ],
    }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    if (RETIRED_MODEL_ERROR.test(body)) {
      console.warn(`Groq vision model "${model}" is no longer available. Set GROQ_VISION_MODEL in backend/.env.`);
    }
    throw new Error(`${model}: Groq error ${response.status}`);
  }
  const data = await response.json();
  return { content: data?.choices?.[0]?.message?.content?.trim() || '', provider: 'groq' };
}

/**
 * Generates a chat completion using the configured provider.
 *
 * @param {ChatMessage[]} messages
 * @param {{ temperature?: number, light?: boolean }} [options] light: a small job (an estimate, a
 *   summary) that starts on the smaller model, saving the main one for the coach.
 * @returns {Promise<{ content: string, provider: 'groq'|'ollama' }>}
 */
export async function generateChatCompletion(messages, options = {}) {
  const temperature = typeof options.temperature === 'number' ? options.temperature : 0.7;
  const attemptOrder = getProviderAttemptOrder();
  const errors = [];

  for (const candidate of attemptOrder) {
    try {
      if (candidate === 'groq') {
        const result = await callGroq(messages, temperature, { light: Boolean(options.light) });
        if (result.content) return result;
        errors.push(new Error('Groq returned an empty response'));
      } else {
        const result = await callOllama(messages, temperature);
        if (result.content) return result;
        errors.push(new Error('Ollama returned an empty response'));
      }
    } catch (error) {
      errors.push(error);
    }
  }

  throw new Error(errors.map((error) => error?.message).filter(Boolean).join(' | ') || 'All AI providers failed');
}
