/**
 * Cloudflare Worker backend proxy for Gemini AI Chatbot.
 * Routes streaming Gemini chat requests through Cloudflare AI Gateway using
 * the server-side CF_AIG_TOKEN secret binding. Zero secrets are ever returned.
 *
 * Architecture:
 *   GitHub Pages (HTML/CSS/JS) -> Cloudflare Worker -> Cloudflare AI Gateway -> Google AI Studio
 */

const MODEL_ID_REGEX = /^[a-zA-Z0-9._-]+$/;
const MAX_REQUEST_BYTES = 256 * 1024; // 256 KB request body limit
const MAX_HISTORY_ITEMS = 40;
const MAX_PART_CHARS = 16000;

/**
 * Parses comma-separated ALLOWED_ORIGINS into a normalized Set.
 * @param {string | undefined} raw
 * @returns {Set<string>}
 */
function parseAllowedOrigins(raw) {
  const origins = new Set();
  if (!raw || typeof raw !== 'string') return origins;
  for (const item of raw.split(',')) {
    const cleaned = item.trim().replace(/\/+$/, '');
    if (cleaned && cleaned !== '*') {
      origins.add(cleaned);
    }
  }
  return origins;
}

/**
 * Returns CORS headers only when the request Origin is explicitly allowlisted.
 * @param {string | null} origin
 * @param {Set<string>} allowedOrigins
 * @returns {Record<string, string>}
 */
function getCorsHeaders(origin, allowedOrigins) {
  const headers = { Vary: 'Origin' };
  if (origin && allowedOrigins.has(origin.replace(/\/+$/, ''))) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, x-goog-api-key';
    headers['Access-Control-Expose-Headers'] = 'Retry-After';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

/**
 * Returns a JSON Response with consistent security and CORS headers.
 * @param {unknown} payload
 * @param {number} status
 * @param {Record<string, string>} [extraHeaders]
 * @returns {Response}
 */
function jsonResponse(payload, status, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

/**
 * Builds the Cloudflare AI Gateway provider base URL from Worker env vars.
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
function getGatewayProviderBase(env) {
  const accountId = String(env.CF_ACCOUNT_ID || '').trim();
  const gatewayName = String(env.CF_GATEWAY_NAME || 'gemini-chatbot').trim();
  const provider = String(env.CF_PROVIDER || 'google-ai-studio').trim();
  if (!accountId || !gatewayName || !provider) {
    return '';
  }
  return `https://gateway.ai.cloudflare.com/v1/${encodeURIComponent(accountId)}/${encodeURIComponent(gatewayName)}/${encodeURIComponent(provider)}/v1`;
}

/**
 * Validates and normalizes a model ID before placing it into the upstream URL.
 * @param {unknown} rawModel
 * @param {string} fallbackModel
 * @returns {string | null}
 */
function normalizeModelId(rawModel, fallbackModel) {
  const cleaned = String(rawModel || fallbackModel)
    .trim()
    .replace(/^models\//, '');
  return MODEL_ID_REGEX.test(cleaned) ? cleaned : null;
}

/**
 * Builds upstream headers for Cloudflare AI Gateway without exposing CF_AIG_TOKEN.
 * @param {Record<string, string | undefined>} env
 * @param {string | null} optionalGoogleKey
 * @returns {Record<string, string>}
 */
function buildUpstreamHeaders(env, optionalGoogleKey) {
  const headers = {
    'Content-Type': 'application/json',
    'cf-aig-authorization': `Bearer ${String(env.CF_AIG_TOKEN || '').trim()}`,
  };

  // Prefer Worker secret GEMINI_API_KEY when set; otherwise allow optional BYOK header
  const workerGoogleKey = String(env.GEMINI_API_KEY || '').trim();
  const googleKey = workerGoogleKey || (optionalGoogleKey ? optionalGoogleKey.trim() : '');
  if (googleKey) {
    headers['x-goog-api-key'] = googleKey;
  }

  return headers;
}

/**
 * Reads a request body safely while enforcing a strict byte size limit.
 * @param {Request} request
 * @param {number} maxBytes
 * @returns {Promise<{ ok: true, text: string } | { ok: false, status: number, message: string }>}
 */
async function readBodyWithLimit(request, maxBytes) {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, message: 'Request payload is too large.' };
    }
  }

  if (!request.body) {
    return { ok: false, status: 400, message: 'Request body is required.' };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let received = 0;
  let text = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, message: 'Request payload is too large.' };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, text };
  } catch {
    return { ok: false, status: 400, message: 'Could not read request body.' };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Lock may already be released
    }
  }
}

/**
 * Validates and sanitizes the incoming Gemini `contents` array.
 * @param {unknown} rawContents
 * @returns {Array<{ role: 'user' | 'model', parts: Array<{ text: string }> }> | null}
 */
function sanitizeContents(rawContents) {
  if (!Array.isArray(rawContents) || rawContents.length === 0) return null;
  if (rawContents.length > MAX_HISTORY_ITEMS) return null;

  const sanitized = [];
  for (const entry of rawContents) {
    if (!entry || typeof entry !== 'object') return null;
    const role = entry.role === 'model' || entry.role === 'assistant'
      ? 'model'
      : entry.role === 'user'
        ? 'user'
        : null;
    if (!role || !Array.isArray(entry.parts) || entry.parts.length === 0) return null;

    const parts = [];
    for (const part of entry.parts) {
      if (!part || typeof part.text !== 'string') return null;
      if (part.text.length > MAX_PART_CHARS) return null;
      if (part.text.length > 0) {
        parts.push({ text: part.text });
      }
    }
    if (parts.length === 0) return null;
    sanitized.push({ role, parts });
  }

  return sanitized.length > 0 ? sanitized : null;
}

/**
 * Sanitizes generationConfig to allow only safe expected Gemini REST fields.
 * @param {unknown} rawConfig
 * @returns {Record<string, unknown> | undefined}
 */
function sanitizeGenerationConfig(rawConfig) {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return undefined;
  }

  const out = {};
  if (typeof rawConfig.maxOutputTokens === 'number' && Number.isFinite(rawConfig.maxOutputTokens)) {
    out.maxOutputTokens = Math.min(Math.max(1, Math.floor(rawConfig.maxOutputTokens)), 8192);
  }
  if (typeof rawConfig.temperature === 'number' && Number.isFinite(rawConfig.temperature)) {
    out.temperature = Math.min(Math.max(0, rawConfig.temperature), 2);
  }
  if (typeof rawConfig.topP === 'number' && Number.isFinite(rawConfig.topP)) {
    out.topP = Math.min(Math.max(0, rawConfig.topP), 1);
  }
  if (rawConfig.thinkingConfig && typeof rawConfig.thinkingConfig === 'object' && !Array.isArray(rawConfig.thinkingConfig)) {
    const level = rawConfig.thinkingConfig.thinkingLevel;
    if (typeof level === 'string' && ['minimal', 'low', 'medium', 'high'].includes(level)) {
      out.thinkingConfig = { thinkingLevel: level };
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Handles GET /api/health without exposing credentials or sensitive identifiers.
 */
function handleHealth(env, corsHeaders) {
  const gatewayBase = getGatewayProviderBase(env);
  const tokenConfigured = Boolean(String(env.CF_AIG_TOKEN || '').trim());
  const defaultModel = String(env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();

  return jsonResponse(
    {
      ok: true,
      gatewayConfigured: Boolean(tokenConfigured && gatewayBase),
      defaultModel,
      provider: String(env.CF_PROVIDER || 'google-ai-studio').trim(),
      hasServerGeminiKey: Boolean(String(env.GEMINI_API_KEY || '').trim()),
    },
    200,
    corsHeaders
  );
}

/**
 * Handles POST /api/chat by proxying streaming SSE responses from Cloudflare AI Gateway.
 */
async function handleChat(request, env, corsHeaders) {
  const cfToken = String(env.CF_AIG_TOKEN || '').trim();
  const gatewayBase = getGatewayProviderBase(env);
  if (!cfToken || !gatewayBase) {
    return jsonResponse(
      {
        error: {
          code: 500,
          status: 'MISCONFIGURED',
          message: 'Worker is missing required Cloudflare AI Gateway configuration or CF_AIG_TOKEN secret.',
        },
      },
      500,
      corsHeaders
    );
  }

  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return jsonResponse(
      {
        error: {
          code: 415,
          status: 'UNSUPPORTED_MEDIA_TYPE',
          message: 'Content-Type must be application/json.',
        },
      },
      415,
      corsHeaders
    );
  }

  const rawBody = await readBodyWithLimit(request, MAX_REQUEST_BYTES);
  if (!rawBody.ok) {
    return jsonResponse(
      {
        error: {
          code: rawBody.status,
          status: rawBody.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_ARGUMENT',
          message: rawBody.message,
        },
      },
      rawBody.status,
      corsHeaders
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody.text);
  } catch {
    return jsonResponse(
      {
        error: {
          code: 400,
          status: 'INVALID_ARGUMENT',
          message: 'Malformed JSON request body.',
        },
      },
      400,
      corsHeaders
    );
  }

  const defaultModel = String(env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const modelId = normalizeModelId(parsed?.model, defaultModel);
  if (!modelId) {
    return jsonResponse(
      {
        error: {
          code: 400,
          status: 'INVALID_ARGUMENT',
          message: 'Invalid model ID supplied.',
        },
      },
      400,
      corsHeaders
    );
  }

  const contents = sanitizeContents(parsed?.contents);
  if (!contents) {
    return jsonResponse(
      {
        error: {
          code: 400,
          status: 'INVALID_ARGUMENT',
          message: 'Request must include a valid non-empty contents array.',
        },
      },
      400,
      corsHeaders
    );
  }

  const upstreamPayload = { contents };
  const generationConfig = sanitizeGenerationConfig(parsed?.generationConfig);
  if (generationConfig) {
    upstreamPayload.generationConfig = generationConfig;
  }

  if (parsed?.systemInstruction?.parts && Array.isArray(parsed.systemInstruction.parts)) {
    const sysText = parsed.systemInstruction.parts
      .filter((p) => p && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n')
      .trim()
      .slice(0, 4000);
    if (sysText) {
      upstreamPayload.systemInstruction = { parts: [{ text: sysText }] };
    }
  }

  const upstreamUrl = `${gatewayBase}/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;
  const optionalGoogleKey = request.headers.get('x-goog-api-key');

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      method: 'POST',
      headers: buildUpstreamHeaders(env, optionalGoogleKey),
      body: JSON.stringify(upstreamPayload),
      // Propagate client disconnect / Stop cancellation directly to upstream fetch
      signal: request.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return new Response(null, { status: 499, headers: corsHeaders });
    }
    return jsonResponse(
      {
        error: {
          code: 502,
          status: 'BAD_GATEWAY',
          message: 'Could not reach Cloudflare AI Gateway. Please try again shortly.',
        },
      },
      502,
      corsHeaders
    );
  }

  const responseHeaders = new Headers(corsHeaders);
  responseHeaders.set('X-Content-Type-Options', 'nosniff');

  const retryAfter = upstream.headers.get('retry-after');
  if (retryAfter) {
    responseHeaders.set('Retry-After', retryAfter);
  }

  if (!upstream.ok) {
    const errorText = await upstream.text().catch(() => '');
    responseHeaders.set(
      'Content-Type',
      upstream.headers.get('content-type') || 'application/json; charset=utf-8'
    );
    responseHeaders.set('Cache-Control', 'no-store');
    return new Response(
      errorText || JSON.stringify({ error: { code: upstream.status, message: 'Upstream gateway error.' } }),
      { status: upstream.status, headers: responseHeaders }
    );
  }

  // Stream SSE body straight through without buffering
  responseHeaders.set(
    'Content-Type',
    upstream.headers.get('content-type') || 'text/event-stream; charset=utf-8'
  );
  responseHeaders.set('Cache-Control', 'no-cache, no-transform');
  responseHeaders.set('X-Accel-Buffering', 'no');

  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    const corsHeaders = getCorsHeaders(origin, allowedOrigins);
    const originAllowed = !origin || allowedOrigins.has(origin.replace(/\/+$/, ''));

    // Handle CORS preflight requests
    if (request.method === 'OPTIONS') {
      if (!originAllowed) {
        return new Response(null, { status: 403, headers: { Vary: 'Origin' } });
      }
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // Reject browser requests from origins not in ALLOWED_ORIGINS
    if (!originAllowed) {
      return jsonResponse(
        {
          error: {
            code: 403,
            status: 'FORBIDDEN',
            message: 'Origin is not allowed by CORS policy.',
          },
        },
        403,
        { Vary: 'Origin' }
      );
    }

    if (url.pathname === '/api/health') {
      if (request.method !== 'GET') {
        return jsonResponse(
          { error: { code: 405, status: 'METHOD_NOT_ALLOWED', message: 'Use GET for /api/health.' } },
          405,
          { ...corsHeaders, Allow: 'GET, OPTIONS' }
        );
      }
      return handleHealth(env, corsHeaders);
    }

    if (url.pathname === '/api/chat') {
      if (request.method !== 'POST') {
        return jsonResponse(
          { error: { code: 405, status: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/chat.' } },
          405,
          { ...corsHeaders, Allow: 'POST, OPTIONS' }
        );
      }
      return handleChat(request, env, corsHeaders);
    }

    return jsonResponse(
      { error: { code: 404, status: 'NOT_FOUND', message: 'Endpoint not found.' } },
      404,
      corsHeaders
    );
  },
};

