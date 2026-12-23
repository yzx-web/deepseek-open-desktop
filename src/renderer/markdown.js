(function () {
  'use strict';

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(str) { return escapeHtml(str); }

  // --- Protect LaTeX math expressions with placeholders before Markdown parsing ---
  function extractMath(src) {
    const maths = [];
    let text = String(src || '');
    // Protect fenced code blocks from math extraction
    const fences = [];
    text = text.replace(/```[\s\S]*?```/g, (m) => {
      fences.push(m);
      return `\u0000FENCE${fences.length - 1}\u0000`;
    });
    // Inline code spans also protected
    const codes = [];
    text = text.replace(/`[^`\n]+`/g, (m) => {
      codes.push(m);
      return `\u0000CODE${codes.length - 1}\u0000`;
    });

    const push = (expr, display) => {
      let html = '';
      const clean = String(expr || '').trim();
      if (!clean) return '';
      if (window.katex) {
        try {
          html = window.katex.renderToString(clean, { displayMode: display, throwOnError: false, strict: false, output: 'html' });
        } catch (_) {
          html = '';
        }
      }
      if (!html) {
        html = display ? `<div class="math-fallback math-block">${escapeHtml(clean)}</div>` : `<code class="math-inline">${escapeHtml(clean)}</code>`;
      }
      maths.push(html);
      return display ? `\n\n\u0000MATH${maths.length - 1}\u0000\n\n` : `\u0000MATH${maths.length - 1}\u0000`;
    };

    // Display math $$...$$ and \[...\]
    text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, e) => push(e, true));
    text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, e) => push(e, true));
    // Inline math $...$ (avoid currency like $5 and $10 by requiring non-space after opening $ and before closing $)
    text = text.replace(/(^|[^\$\\])\$([^\$\n]{1,300}?)\$(?!\d)/g, (m, pre, expr) => {
      if (/^\s|\s$/.test(expr)) return m;
      if (/^\d+(\.\d+)?$/.test(expr.trim()) && !/[+\-=^\\]{}]/.test(expr)) {
        // Plain number like $100$ likely currency comparison — only render if contains operator or letter
      }
      if (!/[\\a-zA-Z_^=+\-()]/.test(expr)) return m;
      return pre + push(expr, false);
    });
    text = text.replace(/\\\((.+?)\\\)/g, (_, e) => push(e, false));

    text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codes[Number(i)] || '');
    text = text.replace(/\u0000FENCE(\d+)\u0000/g, (_, i) => fences[Number(i)] || '');
    return { text, maths };
  }

  // Minimal safe fallback renderer when CDN libraries are offline in web mode
  function fallbackMarkdown(src) {
    const blocks = [];
    let s = String(src || '').replace(/\r\n/g, '\n');
    s = s.replace(/```([^\n]*)\n([\s\S]*?)```/g, (_, lang, code) => {
      blocks.push(codeWrapHtml(code.replace(/\n$/, ''), lang.trim()));
      return `\n\n\u0000CB${blocks.length - 1}\u0000\n\n`;
    });
    const inline = (t) => escapeHtml(t)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

    const lines = s.split('\n');
    const out = [];
    let listType = null, para = [], tbl = [];
    const flushPara = () => {
      if (para.length) {
        const txt = para.join('\n');
        const cbMatch = txt.match(/^\s*\u0000CB(\d+)\u0000\s*$/);
        if (cbMatch) out.push(`\u0000CB${cbMatch[1]}\u0000`);
        else out.push(`<p>${txt.split('\n').map(inline).join('<br>')}</p>`);
        para = [];
      }
    };
    const closeList = () => { if (listType) { out.push(`</${listType}>`); listType = null; } };
    const flushTbl = () => {
      if (tbl.length >= 2 && /---/.test(tbl[1])) {
        const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const head = cells(tbl[0]).map((h) => `<th>${inline(h)}</th>`).join('');
        const body = tbl.slice(2).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('');
        out.push(`<div class="table-scroll"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`);
      } else tbl.forEach((l) => para.push(l));
      tbl = [];
    };
    for (const line of lines) {
      if (/^\s*\|.*\|/.test(line)) { flushPara(); closeList(); tbl.push(line); continue; }
      flushTbl();
      const cb = line.match(/^\u0000CB(\d+)\u0000$/);
      if (cb) { flushPara(); closeList(); out.push(`\u0000CB${cb[1]}\u0000`); continue; }
      if (!line.trim()) { flushPara(); closeList(); continue; }
      const h = line.match(/^(#{1,4})\s+(.+)$/);
      if (h) { flushPara(); closeList(); const lv = h[1].length; out.push(`<h${lv}>${inline(h[2])}</h${lv}>`); continue; }
      if (/^\s*&gt;\s?/.test(line) || /^\s*>\s?/.test(line)) { flushPara(); closeList(); out.push(`<blockquote><p>${inline(line.replace(/^\s*>\s?/, ''))}</p></blockquote>`); continue; }
      const ul = line.match(/^\s*[-*•]\s+(.+)$/);
      const ol = line.match(/^\s*\d+[.)]\s+(.+)$/);
      if (ul || ol) {
        flushPara();
        const want = ul ? 'ul' : 'ol';
        if (listType !== want) { closeList(); out.push(`<${want}>`); listType = want; }
        out.push(`<li>${inline((ul || ol)[1])}</li>`);
        continue;
      }
      closeList();
      para.push(line);
    }
    flushPara(); flushTbl(); closeList();
    let html = out.join('\n');
    html = html.replace(/\u0000CB(\d+)\u0000/g, (_, i) => blocks[Number(i)] || '');
    return html;
  }

  function codeWrapHtml(code, lang) {
    const id = 'code-' + Math.random().toString(36).slice(2, 9);
    const displayLang = lang || 'text';
    let hl = '';
    if (window.hljs) {
      try {
        if (lang && window.hljs.getLanguage(lang)) hl = window.hljs.highlight(code, { language: lang }).value;
        else hl = window.hljs.highlightAuto(code).value;
      } catch (_) { hl = escapeHtml(code); }
    } else {
      hl = escapeHtml(code);
    }
    return `<div class="code-wrap" data-code-id="${id}">
      <div class="code-head"><span class="code-lang">${escapeHtml(displayLang)}</span><button type="button" class="code-copy" data-act="copy-code" data-code-id="${id}">${window.DSIcons ? window.DSIcons.copy(13) : ''}<span>复制</span></button></div>
      <pre class="code-pre"><code class="hljs language-${escapeAttr(displayLang)}" id="${id}">${hl}</code></pre>
    </div>`;
  }

  function postProcessHtml(html) {
    const tmp = document.createElement('div');
    tmp.innerHTML = html;

    // Replace pre>code blocks with code cards
    tmp.querySelectorAll('pre').forEach((pre) => {
      if (pre.closest('.code-wrap') || pre.querySelector('.katex')) return;
      const codeEl = pre.querySelector('code');
      const raw = codeEl ? codeEl.textContent || '' : pre.textContent || '';
      let lang = '';
      if (codeEl) {
        const cls = Array.from(codeEl.classList).find((c) => c.startsWith('language-'));
        if (cls) lang = cls.slice(9);
      }
      const wrap = document.createElement('div');
      wrap.innerHTML = codeWrapHtml(raw, lang);
      pre.replaceWith(wrap.firstElementChild);
    });

    // Link safety & table scroll wrappers
    tmp.querySelectorAll('a').forEach((a) => {
      const href = a.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(href)) {
        a.removeAttribute('href');
        return;
      }
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    });
    tmp.querySelectorAll('table').forEach((tb) => {
      if (tb.parentElement && tb.parentElement.classList.contains('table-scroll')) return;
      const div = document.createElement('div');
      div.className = 'table-scroll';
      tb.parentNode.insertBefore(div, tb);
      div.appendChild(tb);
    });
    return tmp.innerHTML;
  }

  function renderMarkdown(src) {
    const { text, maths } = extractMath(src);
    let html;
    if (window.marked) {
      window.marked.setOptions({ gfm: true, breaks: true, headerIds: false, mangle: false });
      try {
        html = window.marked.parse(text);
      } catch (_) {
        html = fallbackMarkdown(text);
      }
    } else {
      html = fallbackMarkdown(text);
    }
    html = postProcessHtml(html);
    if (window.DOMPurify) {
      html = window.DOMPurify.sanitize(html, {
        ADD_ATTR: ['target', 'rel', 'data-code-id', 'data-act', 'class', 'aria-hidden'],
        ADD_TAGS: ['annotation'],
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input']
      });
    }
    html = html.replace(/(?:<p>)?\u0000MATH(\d+)\u0000(?:<\/p>)?/g, (_, i) => maths[Number(i)] || '');
    return html;
  }

  function renderStreamingMarkdown(src) {
    // During streaming avoid heavy full math renders on every chunk; escape math markers then render
    let s = String(src || '');
    if (s.length > 60000) s = s.slice(0, 60000) + '\n…';
    return renderMarkdown(s);
  }

  function extractCodeById(container, codeId) {
    if (!container) return '';
    const el = container.querySelector(`code#${CSS.escape(codeId)}`);
    return el ? (el.textContent || '') : '';
  }

  window.DSMarkdown = { renderMarkdown, renderStreamingMarkdown, extractCodeById, escapeHtml };
})();
