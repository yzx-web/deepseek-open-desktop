(function () {
  'use strict';

  function normalizeBaseUrl(baseUrl) {
    let u = String(baseUrl || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    u = u.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
    return u;
  }
  function isOfficialDeepSeek(baseUrl) {
    try { const h = new URL(normalizeBaseUrl(baseUrl)).hostname; return h === 'deepseek.com' || h.endsWith('.deepseek.com'); }
    catch (_) { return false; }
  }
  function modelSupportsImages(baseUrl, model) {
    if (isOfficialDeepSeek(baseUrl)) return /flash/i.test(model) && !/pro/i.test(model);
    return true;
  }
  function getActiveVersion(msg) {
    if (msg && Array.isArray(msg.versions) && msg.versions.length) {
      const idx = Math.min(Math.max(0, msg.versionIndex || 0), msg.versions.length - 1);
      return msg.versions[idx] || msg.versions[0];
    }
    return msg || {};
  }
  function buildHistory(messages, { baseUrl, systemPrompt, contextTurns, allowImages }) {
    const official = isOfficialDeepSeek(baseUrl);
    const out = [];
    if (systemPrompt && systemPrompt.trim()) out.push({ role: 'system', content: systemPrompt.trim() });
    const list = (messages || []).filter((m) => {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) return false;
      const v = getActiveVersion(m);
      return (v.content && v.content.trim()) || (official && v.server_tool_calls && v.server_tool_calls.length) || (m.role === 'user' && ((m.images && m.images.length) || (m.files && m.files.length)));
    });
    let slice = list;
    if (contextTurns > 0) {
      let seen = 0, cut = 0;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].role === 'user') seen++;
        if (seen > contextTurns) { cut = i + 1; break; }
      }
      slice = list.slice(cut);
    }
    for (const m of slice) {
      if (m.role === 'user') {
        let text = String(m.content || '').trim();
        for (const f of m.files || []) text += `\n\n【附件文件：${f.name || '文件'}】\n${f.content}\n【文件结束】`;
        const imgs = m.images || [];
        if (allowImages && imgs.length) {
          out.push({ role: 'user', content: [{ type: 'text', text: text || '请描述这张图片' }, ...imgs.map((im) => ({ type: 'image_url', image_url: { url: im.dataUrl } }))] });
        } else out.push({ role: 'user', content: text });
      } else {
        const v = getActiveVersion(m);
        const item = { role: 'assistant', content: String(v.content || '') };
        if (official && Array.isArray(v.server_tool_calls) && v.server_tool_calls.length) item.server_tool_calls = v.server_tool_calls;
        out.push(item);
      }
    }
    return out;
  }

  function buildRequestBody(opts) {
    const { baseUrl, model, messages, thinking, effort, webSearch, temperature, systemPrompt, contextTurns, titleEnabled, stream, allowImages } = opts;
    const official = isOfficialDeepSeek(baseUrl);
    const body = {
      model: String(model || '').trim(),
      messages: buildHistory(messages, { baseUrl, systemPrompt, contextTurns: Number(contextTurns) || 0, allowImages }),
      stream: stream !== false
    };
    if (official) {
      body.thinking = { type: thinking ? 'enabled' : 'disabled' };
      if (thinking) body.reasoning_effort = ['low', 'high', 'max'].includes(effort) ? effort : 'high';
      else if (typeof temperature === 'number') body.temperature = temperature;
      if (webSearch) body.tools = [{ type: 'deepseek_web_search', name: 'deepseek_web_search' }, { type: 'deepseek_read_url', name: 'deepseek_read_url' }];
      if (titleEnabled) body.title = { enabled: true };
    } else if (typeof temperature === 'number') {
      body.temperature = temperature;
    }
    return body;
  }

  function friendlyHttpError(status, bodyText) {
    let serverMsg = '';
    try {
      const j = JSON.parse(bodyText);
      if (j && j.error) serverMsg = typeof j.error === 'string' ? j.error : (j.error.message || JSON.stringify(j.error));
      else if (j && j.message) serverMsg = j.message;
    } catch (_) { serverMsg = String(bodyText || '').slice(0, 260); }
    const map = {
      400: '请求被拒绝（HTTP 400），可能是参数不兼容、模型名错误或触发安全审核。',
      401: 'API Key 无效或未授权（HTTP 401），请在「模型与开源中心」检查密钥。',
      402: '账户余额不足（HTTP 402），请充值或改用本地开源模型免费使用。',
      403: '没有访问权限（HTTP 403）。',
      404: '接口或模型不存在（HTTP 404），请检查接口地址与模型名称。',
      429: '请求过于频繁或并发超限（HTTP 429），请稍后重试。',
      500: '服务器内部错误（HTTP 500）。',
      503: '服务繁忙或本地模型仍在加载（HTTP 503），请稍候再试。'
    };
    const base = map[status] || `请求失败（HTTP ${status}）`;
    return serverMsg ? `${base}\n详情：${serverMsg}` : base;
  }

  function formatBytes(n) {
    if (!n || n < 0) return '未知大小';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0, v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v >= 100 || i === 0 ? 0 : v >= 10 ? 1 : 2)} ${units[i]}`;
  }

  // ---------------- Web (Browser) Transport ----------------

  const DEFAULT_WEB_SETTINGS = {
    provider: 'ollama', // web defaults to Ollama / local server direct chat
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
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
    ctxSize: 4096,
    sidebarCollapsed: false
  };

  function makeWebTransport() {
    const LS_S = 'ds_web_settings_v1';
    const LS_K = 'ds_web_keys_v1';
    const LS_C = 'ds_web_chats_v1';
    let keyMap = {};
    try { keyMap = JSON.parse(localStorage.getItem(LS_K) || '{}'); } catch (_) {}
    const aborts = new Map();

    function readChats() {
      try { return JSON.parse(localStorage.getItem(LS_C) || '[]'); } catch (_) { return []; }
    }

    function buildHeaders(baseUrl) {
      const h = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
      const key = keyMap[normalizeBaseUrl(baseUrl)];
      if (key) h.Authorization = 'Bearer ' + key;
      return h;
    }

    return {
      mode: 'web',
      isElectron: false,
      async init() {
        let saved = {};
        try { saved = JSON.parse(localStorage.getItem(LS_S) || '{}'); } catch (_) {}
        const settings = { ...DEFAULT_WEB_SETTINGS, ...saved };
        const keyMeta = {};
        for (const [k, v] of Object.entries(keyMap)) if (v) keyMeta[k] = { hasKey: true, last4: String(v).slice(-4) };
        return { settings, keyMeta, chats: readChats(), version: '1.0.0-web' };
      },
      async saveSettings(patch, keyUpdates) {
        const cur = JSON.parse(localStorage.getItem(LS_S) || '{}');
        const merged = { ...DEFAULT_WEB_SETTINGS, ...cur, ...patch };
        localStorage.setItem(LS_S, JSON.stringify(merged));
        for (const ku of keyUpdates || []) {
          if (!ku || !ku.baseUrl) continue;
          const norm = normalizeBaseUrl(ku.baseUrl);
          if (ku.key && String(ku.key).trim()) keyMap[norm] = String(ku.key).trim();
          else delete keyMap[norm];
        }
        localStorage.setItem(LS_K, JSON.stringify(keyMap));
        const keyMeta = {};
        for (const [k, v] of Object.entries(keyMap)) if (v) keyMeta[k] = { hasKey: true, last4: String(v).slice(-4) };
        return { ok: true, settings: merged, keyMeta };
      },
      async saveChats(chats) {
        try {
          localStorage.setItem(LS_C, JSON.stringify(chats));
          return { ok: true };
        } catch (err) {
          return { ok: false, error: '浏览器本地存储空间已满（建议导出备份或清理包含大量图片的旧对话）。' };
        }
      },
      startChat(payload, onEvent) {
        const { requestId, baseUrl: rawBase, model, messages, thinking, effort, webSearch, temperature, systemPrompt, contextTurns, titleEnabled, stream } = payload;
        const baseUrl = normalizeBaseUrl(rawBase);
        const ctrl = new AbortController();
        aborts.set(requestId, ctrl);
        const official = isOfficialDeepSeek(baseUrl);
        const allowImages = official ? modelSupportsImages(baseUrl, model) : true;
        const body = buildRequestBody({ baseUrl, model, messages, thinking, effort, webSearch: official && webSearch, temperature, systemPrompt, contextTurns, titleEnabled: official && titleEnabled, stream: stream !== false, allowImages });

        let content = '', reasoning = '';
        let insideTag = false, pendingTag = '';
        const stepThink = (chunkText) => {
          pendingTag += chunkText;
          while (pendingTag) {
            if (!insideTag) {
              const idx = pendingTag.indexOf('<think>');
              if (idx !== -1) { if (idx) emitDelta(pendingTag.slice(0, idx)); pendingTag = pendingTag.slice(idx + 7); insideTag = true; continue; }
              let hold = 0;
              for (let k = Math.min(6, pendingTag.length); k >= 1; k--) if ('<think>'.startsWith(pendingTag.slice(-k))) { hold = k; break; }
              emitDelta(pendingTag.slice(0, pendingTag.length - hold)); pendingTag = pendingTag.slice(pendingTag.length - hold); break;
            } else {
              const idx = pendingTag.indexOf('</think>');
              if (idx !== -1) { if (idx) emitReason(pendingTag.slice(0, idx)); pendingTag = pendingTag.slice(idx + 8); insideTag = false; continue; }
              let hold = 0;
              for (let k = Math.min(7, pendingTag.length); k >= 1; k--) if ('</think>'.startsWith(pendingTag.slice(-k))) { hold = k; break; }
              emitReason(pendingTag.slice(0, pendingTag.length - hold)); pendingTag = pendingTag.slice(pendingTag.length - hold); break;
            }
          }
        };
        const emitReason = (t) => { if (t) { reasoning += t; onEvent({ type: 'reasoning', text: t }); } };
        const emitDelta = (t) => { if (t) { content += t; onEvent({ type: 'delta', text: t }); } };

        let serverToolCalls = null, usage = null, titleSeen = '';
        const annotations = [];

        const handleDelta = (d, ch) => {
          if (!d) return;
          const rt = d.reasoning_content || d.reasoning || '';
          if (rt) emitReason(rt);
          if (typeof d.content === 'string' && d.content) stepThink(d.content);
          if (d.title) { titleSeen = String(d.title).trim(); onEvent({ type: 'title', title: titleSeen }); }
          if (Array.isArray(d.server_tool_calls) && official) serverToolCalls = d.server_tool_calls;
          if (Array.isArray(d.annotations)) {
            for (const a of d.annotations) {
              const u = a.url || (a.url_citation && a.url_citation.url);
              if (u && !annotations.some((x) => (x.url || (x.url_citation && x.url_citation.url)) === u)) annotations.push(a);
            }
          }
        };
        const handleChunk = (obj) => {
          if (!obj) return;
          if (obj.error) throw new Error('流式生成中途出错：' + (obj.error.message || JSON.stringify(obj.error)));
          if (obj.usage) usage = obj.usage;
          if (obj.title) onEvent({ type: 'title', title: String(obj.title).trim() });
          for (const ch of obj.choices || []) {
            if (ch.server_tool_event) onEvent({ type: 'serverTool', event: ch.server_tool_event });
            handleDelta(ch.delta, ch);
            if (ch.message) handleDelta(ch.message, ch);
          }
        };

        return (async () => {
          try {
            const headers = { 'Content-Type': 'application/json', 'Accept': body.stream ? 'text/event-stream' : 'application/json' };
            const key = keyMap[baseUrl];
            if (key) headers.Authorization = 'Bearer ' + key;
            const res = await fetch(baseUrl + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
            if (!res.ok) throw new Error(friendlyHttpError(res.status, await res.text().catch(() => '')));

            if (body.stream) {
              const reader = res.body.getReader();
              const dec = new TextDecoder('utf-8');
              let buf = '', doneFlag = false;
              const consume = (lineRaw) => {
                const line = lineRaw.trim();
                if (!line || line.startsWith(':') || line.startsWith('event:') || !line.startsWith('data:')) return;
                const s = line.slice(5).trim();
                if (s === '[DONE]') { doneFlag = true; return; }
                let j; try { j = JSON.parse(s); } catch (_) { return; }
                handleChunk(j);
              };
              while (!doneFlag) {
                const { done, value } = await reader.read();
                if (done) break;
                buf += dec.decode(value, { stream: true });
                let i;
                while ((i = buf.indexOf('\n')) !== -1) { consume(buf.slice(0, i)); buf = buf.slice(i + 1); }
              }
              buf += dec.decode();
              if (buf.trim()) consume(buf);
            } else {
              const txt = await res.text();
              handleChunk(JSON.parse(txt));
            }
            const rest = pendingTag;
            pendingTag = '';
            if (rest) (insideTag ? emitReason(rest) : emitDelta(rest));
            aborts.delete(requestId);
            onEvent({ type: 'done', serverToolCalls, annotations, usage });
            return { ok: true };
          } catch (err) {
            aborts.delete(requestId);
            if (ctrl.signal.aborted) { onEvent({ type: 'stopped' }); return { ok: true, stopped: true }; }
            let msg = err && err.message ? err.message : String(err);
            if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
              msg = `浏览器无法连接到 ${baseUrl}。\n常见原因与解决办法：\n1）本地模型服务未启动：请先运行 Ollama 或 llama-server。\n2）浏览器跨域限制：若使用 Ollama，请设置环境变量 OLLAMA_ORIGINS=* 后重启 Ollama（下方「连接帮助」有复制命令）。\n3）首次连接时浏览器若弹出「访问本地网络设备」权限提示，请点击「允许」。`;
            }
            onEvent({ type: 'error', error: msg });
            return { ok: false, error: msg };
          }
        })();
      },
      async stopChat(requestId) {
        const ctrl = aborts.get(requestId);
        if (ctrl) ctrl.abort();
        return { ok: true };
      },
      async listModels(baseUrl) {
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 12000);
          const res = await fetch(normalizeBaseUrl(baseUrl) + '/models', { headers: buildHeaders(baseUrl), signal: ctrl.signal });
          clearTimeout(t);
          const text = await res.text();
          if (!res.ok) throw new Error(friendlyHttpError(res.status, text));
          const data = JSON.parse(text);
          const arr = Array.isArray(data.data) ? data.data : [];
          return { ok: true, models: arr.map((m) => ({ id: m.id })).filter((m) => m.id) };
        } catch (e) {
          return { ok: false, error: e.message + (/Failed to fetch/i.test(e.message) ? '（可能受浏览器跨域或本地服务未启动影响）' : '') };
        }
      },
      async testConnection(baseUrl) {
        const r = await this.listModels(baseUrl);
        if (r.ok) return { ...r, message: `连接成功！检测到 ${r.models.length} 个可用模型` };
        return r;
      },
      async detectOllama(baseUrl) {
        const root = normalizeBaseUrl(baseUrl || 'http://127.0.0.1:11434/v1').replace(/\/v1$/, '');
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 5000);
          const res = await fetch(root + '/api/tags', { signal: ctrl.signal });
          clearTimeout(t);
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const j = await res.json();
          return { ok: true, baseUrl: root + '/v1', models: (j.models || []).map((m) => ({ name: m.name || m.model, sizeText: formatBytes(m.size), paramSize: (m.details && m.details.parameter_size) || '' })) };
        } catch (_) {
          return { ok: false, error: '未连接上本机 Ollama（' + root + '）。请确认 Ollama 已启动；若是在线网页，还需设置 OLLAMA_ORIGINS=* 允许网页跨域访问。' };
        }
      },
      async hfSearch({ query, filterGGUF = true, sort = 'downloads', limit = 30, skip = 0 }) {
        try {
          const params = new URLSearchParams();
          if (query && String(query).trim()) params.set('search', String(query).trim());
          if (filterGGUF) params.set('filter', 'gguf');
          params.set('sort', sort || 'downloads');
          params.set('direction', '-1');
          params.set('limit', String(limit || 30));
          if (skip > 0) params.set('skip', String(skip));
          const res = await fetch('https://hf-mirror.com/api/models?' + params.toString(), { signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined });
          if (!res.ok) throw new Error('模型搜索接口返回 HTTP ' + res.status);
          const data = await res.json();
          return { ok: true, host: 'hf-mirror.com', items: (data || []).map((m) => ({ id: m.id, downloads: m.downloads || 0, likes: m.likes || 0, lastModified: m.lastModified || '', tags: m.tags || [] })) };
        } catch (e) { return { ok: false, error: '搜索开源模型库失败：' + (e.message || String(e)) }; }
      },
      async hfRepoFiles({ repo }) {
        try {
          const cleanRepo = String(repo || '').trim().replace(/^https?:\/\/(huggingface\.co|hf-mirror\.com)\//i, '').replace(/^\/+|\/+$/g, '');
          if (!/^[^/]+\/[^/]+$/.test(cleanRepo)) throw new Error('仓库格式应为「作者/仓库名」，例如 Qwen/Qwen2.5-7B-Instruct-GGUF');
          const res = await fetch(`https://hf-mirror.com/api/models/${cleanRepo}?blobs=true`, { signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined });
          if (!res.ok) throw new Error('获取文件列表失败（HTTP ' + res.status + '），请检查仓库名是否存在或为公开仓库');
          const data = await res.json();
          const files = (data.siblings || []).map((s) => {
            const rel = s.rfilename;
            const enc = rel.split('/').map(encodeURIComponent).join('/');
            return {
              path: rel,
              name: rel.split('/').pop(),
              size: s.size || 0,
              sizeText: formatBytes(s.size),
              isGGUF: /\.gguf$/i.test(rel),
              url: `https://hf-mirror.com/${cleanRepo}/resolve/main/${enc}`,
              officialUrl: `https://huggingface.co/${cleanRepo}/resolve/main/${enc}`
            };
          });
          return { ok: true, repo: cleanRepo, files, cardData: data.cardData || {} };
        } catch (e) { return { ok: false, error: e.message || String(e) }; }
      },
      browserDownload(url, fileName) {
        const a = document.createElement('a');
        a.href = url;
        if (fileName) a.download = fileName;
        a.target = '_blank';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 1000);
      },
      pickAttachments() {
        return new Promise((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.multiple = true;
          input.accept = 'image/*,.txt,.md,.markdown,.json,.csv,.py,.js,.ts,.html,.css,.xml,.yaml,.yml,.log,.c,.cpp,.h,.java,.sql,.sh';
          input.onchange = async () => {
            const files = Array.from(input.files || []).slice(0, 10);
            const out = [];
            for (const f of files) {
              const item = await readBrowserFile(f);
              if (item) out.push(item);
            }
            resolve(out);
          };
          input.click();
        });
      },
      openExternal(url) {
        if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener');
      },
      async exportMarkdown(markdown, fileName) {
        downloadTextBlob(markdown, (fileName || '对话记录') + '.md', 'text/markdown;charset=utf-8');
        return { ok: true };
      },
      async exportAll(json) {
        downloadTextBlob(json, `deepseek-web-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
        return { ok: true };
      },
      async importAll() {
        return new Promise((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.json,application/json';
          input.onchange = async () => {
            const f = input.files && input.files[0];
            if (!f) { resolve({ ok: false }); return; }
            try {
              const data = JSON.parse(await f.text());
              const chats = Array.isArray(data) ? data : data.chats;
              if (!Array.isArray(chats)) throw new Error('备份文件格式不正确');
              resolve({ ok: true, chats: chats.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages)) });
            } catch (e) { resolve({ ok: false, error: e.message }); }
          };
          input.click();
        });
      }
    };
  }

  function downloadTextBlob(text, name, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
  }

  function readBrowserFile(file) {
    return new Promise((resolve) => {
      if (file.size > 20 * 1024 * 1024) { resolve(null); return; }
      const isImg = /^image\//i.test(file.type) || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
      const reader = new FileReader();
      if (isImg) {
        reader.onload = () => {
          // Downscale large images via canvas to keep storage & payload lean
          const img = new Image();
          img.onload = () => {
            const maxDim = 1280;
            let w = img.width, h = img.height;
            if (Math.max(w, h) > maxDim) {
              const r = maxDim / Math.max(w, h); w = Math.round(w * r); h = Math.round(h * r);
            }
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);
            resolve({ kind: 'image', name: file.name, dataUrl: canvas.toDataURL('image/jpeg', 0.86) });
          };
          img.onerror = () => resolve({ kind: 'image', name: file.name, dataUrl: reader.result });
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      } else {
        reader.onload = () => {
          let txt = String(reader.result || '');
          if (txt.length > 200 * 1024) txt = txt.slice(0, 200 * 1024) + '\n（内容过长，已截取前 200KB）';
          resolve({ kind: 'file', name: file.name, content: txt });
        };
        reader.readAsText(file, 'utf-8');
      }
    });
  }

  function makeElectronTransport() {
    const api = window.dsNative;
    return {
      mode: 'electron',
      isElectron: true,
      ...api,
      init: () => api.bootstrap(),
      startChat(payload, onEvent) {
        return new Promise((resolve) => {
          let finished = false;
          const off = api.onChatEvent((ev) => {
            if (!ev || ev.requestId !== payload.requestId) return;
            onEvent(ev);
            if (ev.type === 'done' || ev.type === 'stopped' || ev.type === 'error') {
              finished = true;
              off();
              resolve(ev.type === 'done' ? { ok: true } : { ok: false, stopped: ev.type === 'stopped', error: ev.error });
            }
          });
          api.startChat(payload).catch((err) => {
            if (finished) return;
            finished = true;
            off();
            const msg = (err && err.message) ? err.message : String(err);
            onEvent({ type: 'error', error: msg });
            resolve({ ok: false, error: msg });
          });
        });
      },
      subscribeLocal(cb) { return api.onLocalEvent(cb); },
      subscribeMenu(cb) { return api.onMenuAction(cb); },
      readBrowserFile
    };
  }

  window.createDSTransport = function () {
    return window.dsNative ? makeElectronTransport() : makeWebTransport();
  };
})();
