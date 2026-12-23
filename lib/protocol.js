'use strict';

function normalizeBaseUrl(baseUrl) {
  let u = String(baseUrl || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  u = u.replace(/\/+$/, '');
  u = u.replace(/\/chat\/completions$/i, '');
  u = u.replace(/\/+$/, '');
  return u;
}

function chatCompletionsUrl(baseUrl) {
  return normalizeBaseUrl(baseUrl) + '/chat/completions';
}

function modelsUrl(baseUrl) {
  return normalizeBaseUrl(baseUrl) + '/models';
}

function isOfficialDeepSeek(baseUrl) {
  try {
    const u = new URL(normalizeBaseUrl(baseUrl));
    return u.hostname === 'deepseek.com' || u.hostname.endsWith('.deepseek.com');
  } catch (_) {
    return false;
  }
}

function isOllamaUrl(baseUrl) {
  return /:11434(\/|$)/.test(normalizeBaseUrl(baseUrl));
}

function getActiveVersion(msg) {
  if (msg && Array.isArray(msg.versions) && msg.versions.length) {
    const idx = Math.min(Math.max(0, msg.versionIndex || 0), msg.versions.length - 1);
    return msg.versions[idx] || msg.versions[0];
  }
  return msg || {};
}

function buildUserText(msg) {
  let text = String(msg.content || '').trim();
  const files = Array.isArray(msg.files) ? msg.files : [];
  for (const f of files) {
    if (!f || typeof f.content !== 'string') continue;
    text += `\n\n【附件文件：${f.name || '未命名.txt'}】\n${f.content}\n【文件结束】`;
  }
  return text;
}

function modelSupportsImages(baseUrl, model) {
  const official = isOfficialDeepSeek(baseUrl);
  if (official) {
    return /flash/i.test(String(model || '')) && !/pro/i.test(String(model || ''));
  }
  return !/text-only/i.test(String(model || ''));
}

function buildHistoryMessages(messages, opts = {}) {
  const { baseUrl = '', systemPrompt = '', contextTurns = 0, allowImages = false } = opts;
  const official = isOfficialDeepSeek(baseUrl);
  const out = [];
  if (systemPrompt && String(systemPrompt).trim()) {
    out.push({ role: 'system', content: String(systemPrompt).trim() });
  }

  const list = (Array.isArray(messages) ? messages : []).filter((m) => {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return false;
    const v = getActiveVersion(m);
    const hasContent = typeof v.content === 'string' && v.content.trim().length > 0;
    const hasTools = official && Array.isArray(v.server_tool_calls) && v.server_tool_calls.length > 0;
    const hasFilesOrImages = m.role === 'user' && ((m.files && m.files.length) || (m.images && m.images.length));
    return hasContent || hasTools || hasFilesOrImages;
  });

  let slice = list;
  const turns = Number(contextTurns) || 0;
  if (turns > 0) {
    let userSeen = 0;
    let cut = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === 'user') userSeen++;
      if (userSeen > turns) { cut = i + 1; break; }
    }
    slice = list.slice(cut);
  }

  for (const m of slice) {
    const v = getActiveVersion(m);
    if (m.role === 'user') {
      const text = buildUserText(m);
      const imgs = Array.isArray(m.images) ? m.images : [];
      if (allowImages && imgs.length > 0) {
        const content = [];
        content.push({ type: 'text', text: text || '请描述这张图片' });
        for (const im of imgs) {
          if (im && im.dataUrl && /^data:image\//i.test(im.dataUrl)) {
            content.push({ type: 'image_url', image_url: { url: im.dataUrl } });
          }
        }
        out.push({ role: 'user', content });
      } else {
        out.push({ role: 'user', content: text });
      }
    } else {
      const item = { role: 'assistant', content: String(v.content || '') };
      if (official && Array.isArray(v.server_tool_calls) && v.server_tool_calls.length) {
        item.server_tool_calls = v.server_tool_calls;
      }
      out.push(item);
    }
  }
  return out;
}

function buildChatRequest(opts) {
  const {
    baseUrl,
    model,
    messages,
    thinking = false,
    effort = 'high',
    webSearch = false,
    temperature = 0.7,
    systemPrompt = '',
    contextTurns = 0,
    titleEnabled = false,
    stream = true,
    allowImages = false
  } = opts;

  const official = isOfficialDeepSeek(baseUrl);
  const history = buildHistoryMessages(messages, { baseUrl, systemPrompt, contextTurns, allowImages });
  const body = {
    model: String(model || '').trim(),
    messages: history,
    stream: !!stream
  };

  if (official) {
    body.thinking = { type: thinking ? 'enabled' : 'disabled' };
    if (thinking) {
      const validEffort = ['low', 'high', 'max'].includes(effort) ? effort : 'high';
      body.reasoning_effort = validEffort;
    } else if (typeof temperature === 'number' && !Number.isNaN(temperature)) {
      body.temperature = temperature;
    }
    if (webSearch) {
      body.tools = [
        { type: 'deepseek_web_search', name: 'deepseek_web_search' },
        { type: 'deepseek_read_url', name: 'deepseek_read_url' }
      ];
    }
    if (titleEnabled) {
      body.title = { enabled: true };
    }
  } else {
    if (typeof temperature === 'number' && !Number.isNaN(temperature)) {
      body.temperature = temperature;
    }
  }
  return body;
}

// Incremental parser for <think>...</think> tags split across arbitrary chunk boundaries.
function createThinkParser() {
  let inside = false;
  let pending = '';

  function step(text) {
    let reasoning = '';
    let content = '';
    pending += text || '';
    const openTag = '<think>';
    const closeTag = '</think>';

    while (pending.length > 0) {
      if (!inside) {
        const idx = pending.indexOf(openTag);
        if (idx !== -1) {
          content += pending.slice(0, idx);
          pending = pending.slice(idx + openTag.length);
          inside = true;
          continue;
        }
        // Hold back a trailing partial prefix of "<think>"
        let hold = 0;
        const maxHold = Math.min(openTag.length - 1, pending.length);
        for (let k = maxHold; k >= 1; k--) {
          if (openTag.startsWith(pending.slice(-k))) { hold = k; break; }
        }
        const emitLen = pending.length - hold;
        content += pending.slice(0, emitLen);
        pending = pending.slice(emitLen);
        break;
      } else {
        const idx = pending.indexOf(closeTag);
        if (idx !== -1) {
          reasoning += pending.slice(0, idx);
          pending = pending.slice(idx + closeTag.length);
          inside = false;
          continue;
        }
        let hold = 0;
        const maxHold = Math.min(closeTag.length - 1, pending.length);
        for (let k = maxHold; k >= 1; k--) {
          if (closeTag.startsWith(pending.slice(-k))) { hold = k; break; }
        }
        const emitLen = pending.length - hold;
        reasoning += pending.slice(0, emitLen);
        pending = pending.slice(emitLen);
        break;
      }
    }
    return { reasoning, content };
  }

  function flush() {
    const rest = pending;
    pending = '';
    return inside ? { reasoning: rest, content: '' } : { reasoning: '', content: rest };
  }

  return { step, flush };
}

function deriveTitle(text) {
  const clean = String(text || '')
    .replace(/【附件文件：[\s\S]*?】/g, '')
    .replace(/[#*`>\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '新的对话';
  return clean.length > 22 ? clean.slice(0, 22) + '…' : clean;
}

function friendlyHttpError(status, bodyText) {
  let serverMsg = '';
  try {
    const j = JSON.parse(bodyText);
    if (j && j.error) {
      serverMsg = typeof j.error === 'string' ? j.error : (j.error.message || JSON.stringify(j.error));
    } else if (j && j.message) {
      serverMsg = j.message;
    }
  } catch (_) {
    serverMsg = String(bodyText || '').slice(0, 300);
  }
  const map = {
    400: '请求被拒绝（HTTP 400）。可能是参数不兼容、模型名错误或内容触发安全审核。',
    401: 'API Key 无效或未授权（HTTP 401）。请在「开源模型中心 / API 设置」里检查密钥。',
    402: '账户余额不足（HTTP 402）。请到 DeepSeek 开放平台充值，或改用本地开源模型免费使用。',
    403: '没有访问权限（HTTP 403）。请检查 API Key 权限或接口地址。',
    404: '接口或模型不存在（HTTP 404）。请检查接口地址（Base URL）和模型名称。',
    429: '请求过于频繁或并发超限（HTTP 429）。请稍等几秒再试。',
    500: '服务器内部错误（HTTP 500），请稍后重试。',
    503: '模型服务繁忙或未就绪（HTTP 503）。本地模型刚启动时可能仍在加载，请稍候再试；官方接口繁忙也请稍后重试。'
  };
  let msg = map[status] || `请求失败（HTTP ${status}）`;
  if (status === 400 && serverMsg && /Context Exists Risk|Content Exists Risk/i.test(serverMsg)) {
    msg = '输入或对话内容触发了安全审核（Content Exists Risk），请调整表述后再试。';
  }
  return serverMsg ? `${msg}\n详情：${serverMsg}` : msg;
}

function formatMarkdownExport(chat, getActive) {
  const fn = getActive || getActiveVersion;
  const lines = [`# ${chat.title || '未命名对话'}`, '', `> 导出自 DeepSeek 桌面客户端 · ${new Date(chat.createdAt || Date.now()).toLocaleString()}`, ''];
  for (const m of chat.messages || []) {
    const v = fn(m);
    if (m.role === 'user') {
      lines.push('## 我', '', m.content || '', '');
      if (m.files && m.files.length) {
        lines.push(`（附带文件：${m.files.map((f) => f.name).join('、')}）`, '');
      }
    } else {
      lines.push('## DeepSeek', '');
      if (v.reasoning && v.reasoning.trim()) {
        lines.push('<details><summary>深度思考过程</summary>', '', v.reasoning.trim(), '', '</details>', '');
      }
      lines.push(v.content || '', '');
      if (v.sources && v.sources.length) {
        lines.push('参考来源：');
        v.sources.forEach((s, i) => lines.push(`${i + 1}. [${s.title || s.url}](${s.url})`));
        lines.push('');
      }
    }
    lines.push('---', '');
  }
  return lines.join('\n');
}

module.exports = {
  normalizeBaseUrl,
  chatCompletionsUrl,
  modelsUrl,
  isOfficialDeepSeek,
  isOllamaUrl,
  getActiveVersion,
  buildUserText,
  modelSupportsImages,
  buildHistoryMessages,
  buildChatRequest,
  createThinkParser,
  deriveTitle,
  friendlyHttpError,
  formatMarkdownExport
};
