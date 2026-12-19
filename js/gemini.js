/**
 * Gemini API client talking to the deployed Cloudflare Worker backend
 * (`POST /api/chat` and `GET /api/health`).
 * The Worker securely forwards requests to Cloudflare AI Gateway using CF_AIG_TOKEN.
 * Zero credentials or Cloudflare account identifiers live in the frontend.
 */

import { APP_CONFIG } from './config.js';

/**
 * Typed error representing user-safe Gemini API failures.
 */
export class GeminiApiError extends Error {
  /**
   * @param {string} message - Friendly error message safe to display to users.
   * @param {object} [options]
   * @param {string} [options.code] - Internal error category code.
   * @param {number} [options.status] - HTTP status code if available.
   */
  constructor(message, { code = 'API_ERROR', status = 0 } = {}) {
    super(message);
    this.name = 'GeminiApiError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Resolves and validates the configured Cloudflare Worker base URL.
 * @returns {string}
 */
export function getWorkerBaseUrl() {
  return String(APP_CONFIG.workerBaseUrl || '').trim().replace(/\/+$/, '');
}

/**
 * Returns true when workerBaseUrl has been replaced with a real URL.
 * @returns {boolean}
 */
export function isWorkerUrlConfigured() {
  const base = getWorkerBaseUrl();
  if (!base) return false;
  if (base.includes('YOUR-WORKER-NAME') || base.includes('YOUR-SUBDOMAIN')) {
    return false;
  }
  try {
    const parsed = new URL(base);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Sanitizes and validates a model ID string before sending it to the Worker.
 * @param {string} model
 * @returns {string}
 */
function normalizeModelId(model) {
  const cleaned = String(model || APP_CONFIG.defaultModel)
    .trim()
    .replace(/^models\//, '');

  if (!/^[a-zA-Z0-9._-]+$/.test(cleaned)) {
    throw new GeminiApiError(
      'The selected model ID contains invalid characters. Please update it in Settings.',
      { code: 'INVALID_MODEL' }
    );
  }
  return cleaned;
}

/**
 * Converts stored chat messages into the official Gemini `contents` payload format.
 * Excludes empty or error-only messages and caps history to keep payloads lean.
 * @param {Array<{role: string, content: string, isError?: boolean}>} messages
 * @returns {Array<{role: 'user' | 'model', parts: Array<{text: string}>}>}
 */
function buildContents(messages) {
  const usable = messages
    .filter((msg) => !msg.isError && typeof msg.content === 'string' && msg.content.trim().length > 0)
    .slice(-APP_CONFIG.maxHistoryMessages);

  // Trim oldest turns if total history exceeds maxHistoryChars while always keeping the latest message
  const maxChars = APP_CONFIG.maxHistoryChars || 16000;
  const trimmed = [];
  let totalChars = 0;

  for (let i = usable.length - 1; i >= 0; i -= 1) {
    const msg = usable[i];
    const len = msg.content.length;
    if (trimmed.length > 0 && totalChars + len > maxChars) {
      break;
    }
    trimmed.push(msg);
    totalChars += len;
  }
  trimmed.reverse();

  const contents = [];

  for (const msg of trimmed) {
    const apiRole = msg.role === 'assistant' || msg.role === 'model' ? 'model' : 'user';
    const text = msg.content;

    // Gemini expects alternating turns; merge consecutive messages from the same role
    const prev = contents[contents.length - 1];
    if (prev && prev.role === apiRole) {
      prev.parts.push({ text });
    } else {
      contents.push({
        role: apiRole,
        parts: [{ text }],
      });
    }
  }

  // Ensure the conversation starts with a user message
  while (contents.length > 0 && contents[0].role !== 'user') {
    contents.shift();
  }

  return contents;
}

/**
 * Parses an HTTP Retry-After header (seconds or HTTP-date) into milliseconds.
 * Returns null when absent, invalid, or negative.
 * @param {string | null} headerValue
 * @param {number} maxDelayMs
 * @returns {number | null}
 */
function parseRetryAfterMs(headerValue, maxDelayMs) {
  if (!headerValue || typeof headerValue !== 'string') return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  // Numeric delay-seconds format (e.g., "3")
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(Math.round(seconds * 1000), maxDelayMs);
    }
    return null;
  }

  // HTTP-date format (e.g., "Sat, 19 Dec 2026 15:45:00 GMT")
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), maxDelayMs);
  }

  return null;
}

/**
 * Computes retry wait duration, preferring Retry-After when present.
 * Falls back to capped exponential backoff with random jitter.
 * @param {number} retryIndex - Zero-based retry attempt (0 = first retry).
 * @param {string | null} retryAfterHeader
 * @returns {{ delayMs: number, source: string }}
 */
function computeRetryDelay(retryIndex, retryAfterHeader) {
  const { baseDelayMs, maxDelayMs, maxJitterMs } = APP_CONFIG.retryConfig;
  const parsedRetryAfter = parseRetryAfterMs(retryAfterHeader, maxDelayMs);
  if (parsedRetryAfter !== null) {
    return { delayMs: parsedRetryAfter, source: 'Retry-After header' };
  }

  const exponential = Math.min(maxDelayMs, baseDelayMs * (2 ** retryIndex));
  const jitter = Math.floor(Math.random() * maxJitterMs);
  return {
    delayMs: Math.min(maxDelayMs, exponential + jitter),
    source: 'exponential-backoff+jitter',
  };
}

/**
 * Creates a standard AbortError compatible across browsers and Node runtimes.
 * @returns {Error}
 */
function createAbortError() {
  if (typeof DOMException === 'function') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

/**
 * Waits for `delayMs` milliseconds unless aborted by `signal`.
 * Cleans up both timer and event listener to avoid leaks.
 * @param {number} delayMs
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function sleepWithAbort(delayMs, signal) {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };

    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * Maps HTTP responses and Gemini error JSON into readable, non-technical messages.
 * @param {number} status
 * @param {string} rawBody
 * @returns {GeminiApiError}
 */
function mapHttpError(status, rawBody) {
  let apiMessage = '';
  let apiStatus = '';

  try {
    const parsed = JSON.parse(rawBody);
    apiMessage = parsed?.error?.message || '';
    apiStatus = parsed?.error?.status || '';
  } catch {
    apiMessage = '';
  }

  const lower = apiMessage.toLowerCase();

  if (status === 400) {
    if (lower.includes('api key') || lower.includes('api_key')) {
      return new GeminiApiError(
        'Your Gemini API key appears invalid. Double-check the key in Settings and try again.',
        { code: 'INVALID_KEY', status }
      );
    }
    if (lower.includes('model')) {
      return new GeminiApiError(
        'The selected model rejected this request. Try switching to a supported model in Settings.',
        { code: 'MODEL_ERROR', status }
      );
    }
    return new GeminiApiError(
      'Gemini could not process that request. Please shorten your message or start a new chat.',
      { code: 'BAD_REQUEST', status }
    );
  }

  if (status === 403 && apiStatus === 'FORBIDDEN') {
    return new GeminiApiError(
      'Request blocked by the Worker CORS policy. Add this site’s origin to ALLOWED_ORIGINS in wrangler.toml and redeploy.',
      { code: 'CORS_FORBIDDEN', status: 403 }
    );
  }

  if (status === 401 || status === 403 || apiStatus === 'PERMISSION_DENIED') {
    return new GeminiApiError(
      'Access was denied. Verify that CF_AIG_TOKEN and your Gemini provider credentials are active in Cloudflare.',
      { code: 'AUTH_ERROR', status }
    );
  }

  if (status === 413) {
    return new GeminiApiError(
      'This conversation payload is too large for the Worker limit. Start a new chat or shorten your message.',
      { code: 'PAYLOAD_TOO_LARGE', status: 413 }
    );
  }

  if (status === 404) {
    return new GeminiApiError(
      'The configured Gemini model was not found or is no longer available. Please select another model in Settings.',
      { code: 'MODEL_NOT_FOUND', status }
    );
  }

  if (status === 429 || apiStatus === 'RESOURCE_EXHAUSTED') {
    if (lower.includes('quota')) {
      return new GeminiApiError(
        'API quota exceeded for this key. Please check your Google AI Studio usage limits or try again later.',
        { code: 'QUOTA_EXCEEDED', status }
      );
    }
    return new GeminiApiError(
      'Rate limit reached. Please wait a few seconds before sending another message.',
      { code: 'RATE_LIMIT', status }
    );
  }

  if (status === 500 && apiStatus === 'MISCONFIGURED') {
    return new GeminiApiError(
      'Cloudflare Worker is missing CF_AIG_TOKEN or Gateway configuration. Set the secret with "npx wrangler secret put CF_AIG_TOKEN" and redeploy.',
      { code: 'MISCONFIGURED', status: 500 }
    );
  }

  if (status === 502 && apiStatus === 'BAD_GATEWAY') {
    return new GeminiApiError(
      'The Cloudflare Worker could not reach Cloudflare AI Gateway. Please try again shortly.',
      { code: 'BAD_GATEWAY', status: 502 }
    );
  }

  if (status === 503 || apiStatus === 'UNAVAILABLE') {
    return new GeminiApiError(
      'Google’s Gemini service is temporarily unavailable or overloaded (503). Please try again in a moment, or switch to another model in Settings.',
      { code: 'SERVICE_UNAVAILABLE', status: 503 }
    );
  }

  if (status === 504 || apiStatus === 'DEADLINE_EXCEEDED') {
    return new GeminiApiError(
      'Google’s Gemini service took too long to respond (504). Please try again in a moment.',
      { code: 'GATEWAY_TIMEOUT', status: 504 }
    );
  }

  if (status >= 500) {
    return new GeminiApiError(
      `Google’s Gemini service encountered a temporary server error (${status}). Please try again in a moment.`,
      { code: 'SERVER_ERROR', status }
    );
  }

  return new GeminiApiError(
    'Unable to reach Gemini right now. Please check your settings and try again.',
    { code: 'API_ERROR', status }
  );
}

/**
 * Extracts visible text parts from a Gemini response payload (skipping internal thought parts).
 * @param {object} payload
 * @returns {{ text: string, finishReason: string, blockReason: string }}
 */
function extractCandidateData(payload) {
  const blockReason = payload?.promptFeedback?.blockReason || '';
  const candidate = payload?.candidates?.[0];
  const finishReason = candidate?.finishReason || '';
  const parts = candidate?.content?.parts;
  const usage = payload?.usageMetadata || null;
  const modelVersion = typeof payload?.modelVersion === 'string' ? payload.modelVersion : null;

  let text = '';
  let hasThought = false;
  if (Array.isArray(parts)) {
    for (const part of parts) {
      if (part && part.thought) {
        hasThought = true;
      } else if (part && typeof part.text === 'string') {
        text += part.text;
      }
    }
  }

  return { text, finishReason, blockReason, hasThought, usage, modelVersion };
}

/**
 * Emits complete, uncollapsed latency diagnostics via console.table().
 * Never logs or references the API key.
 * @param {object} metrics
 */
function logPerformanceMetrics(metrics) {
  if (!APP_CONFIG.debugPerformance || typeof console === 'undefined') return;

  const round = (val) => (typeof val === 'number' && Number.isFinite(val) ? `${Math.round(val)} ms` : 'n/a');
  const arrivalSpread =
    metrics.firstChunkMs !== null && metrics.lastChunkMs !== null
      ? Math.round(metrics.lastChunkMs - metrics.firstChunkMs)
      : null;

  const table = {
    model: metrics.model,
    modelVersion: metrics.modelVersion || 'not returned',
    endpoint: metrics.endpoint,
    httpStatus: metrics.httpStatus ?? 'n/a',
    retryCount: metrics.retryCount,
    attemptStatuses: metrics.attemptStatuses.join(' → ') || 'n/a',
    contentType: metrics.contentType || 'n/a',
    thinkingConfigSent: metrics.thinkingConfigSent || 'none (model default)',
    maxOutputTokens: metrics.maxOutputTokens,
    timeToHeaders: round(metrics.headersArrivedMs),
    timeToFirstSseChunk: round(metrics.firstChunkMs),
    timeToFirstVisibleText: round(metrics.firstTextMs),
    totalGenerationTime: round(metrics.totalDurationMs),
    rawStreamReads: metrics.rawReadCount,
    streamedChunks: metrics.chunkCount,
    chunkArrivalSpread: arrivalSpread !== null ? `${arrivalSpread} ms` : 'n/a',
    thoughtChunks: metrics.thoughtChunks,
    thoughtTokens: metrics.thoughtTokens ?? 'not returned',
    outputTokens: metrics.outputTokens ?? 'not returned',
    inputTokens: metrics.inputTokens ?? 'not returned',
    hasUsageMetadata: metrics.hasUsageMetadata ? 'yes' : 'no',
    inputChars: metrics.inputChars,
    outputChars: metrics.outputChars,
    historyTurnsSent: metrics.historyTurns,
    likelyBottleneck: metrics.bottleneck,
  };

  console.log(`[Gemini Perf] Summary (${metrics.model} · ${round(metrics.totalDurationMs)})`);
  if (typeof console.table === 'function') {
    console.table(table);
  } else {
    console.log(table);
  }

  if (metrics.readTimestampsMs.length > 0) {
    console.log(
      '[Gemini Perf] SSE read arrival timestamps (ms since request start):',
      metrics.readTimestampsMs.map((t) => Math.round(t))
    );
  }
}

/**
 * Identifies the primary phase where latency occurred from measured timestamps.
 * @param {object} m
 * @returns {string}
 */
function diagnoseBottleneck(m) {
  if (m.httpStatus === 503) {
    return 'Google API 503 Service Unavailable (exhausted retries)';
  }
  if (m.retryCount > 0) {
    return 'Transient Google API 503 error(s) occurred before succeeding';
  }
  if (m.headersArrivedMs !== null && m.headersArrivedMs >= 3000) {
    return 'Pre-header delay (Google API queue, cold start, or network latency)';
  }
  if (m.firstTextMs !== null && m.headersArrivedMs !== null) {
    const postHeaderWait = m.firstTextMs - m.headersArrivedMs;
    if (postHeaderWait >= 3000) {
      return m.thoughtChunks > 0 || (m.thoughtTokens && m.thoughtTokens > 0)
        ? 'Model thinking before first visible text'
        : 'Server-side generation delay after headers arrived';
    }
  }
  if (m.totalDurationMs >= 5000 && m.firstTextMs !== null && m.totalDurationMs - m.firstTextMs >= 4000) {
    return 'Long token streaming duration (output length or API throughput)';
  }
  return 'Normal API latency';
}

/**
 * Converts a Gemini block/finish reason into a friendly message when no text was returned.
 * @param {string} reason
 * @returns {string}
 */
function describeBlockReason(reason) {
  switch (reason) {
    case 'SAFETY':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
      return 'Gemini could not generate a response for this prompt due to safety guidelines.';
    case 'RECITATION':
      return 'The response was stopped to avoid reproducing copyrighted or memorized text. Try rephrasing your prompt.';
    default:
      return 'Gemini returned an empty response. Please try rephrasing your message.';
  }
}

/**
 * Checks whether the configured Cloudflare Worker is reachable and configured (`GET /api/health`).
 * Never receives or exposes any token values.
 * @returns {Promise<{ ok: boolean, configuredUrl: boolean, gatewayConfigured: boolean, defaultModel: string, hasServerGeminiKey: boolean }>}
 */
export async function checkBackendHealth() {
  if (!isWorkerUrlConfigured()) {
    return {
      ok: false,
      configuredUrl: false,
      gatewayConfigured: false,
      defaultModel: APP_CONFIG.defaultModel,
      hasServerGeminiKey: false,
    };
  }

  const base = getWorkerBaseUrl();
  try {
    const response = await fetch(`${base}/api/health`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!response.ok) {
      return {
        ok: false,
        configuredUrl: true,
        gatewayConfigured: false,
        defaultModel: APP_CONFIG.defaultModel,
        hasServerGeminiKey: false,
      };
    }
    const data = await response.json().catch(() => null);
    return {
      ok: Boolean(data?.ok),
      configuredUrl: true,
      gatewayConfigured: Boolean(data?.gatewayConfigured),
      defaultModel: typeof data?.defaultModel === 'string' && data.defaultModel.trim()
        ? data.defaultModel.trim()
        : APP_CONFIG.defaultModel,
      hasServerGeminiKey: Boolean(data?.hasServerGeminiKey),
    };
  } catch {
    return {
      ok: false,
      configuredUrl: true,
      gatewayConfigured: false,
      defaultModel: APP_CONFIG.defaultModel,
      hasServerGeminiKey: false,
    };
  }
}

/**
 * Tests connectivity to the Cloudflare Worker using `GET /api/health`.
 * Does not send credentials or consume Gemini generation quota.
 * @returns {Promise<{ ok: boolean, gatewayConfigured: boolean, defaultModel: string }>}
 */
export async function testWorkerConnection() {
  if (!isWorkerUrlConfigured()) {
    throw new GeminiApiError(
      'Worker URL is not configured yet. Update workerBaseUrl in js/config.js with your deployed Cloudflare Worker URL.',
      { code: 'WORKER_NOT_CONFIGURED' }
    );
  }

  const base = getWorkerBaseUrl();
  let response;
  try {
    response = await fetch(`${base}/api/health`, {
      method: 'GET',
      cache: 'no-store',
    });
  } catch {
    throw new GeminiApiError(
      'Cannot reach the Cloudflare Worker. Check workerBaseUrl in js/config.js, your deployment status, and ALLOWED_ORIGINS.',
      { code: 'NETWORK_ERROR' }
    );
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw mapHttpError(response.status, body);
  }

  const data = await response.json().catch(() => null);
  if (!data?.ok) {
    throw new GeminiApiError('Worker health endpoint returned an unexpected response.', {
      code: 'INVALID_RESPONSE',
    });
  }
  if (!data.gatewayConfigured) {
    throw new GeminiApiError(
      'Worker is reachable, but CF_AIG_TOKEN secret or Gateway variables are missing in Cloudflare.',
      { code: 'MISCONFIGURED', status: 500 }
    );
  }

  return {
    ok: true,
    gatewayConfigured: true,
    defaultModel: data.defaultModel || APP_CONFIG.defaultModel,
  };
}

/**
 * Sends a multi-turn conversation to the Cloudflare Worker (`POST /api/chat`),
 * which proxies it through Cloudflare AI Gateway and streams back SSE.
 *
 * @param {object} params
 * @param {string} [params.apiKey] - Optional Google AI Studio key (only needed without Gateway BYOK).
 * @param {string} params.model - Gemini model identifier.
 * @param {Array<{role: string, content: string, isError?: boolean}>} params.messages - Conversation history.
 * @param {string} [params.systemInstruction] - Optional system instruction.
 * @param {AbortSignal} [params.signal] - AbortSignal for stopping generation.
 * @param {(partialText: string, delta: string, meta?: { isFirstText: boolean }) => void} [params.onChunk]
 * @returns {Promise<{ text: string, finishReason: string, metrics: object }>}
 */
export async function streamGeminiResponse({
  apiKey = '',
  model,
  messages,
  systemInstruction = '',
  signal,
  onChunk,
}) {
  if (!isWorkerUrlConfigured()) {
    throw new GeminiApiError(
      'Worker URL is not configured yet. Set workerBaseUrl in js/config.js to your deployed Cloudflare Worker URL.',
      { code: 'WORKER_NOT_CONFIGURED' }
    );
  }

  const trimmedKey = String(apiKey || '').trim();
  const modelId = normalizeModelId(model);
  const contents = buildContents(messages);

  if (contents.length === 0) {
    throw new GeminiApiError(
      'Please enter a message before sending.',
      { code: 'EMPTY_PROMPT' }
    );
  }

  const generationConfig = { ...APP_CONFIG.generationConfig };
  const thinkingLevel = APP_CONFIG.modelThinkingLevel?.[modelId] || null;
  if (thinkingLevel) {
    generationConfig.thinkingConfig = { thinkingLevel };
  }

  const requestBody = {
    model: modelId,
    contents,
    generationConfig,
  };

  const trimmedSystem = String(systemInstruction || '').trim();
  if (trimmedSystem) {
    requestBody.systemInstruction = {
      parts: [{ text: trimmedSystem }],
    };
  }

  const inputChars =
    trimmedSystem.length +
    contents.reduce(
      (sum, entry) => sum + entry.parts.reduce((pSum, part) => pSum + (part.text?.length || 0), 0),
      0
    );

  const now = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
  const endpointPath = '/api/chat';
  const streamUrl = `${getWorkerBaseUrl()}${endpointPath}`;

  const requestHeaders = {
    'Content-Type': 'application/json',
  };
  if (trimmedKey) {
    requestHeaders['x-goog-api-key'] = trimmedKey;
  }

  const thinkingConfigSent = generationConfig.thinkingConfig
    ? JSON.stringify(generationConfig.thinkingConfig)
    : null;

  const metrics = {
    model: modelId,
    modelVersion: null,
    endpoint: endpointPath,
    httpStatus: null,
    retryCount: 0,
    attemptStatuses: [],
    contentType: null,
    thinkingLevel,
    thinkingConfigSent,
    maxOutputTokens: generationConfig.maxOutputTokens,
    historyTurns: contents.length,
    inputChars,
    outputChars: 0,
    requestStartMs: now(),
    headersArrivedMs: null,
    firstChunkMs: null,
    lastChunkMs: null,
    firstTextMs: null,
    totalDurationMs: 0,
    rawReadCount: 0,
    readTimestampsMs: [],
    chunkCount: 0,
    thoughtChunks: 0,
    hasUsageMetadata: false,
    inputTokens: null,
    thoughtTokens: null,
    outputTokens: null,
    bottleneck: '',
  };

  if (APP_CONFIG.debugPerformance && typeof console !== 'undefined') {
    // Safe outgoing payload preview (never includes headers or API key)
    console.log('[Gemini Perf] Sending request', {
      endpoint: endpointPath,
      generationConfig: requestBody.generationConfig,
      hasSystemInstruction: Boolean(requestBody.systemInstruction),
      historyTurnsSent: contents.length,
      inputChars,
    });
  }

  const finalizeMetrics = () => {
    metrics.totalDurationMs = now() - metrics.requestStartMs;
    metrics.bottleneck = diagnoseBottleneck(metrics);
    logPerformanceMetrics(metrics);
    return metrics;
  };

  const maxRetries = APP_CONFIG.retryConfig?.maxRetries ?? 2;
  let response = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (signal?.aborted) {
      finalizeMetrics();
      throw createAbortError();
    }

    try {
      response = await fetch(streamUrl, {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify(requestBody),
        signal,
      });
    } catch (err) {
      finalizeMetrics();
      if (err && err.name === 'AbortError') {
        throw err;
      }
      throw new GeminiApiError(
        'Cannot reach the Cloudflare Worker (/api/chat). Verify workerBaseUrl in js/config.js and CORS ALLOWED_ORIGINS.',
        { code: 'NETWORK_ERROR' }
      );
    }

    metrics.headersArrivedMs = now() - metrics.requestStartMs;
    metrics.httpStatus = response.status;
    metrics.attemptStatuses.push(response.status);
    metrics.contentType = (response.headers?.get?.('content-type') || '').toLowerCase();

    if (APP_CONFIG.debugPerformance && typeof console !== 'undefined') {
      console.log(
        `[Gemini Perf] Attempt ${attempt + 1}/${maxRetries + 1} HTTP ${response.status} headers arrived at ${Math.round(metrics.headersArrivedMs)} ms (content-type: ${metrics.contentType || 'n/a'})`
      );
    }

    // Retry ONLY on HTTP 503 Service Unavailable (never retry auth, 4xx, quota, or other errors)
    if (response.status === 503 && attempt < maxRetries) {
      // Discard body to free the underlying connection before retrying
      await response.text().catch(() => '');
      const retryAfterHeader = response.headers?.get?.('retry-after') || null;
      const { delayMs, source } = computeRetryDelay(attempt, retryAfterHeader);
      metrics.retryCount += 1;

      if (APP_CONFIG.debugPerformance && typeof console !== 'undefined') {
        console.warn(
          `[Gemini Retry] HTTP 503 Service Unavailable. Retrying (${metrics.retryCount}/${maxRetries}) in ${delayMs} ms (${source}).`
        );
      }

      try {
        await sleepWithAbort(delayMs, signal);
      } catch (abortErr) {
        finalizeMetrics();
        throw abortErr;
      }
      continue;
    }

    break;
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    finalizeMetrics();
    throw mapHttpError(response.status, errorText);
  }

  // Handle non-SSE JSON responses (e.g., proxy/gateway JSON errors or non-streaming payloads)
  const contentType = metrics.contentType;
  const useJsonFallback =
    !response.body ||
    typeof response.body.getReader !== 'function' ||
    (contentType.includes('application/json') && !contentType.includes('text/event-stream'));

  if (useJsonFallback) {
    const rawText = await response.text().catch(() => '');
    const arrived = now() - metrics.requestStartMs;
    metrics.firstChunkMs = arrived;
    metrics.lastChunkMs = arrived;
    metrics.rawReadCount = 1;
    metrics.readTimestampsMs.push(arrived);
    let raw = null;
    try {
      raw = rawText ? JSON.parse(rawText) : null;
    } catch {
      raw = null;
    }
    if (!raw) {
      finalizeMetrics();
      throw new GeminiApiError('Received an unreadable response from Gemini.', { code: 'INVALID_RESPONSE' });
    }
    if (raw?.error) {
      finalizeMetrics();
      throw mapHttpError(raw.error.code || 500, JSON.stringify(raw));
    }
    const data = extractCandidateData(raw);
    if (data.modelVersion) metrics.modelVersion = data.modelVersion;
    if (data.usage) {
      metrics.hasUsageMetadata = true;
      metrics.inputTokens = data.usage.promptTokenCount ?? null;
      metrics.thoughtTokens = data.usage.thoughtsTokenCount ?? null;
      metrics.outputTokens = data.usage.candidatesTokenCount ?? null;
    }
    if (!data.text) {
      finalizeMetrics();
      throw new GeminiApiError(describeBlockReason(data.blockReason || data.finishReason), { code: 'EMPTY_RESPONSE' });
    }
    metrics.chunkCount = 1;
    metrics.firstTextMs = now() - metrics.requestStartMs;
    metrics.outputChars = data.text.length;
    if (onChunk) onChunk(data.text, data.text, { isFirstText: true });
    finalizeMetrics();
    return { text: data.text, finishReason: data.finishReason, metrics };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';
  let finishReason = '';
  let blockReason = '';

  const processLine = (line) => {
    const trimmedLine = line.trim();
    if (!trimmedLine || !trimmedLine.startsWith('data:')) return;

    const jsonText = trimmedLine.slice(5).trim();
    if (!jsonText || jsonText === '[DONE]') return;

    metrics.chunkCount += 1;

    let payload;
    try {
      payload = JSON.parse(jsonText);
    } catch {
      throw new GeminiApiError(
        'Received an invalid response stream from Gemini. Please try again.',
        { code: 'INVALID_RESPONSE' }
      );
    }

    if (payload?.error) {
      throw mapHttpError(payload.error.code || 500, JSON.stringify(payload));
    }

    const extracted = extractCandidateData(payload);
    if (extracted.blockReason) blockReason = extracted.blockReason;
    if (extracted.finishReason) finishReason = extracted.finishReason;
    if (extracted.modelVersion) metrics.modelVersion = extracted.modelVersion;
    if (extracted.hasThought) metrics.thoughtChunks += 1;
    if (extracted.usage) {
      metrics.hasUsageMetadata = true;
      metrics.inputTokens = extracted.usage.promptTokenCount ?? metrics.inputTokens;
      metrics.thoughtTokens = extracted.usage.thoughtsTokenCount ?? metrics.thoughtTokens;
      metrics.outputTokens = extracted.usage.candidatesTokenCount ?? metrics.outputTokens;
    }

    if (extracted.text) {
      const isFirstText = metrics.firstTextMs === null;
      if (isFirstText) {
        metrics.firstTextMs = now() - metrics.requestStartMs;
      }
      fullText += extracted.text;
      metrics.outputChars = fullText.length;
      if (onChunk) {
        onChunk(fullText, extracted.text, { isFirstText });
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      const readElapsed = now() - metrics.requestStartMs;
      metrics.rawReadCount += 1;
      if (metrics.firstChunkMs === null) {
        metrics.firstChunkMs = readElapsed;
      }
      metrics.lastChunkMs = readElapsed;
      if (metrics.readTimestampsMs.length < 20) {
        metrics.readTimestampsMs.push(readElapsed);
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        processLine(line);
      }
    }

    // Flush any remaining decoded bytes and trailing line
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        processLine(line);
      }
    }
  } catch (err) {
    finalizeMetrics();
    if (err && err.name === 'AbortError') {
      throw err;
    }
    if (err instanceof GeminiApiError) {
      throw err;
    }
    throw new GeminiApiError(
      'The connection was interrupted while receiving the response. Please try again.',
      { code: 'STREAM_INTERRUPTED' }
    );
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Lock may already be released after abort
    }
  }

  finalizeMetrics();

  if (!fullText.trim()) {
    throw new GeminiApiError(describeBlockReason(blockReason || finishReason), {
      code: 'EMPTY_RESPONSE',
    });
  }

  return { text: fullText, finishReason, metrics };
}

