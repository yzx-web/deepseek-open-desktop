(function () {
  'use strict';

  const codeStore = new Map();
  let markedConfigured = false;

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function hashCode(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return 'c' + h.toString(36);
  }

  function highlightCode(code, langRaw) {
    const langMap = { js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', html: 'xml', vue: 'xml', yml: 'yaml', md: 'markdown', rs: 'rust', cs: 'csharp' };
    let lang = String(langRaw || '').trim().toLowerCase().split(/\s+/)[0];
    lang = langMap[lang] || lang;
    if (window.hljs && lang) {
      try {
        if (window.hljs.getLanguage && window.hljs.getLanguage(lang)) {
          return window.hljs.highlight(code, { language: lang }).value;
        }
      } catch (_) {}
    }
    return escapeHtml(code);
  }

  function ensureMarked() {
    if (!window.marked || markedConfigured) return;
    markedConfigured = true;
    try {
      const renderer = new window.marked.Renderer();
      renderer.code = function (arg1, arg2) {
        const isObj = arg1 && typeof arg1 === 'object';
        const code = isObj ? (arg1.text || '') : String(arg1 || '');
        const lang = isObj ? (arg1.lang || '') : String(arg2 || '');
        const cleanLang = String(lang).trim().split(/\s+/)[0] || 'text';
        const id = hashCode(code);
        codeStore.set(id, code);
        if (codeStore.size > 600) {
          const firstKey = codeStore.keys().next().value;
          codeStore.delete(firstKey);
        }
        const label = escapeHtml(cleanLang.toLowerCase());
        return `<div class="code-wrap"><div class="code-head"><span class="code-lang">${label}</span><button type="button" class="code-copy" data-code-id="${id}">${window.DSIcons.copy(13)}<span>复制代码</span></button></div><pre class="code-pre"><code class="hljs">${highlightCode(code, cleanLang)}</code></pre></div>`;
      };
      window.marked.use({ renderer, breaks: true, gfm: true });
      if (window.DOMPurify) {
        window.DOMPurify.addHook('afterSanitizeAttributes', (node) => {
          if (node.tagName === 'A') {
            node.setAttribute('target', '_blank');
            node.setAttribute('rel', 'noopener noreferrer');
            const href = node.getAttribute('href') || '';
            if (!/^https?:\/\//i.test(href) && !href.startsWith('#')) node.setAttribute('href', '#');
          }
        });
      }
    } catch (_) {}
  }

  function fallbackMarkdown(src) {
    // Lightweight fallback if CDN libs are unavailable offline.
    let html = escapeHtml(src);
    const blocks = [];
    html = html.replace(/```([\w+-]*)\n([\s\S]*?)(?:```|$)/g, (_, lang, code) => {
      const idx = blocks.push(`<pre class="code-pre" style="padding:12px;border-radius:10px;background:#F6F8FA;overflow:auto"><code>${code}</code></pre>`) - 1;
      return `\n\nMDFALLBACKBLOCK${idx}TOKEN\n\n`;
    });
    html = html
      .replace(/`([^`\n]+)`/g, '<code style="background:#F2F4F8;padding:1px 5px;border-radius:4px;font-family:monospace">$1</code>')
      .replace(/^######\s+(.*)$/gm, '<h6>$1</h6>')
      .replace(/^#####\s+(.*)$/gm, '<h5>$1</h5>')
      .replace(/^####\s+(.*)$/gm, '<h4>$1</h4>')
      .replace(/^###\s+(.*)$/gm, '<h3>$1</h3>')
      .replace(/^##\s+(.*)$/gm, '<h2>$1</h2>')
      .replace(/^#\s+(.*)$/gm, '<h1>$1</h1>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/^[-*]\s+(.*)$/gm, '<div style="padding-left:18px">• $1</div>')
      .replace(/\n{2,}/g, '<br><br>')
      .replace(/\n/g, '<br>');
    html = html.replace(/MDFALLBACKBLOCK(\d+)TOKEN/g, (_, i) => blocks[Number(i)] || '');
    return html;
  }

  function renderMathTokens(text, blocks, inlines) {
    let out = text;
    if (!window.katex) return out;
    const katexOpts = { throwOnError: false, strict: false };
    out = out.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, (_, a, b) => {
      const tex = a != null ? a : b;
      let html;
      try { html = window.katex.renderToString(tex.trim(), { ...katexOpts, displayMode: true }); }
      catch (_) { html = `<code>${escapeHtml(tex)}</code>`; }
      const token = `DSMBLOCK${blocks.length}TOKEN`;
      blocks.push(`<span class="math-block-wrap">${html}</span>`);
      return `\n\n${token}\n\n`;
    });
    out = out.replace(/(^|[^\\$])\$([^\s$][^$\n]{0,200}?)\$(?![\w$])/g, (m, pre, body) => {
      if (!/[A-Za-z\\^_=+\-()]/.test(body)) return m;
      let html;
      try { html = window.katex.renderToString(body.trim(), { ...katexOpts, displayMode: false }); }
      catch (_) { html = `<code>${escapeHtml(body)}</code>`; }
      const token = `DSMINLINE${inlines.length}TOKEN`;
      inlines.push(html);
      return pre + token;
    });
    return out;
  }

  function render(src, opts = {}) {
    let text = String(src == null ? '' : src);
    if (!text.trim()) return '';
    if (opts.streaming) {
      const fences = (text.match(/```/g) || []).length;
      if (fences % 2 === 1) text += '\n```';
    }
    ensureMarked();
    try {
      // Protect fenced code blocks from math processing
      const codeSegs = [];
      let masked = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]+`/g, (m) => {
        const i = codeSegs.push(m) - 1;
        return `DSCODESAFE${i}TOKEN`;
      });
      const mBlocks = [], mInlines = [];
      masked = renderMathTokens(masked, mBlocks, mInlines);
      masked = masked.replace(/DSCODESAFE(\d+)TOKEN/g, (_, i) => codeSegs[Number(i)]);

      let html = window.marked ? window.marked.parse(masked) : fallbackMarkdown(masked);
      html = html
        .replace(/DSMBLOCK(\d+)TOKEN/g, (_, i) => mBlocks[Number(i)] || '')
        .replace(/DSMINLINE(\d+)TOKEN/g, (_, i) => mInlines[Number(i)] || '');

      if (window.DOMPurify) {
        html = window.DOMPurify.sanitize(html, {
          FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input'],
          ADD_ATTR: ['target', 'rel']
        });
      }
      return html;
    } catch (_) {
      return fallbackMarkdown(text);
    }
  }

  function getCode(id) {
    return codeStore.get(id) || '';
  }

  function renderInline(text) {
    return render(text).replace(/^<p>|<\/p>\s*$/g, '');
  }

  window.DSMarkdown = { render, renderInline, getCode, escapeHtml };
})();
