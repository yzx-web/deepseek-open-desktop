'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { LocalEngineManager, formatBytes } = require('./local-engine');
const { OPEN_MODELS, ENGINE_PACKAGES } = require('./lib/catalog');
const P = require('./lib/protocol');

let mainWindow = null;
let localEngine = null;
const activeChats = new Map(); // requestId -> {controller, aborted, timedOut}

if (process.env.DS_USERDATA_DIR) {
  try { app.setPath('userData', process.env.DS_USERDATA_DIR); } catch (_) {}
}

const DEFAULT_SETTINGS = {
  provider: 'local', // local | ollama | deepseek | custom
  baseUrl: 'http://127.0.0.1:8080/v1',
  model: 'deepseek-r1-distill-1.5b',
  localEndpoint: 'http://127.0.0.1:8080/v1',
  ollamaUrl: 'http://127.0.0.1:11434/v1',
  ollamaModel: '',
  deepseekBaseUrl: 'https://api.deepseek.com',
  deepseekModel: 'deepseek-flash',
  customBaseUrl: '',
  customModel: '',
  thinking: true,
  webSearch: false,
  effort: 'high',
  temperature: 0.7,
  contextTurns: 20,
  systemPrompt: '',
  sendKey: 'Enter',
  stream: true,
  autoCollapseReasoning: true,
  fontSize: 15,
  mirrorMode: 'mirror',
  modelDir: '',
  extraModelPaths: [],
  extraEngineDirs: [],
  ctxSize: 4096,
  sidebarCollapsed: false
};

class Store {
  constructor() {
    this.dir = app.getPath('userData');
    fs.mkdirSync(this.dir, { recursive: true });
    this.settingsFile = path.join(this.dir, 'settings.json');
    this.keysFile = path.join(this.dir, 'keys.json');
    this.chatsFile = path.join(this.dir, 'conversations.json');
    this.settings = { ...DEFAULT_SETTINGS, ...this.readJson(this.settingsFile, {}) };
    this.keyMap = this.readJson(this.keysFile, {}); // normBaseUrl -> {cipher, last4}
    this.chats = this.readJson(this.chatsFile, []);
    this.saveTimer = null;
  }

  readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
  }

  writeAtomic(file, data) {
    const tmp = file + '.tmp';
    const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    fs.writeFileSync(tmp, text, 'utf8');
    try { fs.renameSync(tmp, file); } catch (_) {
      fs.copyFileSync(tmp, file);
      try { fs.unlinkSync(tmp); } catch (__) {}
    }
  }

  saveSettingsSync() {
    this.writeAtomic(this.settingsFile, this.settings);
  }

  setKey(baseUrl, plainKey) {
    const norm = P.normalizeBaseUrl(baseUrl);
    if (!plainKey) {
      delete this.keyMap[norm];
    } else {
      let cipher;
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        cipher = 'enc:' + safeStorage.encryptString(String(plainKey)).toString('base64');
      } else {
        cipher = 'b64:' + Buffer.from(String(plainKey), 'utf8').toString('base64');
      }
      const clean = String(plainKey).trim();
      this.keyMap[norm] = { cipher, last4: clean.slice(-4) };
    }
    this.writeAtomic(this.keysFile, this.keyMap);
  }

  getKey(baseUrl) {
    const norm = P.normalizeBaseUrl(baseUrl);
    const rec = this.keyMap[norm];
    if (!rec || !rec.cipher) return '';
    try {
      if (rec.cipher.startsWith('enc:')) {
        return safeStorage.decryptString(Buffer.from(rec.cipher.slice(4), 'base64'));
      }
      return Buffer.from(rec.cipher.slice(4), 'base64').toString('utf8');
    } catch (_) { return ''; }
  }

  keyMeta() {
    const out = {};
    for (const [k, v] of Object.entries(this.keyMap)) {
      if (v && v.cipher) out[k] = { hasKey: true, last4: v.last4 || '' };
    }
    return out;
  }

  saveChatsDebounced(chats) {
    this.chats = Array.isArray(chats) ? chats : [];
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try { this.writeAtomic(this.chatsFile, this.chats); } catch (e) { console.error('save chats failed', e); }
    }, 250);
  }

  flushChats() {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    try { this.writeAtomic(this.chatsFile, this.chats); } catch (_) {}
  }
}

let store;

function authHeadersFor(baseUrl) {
  const key = store.getKey(baseUrl);
  const h = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
  if (key) h.Authorization = `Bearer ${key}`;
  return h;
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 15000, externalSignal = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchModelList(baseUrl) {
  const url = P.modelsUrl(baseUrl);
  const res = await fetchWithTimeout(url, { headers: authHeadersFor(baseUrl) }, 12000);
  const text = await res.text();
  if (!res.ok) throw new Error(P.friendlyHttpError(res.status, text));
  const data = JSON.parse(text);
  const arr = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
  return arr.map((m) => (typeof m === 'string' ? { id: m } : { id: m.id || m.name })).filter((m) => m.id);
}

function hfHosts() {
  if (store.settings.mirrorMode === 'official') {
    return [
      { api: 'https://huggingface.co', dl: 'https://huggingface.co' },
      { api: 'https://hf-mirror.com', dl: 'https://hf-mirror.com' }
    ];
  }
  return [
    { api: 'https://hf-mirror.com', dl: 'https://hf-mirror.com' },
    { api: 'https://huggingface.co', dl: 'https://huggingface.co' }
  ];
}

async function hfGetJson(pathQuery) {
  let lastErr = null;
  for (const h of hfHosts()) {
    try {
      const res = await fetchWithTimeout(h.api + pathQuery, { headers: { Accept: 'application/json' } }, 18000);
      if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); continue; }
      const data = await res.json();
      return { data, host: h };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error('无法连接到模型仓库（已尝试镜像源与官方源）。请检查网络连接后重试。' + (lastErr ? ` (${lastErr.message})` : ''));
}

// ---------------- Chat Streaming ----------------

async function runChatStream(event, payload) {
  const { requestId } = payload;
  const baseUrl = P.normalizeBaseUrl(payload.baseUrl);
  const model = String(payload.model || '').trim();
  const send = (msg) => {
    if (event.sender && !event.sender.isDestroyed()) {
      event.sender.send('chat:event', { requestId, chatId: payload.chatId, msgId: payload.msgId, ...msg });
    }
  };

  if (!baseUrl || !model) {
    send({ type: 'error', error: '请先配置模型接口地址与模型名称（点击「开源模型中心」选择本地模型或填入 API Key）。' });
    return { ok: false };
  }

  const official = P.isOfficialDeepSeek(baseUrl);
  const allowImages = official ? P.modelSupportsImages(baseUrl, model) : !!payload.allowImages;
  const body = P.buildChatRequest({
    baseUrl,
    model,
    messages: payload.messages || [],
    thinking: !!payload.thinking,
    effort: payload.effort || 'high',
    webSearch: official && !!payload.webSearch,
    temperature: typeof payload.temperature === 'number' ? payload.temperature : 0.7,
    systemPrompt: payload.systemPrompt || '',
    contextTurns: Number(payload.contextTurns) || 0,
    titleEnabled: official && !!payload.titleEnabled,
    stream: payload.stream !== false,
    allowImages
  });

  const controller = new AbortController();
  const rec = { controller, aborted: false, timedOut: false, idleTimedOut: false };
  activeChats.set(requestId, rec);

  let connectTimer = setTimeout(() => {
    rec.timedOut = true;
    controller.abort();
  }, 60000);
  let idleTimer = null;
  const bumpIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      rec.idleTimedOut = true;
      controller.abort();
    }, 180000);
  };
  const clearTimers = () => {
    if (connectTimer) clearTimeout(connectTimer);
    if (idleTimer) clearTimeout(idleTimer);
  };

  const headers = {
    'Content-Type': 'application/json',
    'Accept': body.stream ? 'text/event-stream' : 'application/json'
  };
  const key = store.getKey(baseUrl) || (official ? '' : (payload.apiKey || ''));
  if (key) headers.Authorization = `Bearer ${key}`;

  const requestStartedAt = Date.now();
  const state = {
    content: '',
    reasoning: '',
    reasoningStartedAt: 0,
    reasoningEndedAt: 0,
    serverToolCalls: null,
    annotations: [],
    usage: null,
    sawDone: false
  };

  const thinkParser = P.createThinkParser();
  const recordReasoning = (text) => {
    if (!text) return;
    const now = Date.now();
    if (!state.reasoningStartedAt) state.reasoningStartedAt = now;
    send({ type: 'reasoning', text });
  };
  const recordContent = (text) => {
    if (!text) return;
    if (!state.reasoningEndedAt && state.reasoningStartedAt) state.reasoningEndedAt = Date.now();
    send({ type: 'delta', text });
  };

  const handleDeltaObj = (delta, choice) => {
    if (!delta) return;
    const rText = delta.reasoning_content || delta.reasoning || '';
    if (typeof rText === 'string' && rText) recordReasoning(rText);
    const cText = delta.content;
    if (typeof cText === 'string' && cText) {
      const parsed = thinkParser.step(cText);
      if (parsed.reasoning) recordReasoning(parsed.reasoning);
      if (parsed.content) recordContent(parsed.content);
    }
    if (delta.title) {
      const t = typeof delta.title === 'string' ? delta.title : (delta.title.text || '');
      if (t) send({ type: 'title', title: t.trim() });
    }
    if (choice && choice.message && choice.message.title) {
      send({ type: 'title', title: String(choice.message.title).trim() });
    }
    const tc = delta.server_tool_calls || delta.tool_calls;
    if (Array.isArray(tc) && official) {
      state.serverToolCalls = tc;
    }
    const ann = delta.annotations;
    if (Array.isArray(ann)) {
      for (const a of ann) {
        const u = a && (a.url || (a.url_citation && a.url_citation.url));
        if (u && !state.annotations.some((x) => (x.url || (x.url_citation && x.url_citation.url)) === u)) {
          state.annotations.push(a);
        }
      }
    }
  };

  const handleChunk = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (obj.error) {
      const msg = obj.error.message || JSON.stringify(obj.error);
      const err = new Error('流式生成中途出错：' + msg);
      err.isUserError = true;
      throw err;
    }
    if (obj.usage) state.usage = obj.usage;
    if (obj.title) send({ type: 'title', title: String(obj.title).trim() });
    const choices = Array.isArray(obj.choices) ? obj.choices : [];
    for (const ch of choices) {
      if (ch.server_tool_event) send({ type: 'serverTool', event: ch.server_tool_event });
      handleDeltaObj(ch.delta, ch);
      if (ch.message) handleDeltaObj(ch.message, ch);
    }
  };

  try {
    const res = await fetch(P.chatCompletionsUrl(baseUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
    clearTimeout(connectTimer);
    connectTimer = null;
    bumpIdle();

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(P.friendlyHttpError(res.status, errText));
      err.isUserError = true;
      throw err;
    }

    if (body.stream) {
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      const reader = res.body.getReader();

      const consumeLine = (rawLine) => {
        const line = rawLine.trim();
        if (!line || line.startsWith(':') || line.startsWith('event:')) return;
        if (!line.startsWith('data:')) return;
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') { state.sawDone = true; return; }
        let json;
        try { json = JSON.parse(dataStr); } catch (_) { return; }
        handleChunk(json);
      };

      while (!state.sawDone) {
        const { done, value } = await reader.read();
        if (done) break;
        bumpIdle();
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 1);
          consumeLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) consumeLine(buffer);
      try { await reader.cancel(); } catch (_) {}
    } else {
      const text = await res.text();
      bumpIdle();
      let data;
      try { data = JSON.parse(text); } catch (_) { throw new Error('接口返回的不是有效 JSON：' + text.slice(0, 200)); }
      handleChunk(data);
      if (data.choices && data.choices[0]) {
        const m = data.choices[0].message || {};
        if (m.server_tool_calls) state.serverToolCalls = m.server_tool_calls;
      }
    }

    const tail = thinkParser.flush();
    if (tail.reasoning) recordReasoning(tail.reasoning);
    if (tail.content) recordContent(tail.content);
    if (!state.reasoningEndedAt) state.reasoningEndedAt = Date.now();

    clearTimers();
    activeChats.delete(requestId);
    send({
      type: 'done',
      elapsedMs: Date.now() - requestStartedAt,
      reasoningMs: state.reasoningStartedAt ? (state.reasoningEndedAt - state.reasoningStartedAt) : 0,
      serverToolCalls: state.serverToolCalls,
      annotations: state.annotations,
      usage: state.usage
    });
    return { ok: true };
  } catch (err) {
    clearTimers();
    activeChats.delete(requestId);
    if (rec.aborted) {
      send({ type: 'stopped' });
      return { ok: true, stopped: true };
    }
    let msg;
    if (rec.timedOut) msg = '连接模型服务超时（60 秒未收到响应）。本地模型可能正在加载或内存不足；在线接口请检查网络与接口地址。';
    else if (rec.idleTimedOut) msg = '模型响应中断（超过 3 分钟没有新内容）。请重试或减小上下文长度。';
    else if (err && err.name === 'AbortError') msg = '请求已取消';
    else if (err && (err.cause || /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(err.message || ''))) {
      const causeMsg = err.cause && err.cause.code ? err.cause.code : (err.message || '');
      msg = `无法连接到模型接口（${P.chatCompletionsUrl(baseUrl)}）。\n如果是本地开源模型：请确认已在「开源模型中心」启动本地模型，或已运行 Ollama。\n如果是 API 接口：请检查接口地址与网络连接。\n技术信息：${causeMsg}`;
    } else {
      msg = err && err.message ? err.message : String(err);
    }
    send({ type: 'error', error: msg });
    return { ok: false, error: msg };
  }
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '开启新对话', accelerator: 'CmdOrCtrl+N', click: () => mainWindow && mainWindow.webContents.send('menu:action', 'new-chat') },
        { label: '开源模型中心', accelerator: 'CmdOrCtrl+M', click: () => mainWindow && mainWindow.webContents.send('menu:action', 'open-hub') },
        { label: '导出当前对话 Markdown', accelerator: 'CmdOrCtrl+Shift+E', click: () => mainWindow && mainWindow.webContents.send('menu:action', 'export-md') },
        { type: 'separator' },
        { label: '设置', accelerator: 'CmdOrCtrl+,', click: () => mainWindow && mainWindow.webContents.send('menu:action', 'open-settings') },
        { type: 'separator' },
        { role: 'quit', label: '退出' }
      ]
    },
    {
      label: '编辑',
      role: 'editMenu',
      submenu: [
        { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
        { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '显示/隐藏侧边栏', accelerator: 'CmdOrCtrl+B', click: () => mainWindow && mainWindow.webContents.send('menu:action', 'toggle-sidebar') },
        { role: 'resetZoom', label: '实际大小' }, { role: 'zoomIn', label: '放大' }, { role: 'zoomOut', label: '缩小' },
        { type: 'separator' }, { role: 'toggleDevTools', label: '开发者工具' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 920,
    minHeight: 600,
    title: 'DeepSeek',
    backgroundColor: '#FFFFFF',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'dist', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'dist', 'index.html'));

  // Intercept target=_blank links so external pages open in system browser, not new Electron windows.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.on('close', () => {
    if (store) store.flushChats();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function registerIpc() {
  ipcMain.handle('bootstrap:get', () => ({
    settings: store.settings,
    keyMeta: store.keyMeta(),
    chats: store.chats,
    version: app.getVersion(),
    platform: process.platform
  }));

  ipcMain.handle('settings:save', (e, { settings, keyUpdates } = {}) => {
    if (settings && typeof settings === 'object') {
      store.settings = { ...store.settings, ...settings };
      store.saveSettingsSync();
    }
    if (Array.isArray(keyUpdates)) {
      for (const ku of keyUpdates) {
        if (ku && ku.baseUrl) store.setKey(ku.baseUrl, ku.key);
      }
    }
    return { ok: true, settings: store.settings, keyMeta: store.keyMeta() };
  });

  ipcMain.handle('chats:save', (e, chats) => {
    store.saveChatsDebounced(chats);
    return { ok: true };
  });

  ipcMain.handle('chat:start', (e, payload) => runChatStream(e, payload));
  ipcMain.handle('chat:stop', (e, { requestId } = {}) => {
    const rec = activeChats.get(requestId);
    if (rec) {
      rec.aborted = true;
      rec.controller.abort();
    }
    return { ok: true };
  });

  ipcMain.handle('models:list', async (e, { baseUrl }) => {
    try { return { ok: true, models: await fetchModelList(baseUrl) }; }
    catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('connection:test', async (e, { baseUrl }) => {
    try {
      const models = await fetchModelList(baseUrl);
      return { ok: true, models, message: `连接成功！检测到 ${models.length} 个可用模型` };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  ipcMain.handle('ollama:detect', async (e, { baseUrl } = {}) => {
    const url = P.normalizeBaseUrl(baseUrl || store.settings.ollamaUrl || 'http://127.0.0.1:11434/v1');
    const root = url.replace(/\/v1$/, '');
    try {
      const res = await fetchWithTimeout(`${root}/api/tags`, {}, 5000);
      if (res.ok) {
        const j = await res.json();
        const models = (j.models || []).map((m) => ({
          name: m.name || m.model,
          sizeText: formatBytes(m.size),
          paramSize: m.details && m.details.parameter_size ? m.details.parameter_size : '',
          quant: m.details && m.details.quantization_level ? m.details.quantization_level : ''
        }));
        return { ok: true, baseUrl: url, models };
      }
    } catch (_) {}
    try {
      const models = await fetchModelList(url);
      return { ok: true, baseUrl: url, models: models.map((m) => ({ name: m.id })) };
    } catch (err) {
      return { ok: false, error: '未检测到运行中的 Ollama 服务（' + root + '）。请先安装并启动 Ollama。' };
    }
  });

  ipcMain.handle('hf:search', async (e, { query, filterGGUF = true, sort = 'downloads', limit = 30, skip = 0 }) => {
    try {
      const params = new URLSearchParams();
      if (query && String(query).trim()) params.set('search', String(query).trim());
      if (filterGGUF) params.set('filter', 'gguf');
      params.set('sort', sort || 'downloads');
      params.set('direction', '-1');
      params.set('limit', String(Math.min(Math.max(Number(limit) || 30, 1), 100)));
      if (Number(skip) > 0) params.set('skip', String(Number(skip)));
      const { data, host } = await hfGetJson('/api/models?' + params.toString());
      return {
        ok: true,
        host: host.api,
        items: (Array.isArray(data) ? data : []).map((m) => ({
          id: m.id,
          downloads: m.downloads || 0,
          likes: m.likes || 0,
          lastModified: m.lastModified || '',
          tags: m.tags || []
        }))
      };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('hf:repo-files', async (e, { repo, revision = 'main' }) => {
    try {
      const cleanRepo = String(repo || '').trim().replace(/^https?:\/\/(huggingface\.co|hf-mirror\.com)\//i, '').replace(/^\/+|\/+$/g, '');
      if (!/^[^/]+\/[^/]+$/.test(cleanRepo)) throw new Error('模型仓库格式应为「作者/仓库名」，例如 bartowski/Qwen2.5-3B-Instruct-GGUF');
      const rev = encodeURIComponent(revision || 'main');
      const { data, host } = await hfGetJson(`/api/models/${cleanRepo}?blobs=true`);
      const files = (data.siblings || []).map((s) => {
        const rel = s.rfilename;
        const encRel = rel.split('/').map(encodeURIComponent).join('/');
        const dlHost = store.settings.mirrorMode === 'official' ? 'https://huggingface.co' : host.dl;
        return {
          path: rel,
          name: rel.split('/').pop(),
          dir: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '',
          size: s.size || 0,
          sizeText: s.size ? formatBytes(s.size) : '未知大小',
          isGGUF: /\.gguf$/i.test(rel),
          url: `${host.dl}/${cleanRepo}/resolve/${rev}/${encRel}`,
          officialUrl: `https://huggingface.co/${cleanRepo}/resolve/${rev}/${encRel}`
        };
      });
      return { ok: true, repo: cleanRepo, cardData: data.cardData || {}, files, host: host.api };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('local:status', () => localEngine.status());
  ipcMain.handle('local:ensure-engine', async (e, opts) => {
    try { return await localEngine.ensureEngine(opts || {}); }
    catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('local:download-model', async (e, { modelId }) => {
    try { return await localEngine.downloadModel(modelId); }
    catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('local:download-url', async (e, { url, fileName, expectedSize = 0, repo = '', keyId = '' }) => {
    try {
      if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('下载链接必须以 http:// 或 https:// 开头');
      const safeName = String(fileName || '').split(/[\\/]/).pop().replace(/[^\w.\-\u4e00-\u9fa5()（）\[\]]/g, '_');
      if (!safeName) throw new Error('无法识别文件名');
      const dest = localEngine.modelTargetPath(safeName);
      if (fs.existsSync(dest) && expectedSize && fs.statSync(dest).size === expectedSize) {
        return { ok: true, path: dest, already: true };
      }
      const urls = [url];
      if (store.settings.mirrorMode !== 'official' && /huggingface\.co/.test(url)) {
        urls.unshift(url.replace('https://huggingface.co', 'https://hf-mirror.com'));
      } else if (store.settings.mirrorMode === 'official' && /hf-mirror\.com/.test(url)) {
        urls.unshift(url.replace('https://hf-mirror.com', 'https://huggingface.co'));
      }
      return await localEngine.downloadFile({
        key: `url:${keyId || crypto.createHash('md5').update(safeName).digest('hex').slice(0, 8)}`,
        kind: 'model',
        label: safeName,
        urls,
        destPath: dest,
        expectedSize: Number(expectedSize) || 0,
        resume: true
      });
    } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('local:pause', (e, { key }) => localEngine.pauseDownload(key));
  ipcMain.handle('local:cancel', (e, { key, removePartial }) => localEngine.cancelDownload(key, removePartial));
  ipcMain.handle('local:start-server', async (e, opts) => {
    try { return await localEngine.startServer(opts || {}); }
    catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('local:stop-server', () => localEngine.stopServer());
  ipcMain.handle('local:delete-model', async (e, { fileName }) => {
    try { return await localEngine.deleteModel(fileName); }
    catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('local:pick-model-dir', async () => {
    const r = await dialog.showOpenDialog(mainWindow, { title: '选择开源模型保存目录', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths.length) return { ok: false };
    store.settings.modelDir = r.filePaths[0];
    store.saveSettingsSync();
    return { ok: true, modelDir: r.filePaths[0] };
  });
  ipcMain.handle('local:add-external-model', async () => {
    const r = await dialog.showOpenDialog(mainWindow, { title: '选择本地已有的 GGUF 模型文件', filters: [{ name: 'GGUF 模型文件', extensions: ['gguf'] }], properties: ['openFile', 'multiSelections'] });
    if (r.canceled || !r.filePaths.length) return { ok: false };
    const cur = Array.isArray(store.settings.extraModelPaths) ? store.settings.extraModelPaths : [];
    for (const p of r.filePaths) if (!cur.includes(p)) cur.push(p);
    store.settings.extraModelPaths = cur;
    store.saveSettingsSync();
    return { ok: true, paths: cur };
  });
  ipcMain.handle('local:remove-external', (e, { modelPath }) => {
    const cur = Array.isArray(store.settings.extraModelPaths) ? store.settings.extraModelPaths : [];
    store.settings.extraModelPaths = cur.filter((p) => p !== modelPath);
    store.saveSettingsSync();
    return { ok: true };
  });
  ipcMain.handle('local:open-model-dir', async () => {
    const d = localEngine.getModelDir();
    await fsp.mkdir(d, { recursive: true });
    return shell.openPath(d);
  });
  ipcMain.handle('app:open-data-dir', () => shell.openPath(app.getPath('userData')));
  ipcMain.handle('local:show-file', (e, { modelPath }) => {
    if (modelPath) shell.showItemInFolder(modelPath);
  });
  ipcMain.handle('app:pick-attachments', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: '添加图片或文本文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '支持的文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'txt', 'md', 'markdown', 'json', 'csv', 'py', 'js', 'ts', 'html', 'css', 'xml', 'yaml', 'yml', 'log', 'c', 'cpp', 'h', 'java', 'sql', 'sh'] },
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (r.canceled) return [];
    const out = [];
    for (const p of r.filePaths.slice(0, 10)) {
      try {
        const st = await fsp.stat(p);
        const ext = path.extname(p).toLowerCase().replace('.', '');
        const isImg = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
        if (isImg) {
          if (st.size > 20 * 1024 * 1024) continue;
          const buf = await fsp.readFile(p);
          out.push({ kind: 'image', name: path.basename(p), dataUrl: `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${buf.toString('base64')}` });
        } else {
          if (st.size > 1024 * 1024) {
            const buf = await fsp.readFile(p);
            out.push({ kind: 'file', name: path.basename(p), content: buf.slice(0, 200 * 1024).toString('utf8') + '\n（文件过大，仅截取前 200KB）' });
          } else {
            const content = await fsp.readFile(p, 'utf8');
            out.push({ kind: 'file', name: path.basename(p), content });
          }
        }
      } catch (_) {}
    }
    return out;
  });
  ipcMain.handle('app:open-external', (e, { url }) => {
    if (/^https?:\/\//i.test(String(url || ''))) shell.openExternal(url);
  });
  ipcMain.handle('export:markdown', async (e, { markdown, fileName }) => {
    const r = await dialog.showSaveDialog(mainWindow, {
      title: '导出对话为 Markdown',
      defaultPath: (fileName || '对话记录') + '.md',
      filters: [{ name: 'Markdown 文件', extensions: ['md'] }]
    });
    if (r.canceled || !r.filePath) return { ok: false };
    await fsp.writeFile(r.filePath, markdown, 'utf8');
    return { ok: true, path: r.filePath };
  });
  ipcMain.handle('export:all', async (e, { json }) => {
    const r = await dialog.showSaveDialog(mainWindow, {
      title: '导出全部对话备份',
      defaultPath: `deepseek-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON 备份', extensions: ['json'] }]
    });
    if (r.canceled || !r.filePath) return { ok: false };
    await fsp.writeFile(r.filePath, json, 'utf8');
    return { ok: true, path: r.filePath };
  });
  ipcMain.handle('import:all', async () => {
    const r = await dialog.showOpenDialog(mainWindow, { title: '选择之前导出的 JSON 备份', filters: [{ name: 'JSON 备份', extensions: ['json'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths.length) return { ok: false };
    try {
      const text = await fsp.readFile(r.filePaths[0], 'utf8');
      const data = JSON.parse(text);
      const chats = Array.isArray(data) ? data : (Array.isArray(data.chats) ? data.chats : null);
      if (!chats) throw new Error('备份文件格式不正确');
      const valid = chats.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages));
      return { ok: true, chats: valid };
    } catch (err) { return { ok: false, error: err.message }; }
  });
}

app.whenReady().then(() => {
  store = new Store();
  localEngine = new LocalEngineManager(app, () => mainWindow, () => store.settings, () => store.saveSettingsSync());
  registerIpc();
  buildMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', async () => {
  if (store) store.flushChats();
  if (localEngine) {
    try { await localEngine.stopServer(); } catch (_) {}
  }
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (store) store.flushChats();
});
