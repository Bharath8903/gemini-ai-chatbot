/**
 * Application configuration and constants for Gemini AI Chatbot.
 * Strictly client-side configuration — never place API keys in this file.
 */

export const APP_CONFIG = Object.freeze({
  name: 'Gemini AI Chatbot',
  version: '2.0.0',

  // Deployed Cloudflare Worker API base URL (no trailing slash).
  // Replace with your deployed Worker URL after running `npx wrangler deploy`:
  //   e.g. 'https://gemini-ai-chatbot-worker.your-subdomain.workers.dev'
  // For local Worker testing with `npx wrangler dev`, use: 'http://127.0.0.1:8787'
  workerBaseUrl: 'https://gemini-ai-chatbot-worker.bharath8903.workers.dev',

  // Default Gemini model (configurable in Settings)
  defaultModel: 'gemini-3.5-flash-lite',

  // Curated model choices shown in Settings
  models: Object.freeze([
    Object.freeze({
      id: 'gemini-3.5-flash-lite',
      label: 'Gemini 3.5 Flash-Lite (Recommended · Gateway Default)',
    }),
    Object.freeze({
      id: 'gemini-3.6-flash',
      label: 'Gemini 3.6 Flash (Balanced)',
    }),
    Object.freeze({
      id: 'gemini-3.8-flash',
      label: 'Gemini 3.8 Flash (Capable)',
    }),
    Object.freeze({
      id: 'gemini-3.1-pro-preview',
      label: 'Gemini 3.1 Pro Preview (Complex Reasoning)',
    }),
    Object.freeze({
      id: 'custom',
      label: 'Custom Model ID…',
    }),
  ]),

  // Generation parameters sent to the Gemini API
  generationConfig: Object.freeze({
    temperature: 0.7,
    topP: 0.95,
    // Set to 512 for initial latency diagnostics; increase once response times are verified
    maxOutputTokens: 512,
  }),

  // Lowest supported thinking level per model to minimize Time-to-First-Token (TTFT).
  // Models not listed here omit thinkingConfig to avoid unsupported-parameter 400 errors.
  // Note: gemini-3.8-flash does NOT support 'minimal'; 'low' is its fastest supported level.
  modelThinkingLevel: Object.freeze({
    'gemini-3.8-flash': 'low',
    'gemini-3.6-flash': 'minimal',
    'gemini-3.5-flash-lite': 'minimal',
    'gemini-3.1-pro-preview': 'low',
  }),

  // Retry settings for transient HTTP 503 Service Unavailable responses only.
  // Auth errors, invalid requests, and quota errors are never retried automatically.
  retryConfig: Object.freeze({
    maxRetries: 2,
    baseDelayMs: 1000,
    maxDelayMs: 15000,
    maxJitterMs: 400,
  }),

  // Log performance.now() latency breakdowns to the browser console (never logs API keys)
  debugPerformance: true,

  // Limits
  maxInputLength: 12000,
  maxSystemInstructionLength: 2000,
  maxHistoryMessages: 20,
  maxHistoryChars: 16000,
  maxTitleLength: 52,

  // LocalStorage keys (browser-only persistence for local development)
  storageKeys: Object.freeze({
    apiKey: 'gemini_chat_api_key',
    conversations: 'gemini_chat_conversations_v1',
    activeConversationId: 'gemini_chat_active_id',
    theme: 'gemini_chat_theme',
    model: 'gemini_chat_model',
    systemInstruction: 'gemini_chat_system_instruction',
    sidebarCollapsed: 'gemini_chat_sidebar_collapsed',
  }),

  // Default welcome screen prompt cards
  examplePrompts: Object.freeze([
    Object.freeze({
      icon: 'code',
      title: 'Debug & refactor code',
      prompt: 'Explain the difference between debounce and throttle in JavaScript, and write clean ES6+ examples for both.',
    }),
    Object.freeze({
      icon: 'spark',
      title: 'Brainstorm product ideas',
      prompt: 'Give me 5 practical weekend web app ideas that only require HTML, CSS, and Vanilla JavaScript.',
    }),
    Object.freeze({
      icon: 'write',
      title: 'Summarize & structure notes',
      prompt: 'Create a clear, structured 4-week study roadmap for mastering modern CSS Grid, Flexbox, and responsive design.',
    }),
    Object.freeze({
      icon: 'compass',
      title: 'Explain a complex topic',
      prompt: 'Explain how HTTPS and TLS handshakes keep browser communication secure, using a simple analogy and a step-by-step list.',
    }),
  ]),
});

