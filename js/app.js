/**
 * Gemini AI Chatbot — Main Application Entrypoint.
 * Coordinates ChatStore, ChatUI, and Gemini REST API communication.
 * All event listeners are registered once using delegation where appropriate.
 */

import { APP_CONFIG } from './config.js';
import { ChatStore } from './chat.js';
import { ChatUI } from './ui.js';
import { GeminiApiError, checkBackendHealth, streamGeminiResponse, testWorkerConnection } from './gemini.js';

class GeminiChatApp {
  constructor() {
    this.store = new ChatStore();
    this.ui = new ChatUI();
    this.searchQuery = '';
    this.isGenerating = false;
    this.gatewayReady = false;
    this.activeAbortController = null;
    this.streamingFrameId = null;
    this.pendingStreamUpdate = null;

    this.init();
  }

  init() {
    // Apply saved preferences
    const theme = this.store.getTheme();
    this.ui.applyTheme(theme);
    this.ui.setSidebarCollapsed(this.store.getSidebarCollapsed());
    this.ui.updateModelBadge(this.store.getModel());
    this.ui.updateApiStatus(Boolean(this.store.getApiKey()), {
      label: this.store.getApiKey() ? 'API Ready' : 'Connecting…',
      badgeText: 'Checking gateway…',
    });
    this.ui.updateCharCounter(0);
    this.ui.autoResizeInput();

    // Render initial state
    this.renderSidebar();
    this.renderActiveConversation();

    // Bind events once
    this.bindEvents();

    // Verify local Express backend & Cloudflare AI Gateway readiness
    this.refreshGatewayStatus();

    if (this.store.storageWarning) {
      this.ui.showToast('LocalStorage is full or unavailable. History may not persist.', 'warning', 5000);
    }
  }

  async refreshGatewayStatus() {
    const health = await checkBackendHealth();
    this.gatewayReady = Boolean(health.ok && health.gatewayConfigured);

    if (this.gatewayReady) {
      this.ui.updateApiStatus(true, {
        label: 'Worker Ready',
        badgeText: 'Worker Active',
      });
    } else if (!health.configuredUrl) {
      this.ui.updateApiStatus(false, {
        label: 'Set Worker URL',
        badgeText: 'URL Not Set',
      });
    } else if (health.ok && !health.gatewayConfigured) {
      this.ui.updateApiStatus(false, {
        label: 'Set CF_AIG_TOKEN',
        badgeText: 'Secret Missing',
      });
      this.ui.showToast('Worker is reachable, but CF_AIG_TOKEN is missing in Cloudflare secrets.', 'warning', 5000);
    } else {
      this.ui.updateApiStatus(false, {
        label: 'Worker Offline',
        badgeText: 'Worker Offline',
      });
    }
  }

  /* ---------- Rendering Helpers ---------- */

  renderSidebar() {
    const filtered = this.store.searchConversations(this.searchQuery);
    const groups = this.store.groupByRecency(filtered);
    this.ui.renderConversationList(groups, this.store.activeId, this.searchQuery);
  }

  renderActiveConversation() {
    const active = this.store.getActiveConversation();
    this.ui.updateChatHeader(active);
    this.ui.renderConversationMessages(active, { isStreaming: this.isGenerating });
    this.ui.updateSendButtonState();
  }

  /* ---------- Event Wiring (Single Registration) ---------- */

  bindEvents() {
    const { el } = this.ui;

    // Sidebar toggle (desktop collapse & mobile drawer)
    el.btnCollapseSidebar.addEventListener('click', () => this.toggleSidebar());
    el.btnExpandSidebar.addEventListener('click', () => this.toggleSidebar());
    el.sidebarOverlay.addEventListener('click', () => this.ui.setMobileSidebarOpen(false));

    // New chat buttons
    el.btnNewChat.addEventListener('click', () => this.startNewChat());
    el.btnHeaderNewChat.addEventListener('click', () => this.startNewChat());
    el.brandHome.addEventListener('click', (event) => {
      event.preventDefault();
      this.startNewChat();
    });

    // Search conversations
    el.searchInput.addEventListener('input', () => {
      this.searchQuery = el.searchInput.value;
      el.btnClearSearch.hidden = !this.searchQuery;
      this.renderSidebar();
    });

    el.btnClearSearch.addEventListener('click', () => {
      this.searchQuery = '';
      el.searchInput.value = '';
      el.btnClearSearch.hidden = true;
      el.searchInput.focus();
      this.renderSidebar();
    });

    // Conversation list delegation (select / delete)
    el.conversationList.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;
      const { action, id } = btn.dataset;
      if (action === 'select-conversation') {
        this.selectConversation(id);
      } else if (action === 'delete-conversation') {
        this.handleDeleteConversation(id);
      }
    });

    // Theme toggle in sidebar
    el.btnThemeToggle.addEventListener('click', () => {
      const next = this.store.getTheme() === 'dark' ? 'light' : 'dark';
      this.store.setTheme(next);
      this.ui.applyTheme(next);
    });

    // Open settings triggers
    el.btnOpenSettings.addEventListener('click', () => this.openSettings());
    el.btnApiStatus.addEventListener('click', () => this.openSettings());
    el.modelBadge.addEventListener('click', () => this.openSettings());
    el.btnBannerSettings.addEventListener('click', () => this.openSettings());

    // Clear current conversation
    el.btnClearChat.addEventListener('click', () => this.handleClearCurrentChat());

    // Welcome prompt card delegation
    el.promptGrid.addEventListener('click', (event) => {
      const card = event.target.closest('.prompt-card[data-prompt]');
      if (!card) return;
      const promptText = card.dataset.prompt;
      this.submitMessage(promptText);
    });

    // Message list delegation (copy response, copy code, regenerate)
    el.messagesList.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;

      const { action, id } = btn.dataset;
      if (action === 'copy-code') {
        this.copyToClipboard(btn.dataset.code || '', btn, 'Copy', 'Code copied to clipboard.');
      } else if (action === 'copy-message') {
        const active = this.store.getActiveConversation();
        const msg = active.messages.find((m) => m.id === id);
        if (msg) {
          this.copyToClipboard(msg.content, btn, 'Copy', 'Response copied to clipboard.');
        }
      } else if (action === 'regenerate-message') {
        this.handleRegenerate(id);
      }
    });

    // Viewport scroll listener (show/hide scroll-to-bottom button)
    el.chatViewport.addEventListener(
      'scroll',
      () => this.ui.updateScrollButtonVisibility(),
      { passive: true }
    );
    el.btnScrollBottom.addEventListener('click', () => this.ui.scrollToBottom());

    // Message input & composer form
    el.messageInput.addEventListener('input', () => {
      const len = el.messageInput.value.length;
      if (len > APP_CONFIG.maxInputLength) {
        el.messageInput.value = el.messageInput.value.slice(0, APP_CONFIG.maxInputLength);
      }
      this.ui.updateCharCounter(el.messageInput.value.length);
      this.ui.autoResizeInput();
      this.ui.updateSendButtonState();
    });

    el.messageInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (!this.isGenerating) {
          this.submitMessage(el.messageInput.value);
        }
      }
    });

    el.chatForm.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!this.isGenerating) {
        this.submitMessage(el.messageInput.value);
      }
    });

    el.btnStop.addEventListener('click', () => this.stopGeneration());

    // Settings modal controls
    el.btnCloseSettings.addEventListener('click', () => this.ui.closeSettingsModal());
    el.btnToggleKey.addEventListener('click', () => {
      const isPassword = el.apiKeyInput.type === 'password';
      el.apiKeyInput.type = isPassword ? 'text' : 'password';
      this.ui.updateKeyVisibilityIcon(isPassword);
    });
    el.btnSaveKey.addEventListener('click', () => this.handleSaveApiKey());
    el.btnTestKey.addEventListener('click', () => this.handleTestApiKey());
    el.btnRemoveKey.addEventListener('click', () => this.handleRemoveApiKey());

    el.modelSelect.addEventListener('change', () => {
      const selected = el.modelSelect.value;
      if (selected === 'custom') {
        el.customModelGroup.hidden = false;
        el.customModelInput.focus();
      } else {
        el.customModelGroup.hidden = true;
        this.store.setModel(selected);
        this.ui.updateModelBadge(selected);
        this.ui.showToast(`Switched model to ${selected}`, 'info', 2400);
      }
    });

    el.customModelInput.addEventListener('change', () => {
      const customId = el.customModelInput.value.trim().replace(/^models\//, '');
      if (!customId) return;
      if (!/^[a-zA-Z0-9._-]+$/.test(customId)) {
        this.ui.setKeyFeedback('Custom model ID may only contain letters, numbers, dots, underscores, or hyphens.', 'error');
        return;
      }
      this.store.setModel(customId);
      this.ui.updateModelBadge(customId);
      this.ui.setKeyFeedback(`Model updated to ${customId}.`, 'success');
      this.ui.showToast(`Model set to ${customId}`, 'info', 2400);
    });

    el.systemInstructionInput.addEventListener('input', () => {
      this.store.setSystemInstruction(el.systemInstructionInput.value);
    });

    document.querySelectorAll('input[name="theme-choice"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.checked) {
          this.store.setTheme(radio.value);
          this.ui.applyTheme(radio.value);
        }
      });
    });

    el.btnClearAllHistory.addEventListener('click', () => this.handleClearAllHistory());

    // Confirm modal controls
    el.btnConfirmClose.addEventListener('click', () => this.ui.resolveConfirm(false));
    el.btnConfirmCancel.addEventListener('click', () => this.ui.resolveConfirm(false));
    el.btnConfirmOk.addEventListener('click', () => this.ui.resolveConfirm(true));
    el.confirmModal.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.ui.resolveConfirm(false);
    });

    // Global keyboard shortcuts
    document.addEventListener('keydown', (event) => this.handleGlobalKeydown(event));

    // Keep sidebar state coherent when resizing across desktop/mobile breakpoint
    window.addEventListener('resize', () => {
      if (!this.ui.isMobileViewport()) {
        this.ui.setMobileSidebarOpen(false);
      }
    });
  }

  handleGlobalKeydown(event) {
    const isMod = event.metaKey || event.ctrlKey;

    if (isMod && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (!this.ui.el.settingsModal.open && !this.ui.el.confirmModal.open) {
        this.startNewChat();
      }
    } else if (event.key === 'Escape' && this.ui.isMobileViewport()) {
      this.ui.setMobileSidebarOpen(false);
    }
  }

  /* ---------- Sidebar & Navigation Actions ---------- */

  toggleSidebar() {
    if (this.ui.isMobileViewport()) {
      const open = this.ui.el.appShell.classList.contains('sidebar-mobile-open');
      this.ui.setMobileSidebarOpen(!open);
    } else {
      const nextCollapsed = !this.store.getSidebarCollapsed();
      this.store.setSidebarCollapsed(nextCollapsed);
      this.ui.setSidebarCollapsed(nextCollapsed);
    }
  }

  startNewChat() {
    if (this.isGenerating) {
      this.stopGeneration();
    }

    const active = this.store.getActiveConversation();
    // Reuse an already-empty active chat instead of piling up blank entries
    if (active.messages.length === 0) {
      this.ui.el.messageInput.focus();
      if (this.ui.isMobileViewport()) this.ui.setMobileSidebarOpen(false);
      return;
    }

    this.store.createConversation();
    this.renderSidebar();
    this.renderActiveConversation();
    this.ui.el.messageInput.focus();
    if (this.ui.isMobileViewport()) this.ui.setMobileSidebarOpen(false);
  }

  selectConversation(id) {
    if (id === this.store.activeId) {
      if (this.ui.isMobileViewport()) this.ui.setMobileSidebarOpen(false);
      return;
    }

    if (this.isGenerating) {
      this.stopGeneration();
    }

    const target = this.store.setActiveConversation(id);
    if (!target) return;

    this.renderSidebar();
    this.renderActiveConversation();
    if (this.ui.isMobileViewport()) this.ui.setMobileSidebarOpen(false);
  }

  async handleDeleteConversation(id) {
    const target = this.store.getConversation(id);
    if (!target) return;

    const confirmed = await this.ui.showConfirm({
      title: 'Delete conversation?',
      message: `“${target.title}” will be permanently removed from your browser history.`,
      confirmText: 'Delete',
    });

    if (!confirmed) return;

    if (this.isGenerating && this.store.activeId === id) {
      this.stopGeneration();
    }

    this.store.deleteConversation(id);
    this.renderSidebar();
    this.renderActiveConversation();
    this.ui.showToast('Conversation deleted.', 'info');
  }

  async handleClearCurrentChat() {
    const active = this.store.getActiveConversation();
    if (active.messages.length === 0) return;

    const confirmed = await this.ui.showConfirm({
      title: 'Clear this conversation?',
      message: 'All messages in the current chat will be removed. This cannot be undone.',
      confirmText: 'Clear Chat',
    });

    if (!confirmed) return;

    if (this.isGenerating) {
      this.stopGeneration();
    }

    this.store.clearConversation(active.id);
    this.renderSidebar();
    this.renderActiveConversation();
    this.ui.showToast('Conversation cleared.', 'info');
  }

  async handleClearAllHistory() {
    const confirmed = await this.ui.showConfirm({
      title: 'Clear all chat history?',
      message: 'Every saved conversation in LocalStorage will be permanently deleted. Your API key and theme settings will be kept.',
      confirmText: 'Clear All',
    });

    if (!confirmed) return;

    if (this.isGenerating) {
      this.stopGeneration();
    }

    this.store.clearAllConversations();
    this.searchQuery = '';
    this.ui.el.searchInput.value = '';
    this.ui.el.btnClearSearch.hidden = true;
    this.renderSidebar();
    this.renderActiveConversation();
    this.ui.showToast('All chat history cleared.', 'success');
  }

  /* ---------- Settings Actions ---------- */

  openSettings() {
    if (this.ui.isMobileViewport()) {
      this.ui.setMobileSidebarOpen(false);
    }
    this.ui.openSettingsModal({
      apiKey: this.store.getApiKey(),
      model: this.store.getModel(),
      systemInstruction: this.store.getSystemInstruction(),
      theme: this.store.getTheme(),
    });
  }

  handleSaveApiKey() {
    const rawKey = this.ui.el.apiKeyInput.value.trim();
    if (!rawKey) {
      this.ui.setKeyFeedback('Please enter a valid Gemini API key before saving.', 'error');
      this.ui.el.apiKeyInput.focus();
      return;
    }

    if (rawKey.length < 16 || /\s/.test(rawKey)) {
      this.ui.setKeyFeedback('That does not look like a valid API key (avoid spaces and check that you copied the full key).', 'error');
      return;
    }

    this.store.setApiKey(rawKey);

    // Also persist custom model / system instruction when saving
    if (this.ui.el.modelSelect.value === 'custom') {
      const custom = this.ui.el.customModelInput.value.trim().replace(/^models\//, '');
      if (custom) {
        if (!/^[a-zA-Z0-9._-]+$/.test(custom)) {
          this.ui.setKeyFeedback('API key saved, but the custom model ID is invalid (use letters, numbers, ".", "_", or "-").', 'error');
          this.ui.updateApiStatus(true);
          return;
        }
        this.store.setModel(custom);
        this.ui.updateModelBadge(custom);
      }
    }
    this.store.setSystemInstruction(this.ui.el.systemInstructionInput.value);

    this.ui.updateApiStatus(this.gatewayReady, {
      label: this.gatewayReady ? 'Worker Ready' : 'Check Worker',
      badgeText: this.gatewayReady ? 'Worker Active' : 'Not configured',
    });
    this.ui.setKeyFeedback('Optional Google API key saved locally in this browser.', 'success');
    this.ui.showToast('Settings saved.', 'success');
  }

  async handleTestApiKey() {
    const btn = this.ui.el.btnTestKey;
    btn.disabled = true;
    btn.textContent = 'Testing…';
    this.ui.setKeyFeedback('Checking Cloudflare Worker health (/api/health)…', 'info');

    try {
      const result = await testWorkerConnection();
      this.gatewayReady = true;
      this.ui.updateApiStatus(true, {
        label: 'Worker Ready',
        badgeText: 'Worker Active',
      });
      this.ui.setKeyFeedback(
        `Connection successful! Worker is healthy (default model: ${result.defaultModel}).`,
        'success'
      );
      this.ui.showToast('Cloudflare Worker connection verified.', 'success');
    } catch (error) {
      this.gatewayReady = false;
      this.ui.updateApiStatus(false, {
        label: 'Check Worker',
        badgeText: 'Not ready',
      });
      const message =
        error instanceof GeminiApiError
          ? error.message
          : 'Could not verify the Worker connection right now.';
      this.ui.setKeyFeedback(message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Test Connection';
    }
  }

  handleRemoveApiKey() {
    this.store.removeApiKey();
    this.ui.el.apiKeyInput.value = '';
    this.ui.updateApiStatus(this.gatewayReady, {
      label: this.gatewayReady ? 'Worker Ready' : 'Check Worker',
      badgeText: this.gatewayReady ? 'Worker Active' : 'Not configured',
    });
    this.ui.setKeyFeedback('Optional browser API key removed.', 'info');
    this.ui.showToast('Browser API key removed.', 'info');
  }

  /* ---------- Messaging & Streaming ---------- */

  async submitMessage(rawText) {
    if (this.isGenerating) {
      return;
    }

    const text = String(rawText || '').trim();
    if (!text) {
      this.ui.showToast('Please enter a message before sending.', 'warning', 2500);
      this.ui.el.messageInput.focus();
      return;
    }

    if (text.length > APP_CONFIG.maxInputLength) {
      this.ui.showToast(`Message exceeds the ${APP_CONFIG.maxInputLength.toLocaleString()} character limit.`, 'warning');
      return;
    }

    // Re-check Worker health only if not yet verified ready
    if (!this.gatewayReady) {
      await this.refreshGatewayStatus();
      if (!this.gatewayReady) {
        this.ui.showToast('Configure workerBaseUrl in js/config.js and ensure your Cloudflare Worker has CF_AIG_TOKEN set.', 'warning', 4500);
        return;
      }
    }

    const active = this.store.getActiveConversation();
    const userMessage = this.store.addMessage(active.id, { role: 'user', content: text });
    if (!userMessage) return;

    // Reset composer
    this.ui.el.messageInput.value = '';
    this.ui.updateCharCounter(0);
    this.ui.autoResizeInput();
    this.ui.updateSendButtonState();

    // Update UI with user message immediately
    this.ui.appendMessage(userMessage);
    this.ui.updateChatHeader(active);
    this.renderSidebar();

    await this.generateAssistantReply(active.id);
  }

  async handleRegenerate(messageId) {
    if (this.isGenerating) return;

    if (!this.gatewayReady) {
      await this.refreshGatewayStatus();
      if (!this.gatewayReady) {
        this.ui.showToast('Configure workerBaseUrl in js/config.js and ensure your Cloudflare Worker is healthy to regenerate.', 'warning', 4500);
        return;
      }
    }

    const active = this.store.getActiveConversation();
    const targetIdx = active.messages.findIndex((m) => m.id === messageId);
    if (targetIdx === -1) return;

    const hasPrecedingUser = active.messages
      .slice(0, targetIdx)
      .some((m) => m.role === 'user' && m.content.trim().length > 0);
    if (!hasPrecedingUser) {
      this.ui.showToast('Send a message first to generate a response.', 'warning', 2500);
      return;
    }

    this.store.removeMessagesFrom(active.id, messageId);
    this.renderActiveConversation();
    await this.generateAssistantReply(active.id);
  }

  scheduleStreamRender(messageObj, { immediate = false } = {}) {
    if (immediate) {
      this.clearScheduledStreamRender();
      this.ui.updateAssistantMessage(messageObj, {
        isStreaming: true,
        isLastAssistant: true,
      });
      return;
    }

    this.pendingStreamUpdate = messageObj;
    if (this.streamingFrameId !== null) return;

    this.streamingFrameId = window.requestAnimationFrame(() => {
      this.streamingFrameId = null;
      if (this.pendingStreamUpdate) {
        this.ui.updateAssistantMessage(this.pendingStreamUpdate, {
          isStreaming: true,
          isLastAssistant: true,
        });
        this.pendingStreamUpdate = null;
      }
    });
  }

  clearScheduledStreamRender() {
    if (this.streamingFrameId !== null) {
      window.cancelAnimationFrame(this.streamingFrameId);
      this.streamingFrameId = null;
    }
    this.pendingStreamUpdate = null;
  }

  async generateAssistantReply(conversationId) {
    const conv = this.store.getConversation(conversationId);
    if (!conv) return;

    // Create placeholder assistant message for streaming output
    const assistantMsg = this.store.addMessage(conversationId, {
      role: 'assistant',
      content: '',
    });
    if (!assistantMsg) return;

    // Snapshot conversation context prior to placeholder
    const historySnapshot = conv.messages.filter((m) => m.id !== assistantMsg.id);

    const controller = new AbortController();
    this.isGenerating = true;
    this.activeAbortController = controller;
    this.ui.setComposerBusy(true);
    this.ui.appendMessage(assistantMsg, { isStreaming: true, isLastAssistant: true });

    let latestText = '';
    let persistTimer = null;

    const persistDraft = () => {
      if (latestText) {
        this.store.updateMessage(conversationId, assistantMsg.id, { content: latestText });
      }
    };

    try {
      const uiReqStart =
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
      let firstRenderLogged = false;

      const result = await streamGeminiResponse({
        apiKey: this.store.getApiKey(),
        model: this.store.getModel(),
        messages: historySnapshot,
        systemInstruction: this.store.getSystemInstruction(),
        signal: controller.signal,
        onChunk: (fullText, _delta, meta) => {
          if (this.activeAbortController !== controller) return;
          latestText = fullText;
          assistantMsg.content = fullText;

          // Display the very first visible text chunk immediately (zero rAF delay)
          const isFirst = Boolean(meta?.isFirstText) && !firstRenderLogged;
          this.scheduleStreamRender(assistantMsg, { immediate: isFirst });

          if (isFirst) {
            firstRenderLogged = true;
            if (APP_CONFIG.debugPerformance && typeof console !== 'undefined') {
              const nowMs =
                typeof performance !== 'undefined' && typeof performance.now === 'function'
                  ? performance.now()
                  : Date.now();
              console.log(`[Gemini Perf] First text painted to DOM at ${Math.round(nowMs - uiReqStart)} ms`);
            }
          }

          if (!persistTimer) {
            persistTimer = window.setTimeout(() => {
              persistTimer = null;
              persistDraft();
            }, 600);
          }
        },
      });

      if (this.activeAbortController === controller) {
        this.clearScheduledStreamRender();
      }
      assistantMsg.content = result.text;
      assistantMsg.isError = false;
      this.store.updateMessage(conversationId, assistantMsg.id, {
        content: result.text,
        isError: false,
      });

      if (result.finishReason === 'MAX_TOKENS') {
        this.ui.showToast('Response reached the maximum token limit and may be truncated.', 'info', 4000);
      }
    } catch (error) {
      if (this.activeAbortController === controller) {
        this.clearScheduledStreamRender();
      }

      if (error && error.name === 'AbortError') {
        const stoppedText = latestText.trim()
          ? latestText
          : 'Generation stopped.';
        assistantMsg.content = stoppedText;
        assistantMsg.isError = !latestText.trim();
        this.store.updateMessage(conversationId, assistantMsg.id, {
          content: stoppedText,
          isError: !latestText.trim(),
        });
        this.ui.showToast('Generation stopped.', 'info', 2200);
      } else {
        const friendly =
          error instanceof GeminiApiError
            ? error.message
            : 'Something went wrong while generating a response. Please try again.';
        assistantMsg.content = friendly;
        assistantMsg.isError = true;
        this.store.updateMessage(conversationId, assistantMsg.id, {
          content: friendly,
          isError: true,
        });
        this.ui.showToast(friendly, 'error', 5000);
      }
    } finally {
      if (persistTimer) {
        window.clearTimeout(persistTimer);
      }
      const isCurrentStream = this.activeAbortController === controller;
      if (isCurrentStream) {
        this.isGenerating = false;
        this.activeAbortController = null;
        this.ui.setComposerBusy(false);
      }

      // Only update DOM if the message still exists in the active conversation
      // (prevents resurrecting cleared/deleted messages after an abort)
      const currentConv = this.store.getConversation(conversationId);
      const stillExists = Boolean(currentConv?.messages.some((m) => m.id === assistantMsg.id));
      if (stillExists && this.store.activeId === conversationId && this.ui.messageNodes.has(assistantMsg.id)) {
        this.ui.updateAssistantMessage(assistantMsg, {
          isStreaming: false,
          isLastAssistant: true,
        });
      }
      this.renderSidebar();
      if (this.store.storageWarning) {
        this.ui.showToast('Storage quota reached. Old conversations could not be saved.', 'warning', 4500);
      }
    }
  }

  stopGeneration() {
    if (this.activeAbortController) {
      const controller = this.activeAbortController;
      this.activeAbortController = null;
      this.isGenerating = false;
      this.clearScheduledStreamRender();
      this.ui.setComposerBusy(false);
      controller.abort();
    }
  }

  /* ---------- Clipboard Helper ---------- */

  async copyToClipboard(text, button, defaultLabel, successToast) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const temp = document.createElement('textarea');
        temp.value = text;
        temp.setAttribute('readonly', '');
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        document.execCommand('copy');
        temp.remove();
      }
      this.ui.flashCopiedButton(button, defaultLabel);
      this.ui.showToast(successToast, 'success', 2000);
    } catch {
      this.ui.showToast('Could not copy to clipboard. Please copy manually.', 'error');
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new GeminiChatApp();
});
