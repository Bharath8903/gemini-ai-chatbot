/**
 * Conversation & preference state manager backed by browser LocalStorage.
 * Handles multiple independent conversations, message history, search filtering,
 * date grouping, and safe storage error recovery.
 */

import { APP_CONFIG } from './config.js';

/**
 * Generates a unique identifier without external dependencies.
 * @param {string} prefix
 * @returns {string}
 */
function createId(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Derives a concise, readable conversation title from the first user prompt.
 * @param {string} text
 * @returns {string}
 */
function deriveTitle(text) {
  const collapsed = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!collapsed) return 'New Chat';
  if (collapsed.length <= APP_CONFIG.maxTitleLength) return collapsed;

  const sliced = collapsed.slice(0, APP_CONFIG.maxTitleLength);
  const lastSpace = sliced.lastIndexOf(' ');
  const cleanCut = lastSpace > 24 ? sliced.slice(0, lastSpace) : sliced;
  return `${cleanCut.trim()}…`;
}

/**
 * Safely reads a string value from LocalStorage.
 * @param {string} key
 * @param {string} fallback
 * @returns {string}
 */
function safeRead(key, fallback = '') {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

/**
 * Safely writes a string value to LocalStorage.
 * @param {string} key
 * @param {string} value
 * @returns {boolean}
 */
function safeWrite(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely removes a key from LocalStorage.
 * @param {string} key
 */
function safeRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage access errors (e.g., private browsing restrictions)
  }
}

/**
 * Validates and normalizes parsed conversation arrays from LocalStorage.
 * @param {unknown} raw
 * @returns {Array<object>}
 */
function normalizeConversations(raw) {
  if (!Array.isArray(raw)) return [];

  const seenIds = new Set();

  return raw
    .filter((item) => item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim().length > 0)
    .map((item) => {
      const now = Date.now();
      let safeId = item.id.trim();
      if (seenIds.has(safeId)) {
        safeId = createId('conv');
      }
      seenIds.add(safeId);

      const validTime = (val) => (typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : now);
      const seenMsgIds = new Set();

      const messages = Array.isArray(item.messages)
        ? item.messages
            .filter(
              (m) =>
                m &&
                typeof m === 'object' &&
                (m.role === 'user' || m.role === 'assistant') &&
                typeof m.content === 'string'
            )
            .map((m) => {
              let msgId = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : createId('msg');
              if (seenMsgIds.has(msgId)) {
                msgId = createId('msg');
              }
              seenMsgIds.add(msgId);
              return {
                id: msgId,
                role: m.role,
                content: m.content,
                timestamp: validTime(m.timestamp),
                isError: Boolean(m.isError),
              };
            })
        : [];

      return {
        id: safeId,
        title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'New Chat',
        createdAt: validTime(item.createdAt),
        updatedAt: validTime(item.updatedAt),
        messages,
      };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export class ChatStore {
  constructor() {
    this.conversations = [];
    this.activeId = null;
    this.storageWarning = false;
    this.load();
  }

  /**
   * Loads saved conversations and active conversation ID from LocalStorage.
   */
  load() {
    const raw = safeRead(APP_CONFIG.storageKeys.conversations, '');
    if (raw) {
      try {
        this.conversations = normalizeConversations(JSON.parse(raw));
      } catch {
        this.conversations = [];
      }
    } else {
      this.conversations = [];
    }

    const savedActiveId = safeRead(APP_CONFIG.storageKeys.activeConversationId, '');
    const exists = this.conversations.some((c) => c.id === savedActiveId);

    if (exists) {
      this.activeId = savedActiveId;
    } else if (this.conversations.length > 0) {
      this.activeId = this.conversations[0].id;
    } else {
      this.createConversation({ persist: false });
    }
  }

  /**
   * Persists conversations and active ID to LocalStorage.
   * @returns {boolean} True when saved successfully.
   */
  save() {
    const okList = safeWrite(
      APP_CONFIG.storageKeys.conversations,
      JSON.stringify(this.conversations)
    );
    const okId = this.activeId
      ? safeWrite(APP_CONFIG.storageKeys.activeConversationId, this.activeId)
      : true;
    this.storageWarning = !(okList && okId);
    return !this.storageWarning;
  }

  /**
   * Creates a new empty conversation and marks it active.
   * @param {object} [options]
   * @param {boolean} [options.persist=true]
   * @returns {object}
   */
  createConversation({ persist = true } = {}) {
    const now = Date.now();
    const conversation = {
      id: createId('conv'),
      title: 'New Chat',
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    this.conversations.unshift(conversation);
    this.activeId = conversation.id;
    if (persist) this.save();
    return conversation;
  }

  /**
   * Returns the currently active conversation (creates one if missing).
   * @returns {object}
   */
  getActiveConversation() {
    let conv = this.conversations.find((c) => c.id === this.activeId);
    if (!conv) {
      conv = this.createConversation({ persist: false });
    }
    return conv;
  }

  /**
   * Returns a conversation by ID.
   * @param {string} id
   * @returns {object | null}
   */
  getConversation(id) {
    return this.conversations.find((c) => c.id === id) || null;
  }

  /**
   * Switches the active conversation.
   * @param {string} id
   * @returns {object | null}
   */
  setActiveConversation(id) {
    const target = this.getConversation(id);
    if (!target) return null;
    this.activeId = target.id;
    safeWrite(APP_CONFIG.storageKeys.activeConversationId, this.activeId);
    return target;
  }

  /**
   * Adds a message to a conversation, updating its title & sort order.
   * @param {string} conversationId
   * @param {{ role: 'user' | 'assistant', content: string, isError?: boolean }} msg
   * @returns {object | null}
   */
  addMessage(conversationId, { role, content, isError = false }) {
    const conv = this.getConversation(conversationId);
    if (!conv) return null;

    const message = {
      id: createId('msg'),
      role,
      content: String(content ?? ''),
      timestamp: Date.now(),
      isError: Boolean(isError),
    };

    conv.messages.push(message);
    conv.updatedAt = message.timestamp;

    if (role === 'user' && conv.title === 'New Chat') {
      conv.title = deriveTitle(content);
    }

    // Move recently updated conversation to the top
    this.conversations.sort((a, b) => b.updatedAt - a.updatedAt);
    this.save();
    return message;
  }

  /**
   * Updates an existing message's content or error state.
   * @param {string} conversationId
   * @param {string} messageId
   * @param {{ content?: string, isError?: boolean }} updates
   * @returns {object | null}
   */
  updateMessage(conversationId, messageId, updates) {
    const conv = this.getConversation(conversationId);
    if (!conv) return null;

    const msg = conv.messages.find((m) => m.id === messageId);
    if (!msg) return null;

    if (typeof updates.content === 'string') {
      msg.content = updates.content;
    }
    if (typeof updates.isError === 'boolean') {
      msg.isError = updates.isError;
    }
    conv.updatedAt = Date.now();
    this.save();
    return msg;
  }

  /**
   * Removes messages from a specific index onward (used for Regenerate).
   * @param {string} conversationId
   * @param {string} messageId
   * @returns {boolean}
   */
  removeMessagesFrom(conversationId, messageId) {
    const conv = this.getConversation(conversationId);
    if (!conv) return false;
    const idx = conv.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return false;
    conv.messages = conv.messages.slice(0, idx);
    conv.updatedAt = Date.now();
    this.save();
    return true;
  }

  /**
   * Clears all messages in a single conversation while keeping it selected.
   * @param {string} conversationId
   */
  clearConversation(conversationId) {
    const conv = this.getConversation(conversationId);
    if (!conv) return;
    conv.messages = [];
    conv.title = 'New Chat';
    conv.updatedAt = Date.now();
    this.save();
  }

  /**
   * Deletes an individual conversation. Ensures an active conversation always exists.
   * @param {string} conversationId
   */
  deleteConversation(conversationId) {
    const idx = this.conversations.findIndex((c) => c.id === conversationId);
    if (idx === -1) return;

    this.conversations.splice(idx, 1);

    if (this.activeId === conversationId) {
      if (this.conversations.length > 0) {
        this.activeId = this.conversations[0].id;
      } else {
        this.createConversation({ persist: false });
      }
    }
    this.save();
  }

  /**
   * Deletes every saved conversation and resets to a fresh chat.
   */
  clearAllConversations() {
    this.conversations = [];
    this.createConversation({ persist: true });
  }

  /**
   * Filters saved conversations by title or message content.
   * Empty unsaved chats are kept hidden from the history list unless active and non-empty.
   * @param {string} query
   * @returns {Array<object>}
   */
  searchConversations(query = '') {
    const q = String(query).trim().toLowerCase();
    const withContent = this.conversations.filter((c) => c.messages.length > 0);

    if (!q) return withContent;

    return withContent.filter((conv) => {
      if (conv.title.toLowerCase().includes(q)) return true;
      return conv.messages.some((m) => m.content.toLowerCase().includes(q));
    });
  }

  /**
   * Groups conversations by relative recency for sidebar presentation.
   * @param {Array<object>} list
   * @returns {Array<{ label: string, items: Array<object> }>}
   */
  groupByRecency(list) {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const yesterdayMs = todayMs - 86_400_000;
    const sevenDaysMs = todayMs - 7 * 86_400_000;

    const groups = {
      Today: [],
      Yesterday: [],
      'Previous 7 Days': [],
      Older: [],
    };

    for (const conv of list) {
      const ts = conv.updatedAt || conv.createdAt;
      if (ts >= todayMs) groups.Today.push(conv);
      else if (ts >= yesterdayMs) groups.Yesterday.push(conv);
      else if (ts >= sevenDaysMs) groups['Previous 7 Days'].push(conv);
      else groups.Older.push(conv);
    }

    return Object.entries(groups)
      .filter(([, items]) => items.length > 0)
      .map(([label, items]) => ({ label, items }));
  }

  /* ---------- Preferences (API Key, Model, Theme, System Instruction) ---------- */

  getApiKey() {
    return safeRead(APP_CONFIG.storageKeys.apiKey, '').trim();
  }

  setApiKey(key) {
    const trimmed = String(key || '').trim();
    if (!trimmed) {
      this.removeApiKey();
      return;
    }
    safeWrite(APP_CONFIG.storageKeys.apiKey, trimmed);
  }

  removeApiKey() {
    safeRemove(APP_CONFIG.storageKeys.apiKey);
  }

  getModel() {
    const saved = safeRead(APP_CONFIG.storageKeys.model, '').trim();
    return saved || APP_CONFIG.defaultModel;
  }

  setModel(model) {
    const trimmed = String(model || '').trim() || APP_CONFIG.defaultModel;
    safeWrite(APP_CONFIG.storageKeys.model, trimmed);
  }

  getSystemInstruction() {
    return safeRead(APP_CONFIG.storageKeys.systemInstruction, '');
  }

  setSystemInstruction(text) {
    const cleaned = String(text || '').slice(0, APP_CONFIG.maxSystemInstructionLength);
    if (cleaned.trim()) {
      safeWrite(APP_CONFIG.storageKeys.systemInstruction, cleaned);
    } else {
      safeRemove(APP_CONFIG.storageKeys.systemInstruction);
    }
  }

  getTheme() {
    const saved = safeRead(APP_CONFIG.storageKeys.theme, 'dark');
    return saved === 'light' ? 'light' : 'dark';
  }

  setTheme(theme) {
    safeWrite(APP_CONFIG.storageKeys.theme, theme === 'light' ? 'light' : 'dark');
  }

  getSidebarCollapsed() {
    return safeRead(APP_CONFIG.storageKeys.sidebarCollapsed, 'false') === 'true';
  }

  setSidebarCollapsed(collapsed) {
    safeWrite(APP_CONFIG.storageKeys.sidebarCollapsed, collapsed ? 'true' : 'false');
  }
}

