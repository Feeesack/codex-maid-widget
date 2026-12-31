'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('maid', {
  setWidgetInputActive: (active, source) => ipcRenderer.invoke('widget-input-active', active, source),
  getState: () => ipcRenderer.invoke('state'),
  refresh: () => ipcRenderer.invoke('refresh'),
  refreshResetForecast: () => ipcRenderer.invoke('refresh-reset-forecast'),
  refreshIpPurity: () => ipcRenderer.invoke('refresh-ip-purity'),
  openIpPuritySource: () => ipcRenderer.invoke('open-ip-purity-source'),
  openResetSource: () => ipcRenderer.invoke('open-reset-source'),
  inspectConversation: () => ipcRenderer.invoke('inspect-conversation'),
  listConversations: () => ipcRenderer.invoke('list-conversations'),
  selectConversation: id => ipcRenderer.invoke('select-conversation', id),
  getChatState: () => ipcRenderer.invoke('chat-state'),
  chooseChatDirectory: input => ipcRenderer.invoke('chat-choose-directory', input),
  initializeChat: input => ipcRenderer.invoke('chat-initialize', input),
  getChatMemory: input => ipcRenderer.invoke('chat-memory', input),
  saveChatMemory: input => ipcRenderer.invoke('chat-memory-save', input),
  setChatDraft: input => ipcRenderer.invoke('chat-draft', input),
  sendChat: input => ipcRenderer.invoke('chat-send', input),
  listChatModels: () => ipcRenderer.invoke('chat-models'),
  configureChat: input => ipcRenderer.invoke('chat-configure', input),
  chooseChatImages: () => ipcRenderer.invoke('chat-choose-images'),
  pasteChatImage: () => ipcRenderer.invoke('chat-paste-image'),
  dropChatImages: input => ipcRenderer.invoke('chat-drop-images', input),
  steerChat: input => ipcRenderer.invoke('chat-steer', input),
  interruptChat: () => ipcRenderer.invoke('chat-interrupt'),
  reconcileChat: () => ipcRenderer.invoke('chat-reconcile'),
  listChatMessages: input => ipcRenderer.invoke('chat-messages', input),
  listChatUsage: input => ipcRenderer.invoke('chat-usage', input),
  updateChatHistoryMetadata: input => ipcRenderer.invoke('chat-history-update', input),
  getChatHistoryOverview: input => ipcRenderer.invoke('chat-history-overview', input),
  listChatHistory: input => ipcRenderer.invoke('chat-history-list', input),
  readChatHistory: input => ipcRenderer.invoke('chat-history-read', input),
  resolveChatReference: input => ipcRenderer.invoke('chat-reference', input),
  listChatMemoryHistory: input => ipcRenderer.invoke('chat-memory-history', input),
  readChatMemoryRevision: input => ipcRenderer.invoke('chat-memory-revision', input),
  restoreChatMemory: input => ipcRenderer.invoke('chat-memory-restore', input),
  restoreChatPersonaDefaults: input => ipcRenderer.invoke('chat-persona-defaults', input),
  chatMaintenance: input => ipcRenderer.invoke('chat-maintenance', input),
  relocateChatProject: input => ipcRenderer.invoke('chat-relocate', input),
  chatDream: input => ipcRenderer.invoke('chat-dream-command', input),
  activeChatDream: () => ipcRenderer.invoke('chat-dream'),
  openChatManager: () => ipcRenderer.invoke('chat-open-manager'),
  onChatState: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('chat-state', listener); return () => ipcRenderer.removeListener('chat-state', listener); },
  listAccounts: () => ipcRenderer.invoke('list-accounts'),
  renameAccount: (id, label) => ipcRenderer.invoke('rename-account', id, label),
  removeAccount: id => ipcRenderer.invoke('remove-account', id),
  setSettings: patch => ipcRenderer.invoke('settings', patch),
  previewCornerPeek: patch => ipcRenderer.invoke('preview-corner-peek', patch),
  previewAppearance: patch => ipcRenderer.invoke('preview-appearance', patch),
  action: name => ipcRenderer.invoke('action', name),
  importCharacters: () => ipcRenderer.invoke('import-characters'),
  selectCharacter: id => ipcRenderer.invoke('select-character', id),
  renameCharacter: (id,name) => ipcRenderer.invoke('rename-character', id,name),
  removeCharacter: id => ipcRenderer.invoke('remove-character', id),
  drag: phase => { if (['start','move','end'].includes(phase)) ipcRenderer.send('drag-' + phase); },
  pointerRegion: inside => ipcRenderer.send('pointer-region', !!inside),
  onTaskProgress: callback => {
    // A push is only a hint. Ask the main process for the current phase
    // on this widget's main frame. No chat or account identifier crosses IPC.
    let revision = 0, refresh, deadline, stopped = false;
    function clear() {
      ++revision;
      clearTimeout(refresh);
      clearTimeout(deadline);
      if (!stopped) callback(null);
    }
    async function verify(phase, initial) {
      const ticket = ++revision;
      clearTimeout(refresh);
      if (initial) {
        clearTimeout(deadline);
        deadline = setTimeout(clear, 1500);
      }
      let current;
      try { current = await ipcRenderer.invoke('task-progress-current'); } catch { current = null; }
      if (stopped || ticket !== revision) return;
      if (current !== phase) return clear();
      clearTimeout(deadline);
      deadline = setTimeout(clear, 1500);
      refresh = setTimeout(() => verify(phase, false), 600);
      if (initial) callback(phase);
    }
    const listener = (_event, phase, ...extra) => {
      if (extra.length || !['working', 'writing', 'done', 'stopped', 'failed'].includes(phase)) return clear();
      void verify(phase, true);
    };
    ipcRenderer.on('task-progress', listener);
    ipcRenderer.on('task-progress-reset', clear);
    return () => {
      stopped = true; clear();
      ipcRenderer.removeListener('task-progress', listener);
      ipcRenderer.removeListener('task-progress-reset', clear);
    };
  },
  onState: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('state', listener); return () => ipcRenderer.removeListener('state', listener); },
  onBounce: callback => { const listener = () => callback(); ipcRenderer.on('bounce', listener); return () => ipcRenderer.removeListener('bounce', listener); },
  onAccountReset: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('account-reset', listener); return () => ipcRenderer.removeListener('account-reset', listener); },
  onPresence: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('presence', listener); return () => ipcRenderer.removeListener('presence', listener); },
});
