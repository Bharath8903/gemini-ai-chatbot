/**
 * UI rendering, safe DOM-based Markdown & syntax highlighting, modals, theme, and toasts.
 * Security guarantee: NO unsafe innerHTML is ever used for user input or AI output.
 * All dynamic content is rendered exclusively via DOM nodes and textContent.
 */

import { APP_CONFIG } from './config.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Static SVG icon definitions (built safely with createElementNS).
 */
const ICON_SPECS = Object.freeze({
  sun: [
    ['circle', { cx: '12', cy: '12', r: '5' }],
    ['line', { x1: '12', y1: '1', x2: '12', y2: '3' }],
    ['line', { x1: '12', y1: '21', x2: '12', y2: '23' }],
    ['line', { x1: '4.22', y1: '4.22', x2: '5.64', y2: '5.64' }],
    ['line', { x1: '18.36', y1: '18.36', x2: '19.78', y2: '19.78' }],
    ['line', { x1: '1', y1: '12', x2: '3', y2: '12' }],
    ['line', { x1: '21', y1: '12', x2: '23', y2: '12' }],
    ['line', { x1: '4.22', y1: '19.78', x2: '5.64', y2: '18.36' }],
    ['line', { x1: '18.36', y1: '5.64', x2: '19.78', y2: '4.22' }],
  ],
  moon: [
    ['path', { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }],
  ],
  chat: [
    ['path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }],
  ],
  trash: [
    ['polyline', { points: '3 6 5 6 21 6' }],
    ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }],
    ['path', { d: 'M10 11v6M14 11v6' }],
    ['path', { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' }],
  ],
  copy: [
    ['rect', { x: '9', y: '9', width: '13', height: '13', rx: '2', ry: '2' }],
    ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }],
  ],
  check: [
    ['polyline', { points: '20 6 9 17 4 12' }],
  ],
  refresh: [
    ['polyline', { points: '23 4 23 10 17 10' }],
    ['path', { d: 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10' }],
  ],
  alert: [
    ['circle', { cx: '12', cy: '12', r: '10' }],
    ['line', { x1: '12', y1: '8', x2: '12', y2: '12' }],
    ['line', { x1: '12', y1: '16', x2: '12.01', y2: '16' }],
  ],
  code: [
    ['polyline', { points: '16 18 22 12 16 6' }],
    ['polyline', { points: '8 6 2 12 8 18' }],
  ],
  spark: [
    ['path', { d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z' }],
  ],
  write: [
    ['path', { d: 'M12 20h9' }],
    ['path', { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z' }],
  ],
  compass: [
    ['circle', { cx: '12', cy: '12', r: '10' }],
    ['polygon', { points: '16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76' }],
  ],
  eye: [
    ['path', { d: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' }],
    ['circle', { cx: '12', cy: '12', r: '3' }],
  ],
  eyeOff: [
    ['path', { d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' }],
    ['path', { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' }],
    ['path', { d: 'M14.12 14.12a3 3 0 1 1-4.24-4.24' }],
    ['line', { x1: '1', y1: '1', x2: '23', y2: '23' }],
  ],
});

/**
 * Creates a crisp inline SVG element safely.
 * @param {keyof typeof ICON_SPECS} name
 * @param {number} [size=16]
 * @returns {SVGSVGElement}
 */
export function createIcon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const nodes = ICON_SPECS[name] || ICON_SPECS.spark;
  for (const [tag, attrs] of nodes) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [key, val] of Object.entries(attrs)) {
      el.setAttribute(key, val);
    }
    svg.appendChild(el);
  }
  return svg;
}

/**
 * Helper to create a DOM element with optional className and textContent.
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * Formats a Unix timestamp as a clean local clock time (e.g., "08:42 PM").
 * @param {number} timestamp
 * @returns {string}
 */
export function formatTimestamp(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Validates that a URL uses an allowed safe protocol (http/https only).
 * @param {string} rawUrl
 * @returns {string | null}
 */
function sanitizeUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

/* ==========================================================================
   Lightweight Syntax Highlighter (Pure DOM Tokens, Zero Frameworks)
   ========================================================================== */

const KEYWORD_SET = new Set([
  // JS / TS / C-like
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do',
  'switch', 'case', 'break', 'continue', 'default', 'try', 'catch', 'finally',
  'throw', 'new', 'class', 'extends', 'super', 'this', 'import', 'export', 'from',
  'async', 'await', 'of', 'in', 'typeof', 'instanceof', 'void', 'true', 'false',
  'null', 'undefined', 'interface', 'type', 'enum', 'public', 'private', 'static',
  // Python
  'def', 'elif', 'lambda', 'pass', 'with', 'as', 'yield', 'None', 'True', 'False',
  'and', 'or', 'not', 'is', 'except', 'raise', 'global', 'nonlocal', 'assert',
  // Shell / SQL
  'echo', 'sudo', 'cd', 'ls', 'mkdir', 'rm', 'curl', 'export', 'source',
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
  'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON', 'ORDER', 'BY', 'GROUP', 'LIMIT', 'AS',
  'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set', 'delete',
  'join', 'order', 'by', 'group', 'limit', 'create', 'table', 'alter', 'drop',
]);

/**
 * Highlights a code snippet into safe DOM nodes (textContent + span tokens).
 * @param {string} code
 * @param {string} lang
 * @returns {DocumentFragment}
 */
function highlightCodeToFragment(code, lang) {
  const frag = document.createDocumentFragment();
  const normalizedLang = String(lang || '').toLowerCase();

  // Markup (HTML / XML / SVG) highlighting
  if (normalizedLang === 'html' || normalizedLang === 'xml' || normalizedLang === 'svg') {
    const markupRegex = /(<!--[\s\S]*?-->|<\/?[a-zA-Z][\w:-]*|\s[a-zA-Z_:][\w:.-]*=|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|\/>|>)/g;
    let last = 0;
    let match;
    while ((match = markupRegex.exec(code)) !== null) {
      if (match.index > last) {
        frag.appendChild(document.createTextNode(code.slice(last, match.index)));
      }
      const token = match[0];
      let cls = '';
      if (token.startsWith('<!--')) cls = 'tok-comment';
      else if (token.startsWith('<') || token === '>' || token === '/>') cls = 'tok-tag';
      else if (token.endsWith('=')) cls = 'tok-attr';
      else if (token.startsWith('"') || token.startsWith("'")) cls = 'tok-string';

      if (cls) {
        frag.appendChild(el('span', cls, token));
      } else {
        frag.appendChild(document.createTextNode(token));
      }
      last = match.index + token.length;
    }
    if (last < code.length) {
      frag.appendChild(document.createTextNode(code.slice(last)));
    }
    return frag;
  }

  // General-purpose tokenizer (JS/TS/Python/CSS/JSON/Bash/SQL/C-like)
  const useHashComment =
    normalizedLang === 'python' ||
    normalizedLang === 'py' ||
    normalizedLang === 'bash' ||
    normalizedLang === 'sh' ||
    normalizedLang === 'shell' ||
    normalizedLang === 'yaml' ||
    normalizedLang === 'yml';

  const useDashComment = normalizedLang === 'sql';

  const pattern = useHashComment
    ? /(#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b(?=\s*\()|\b[A-Za-z_]\w*\b)/g
    : useDashComment
      ? /(--[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g
      : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b(?=\s*\()|\b[A-Za-z_$][\w$]*\b)/g;

  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(code)) !== null) {
    if (match.index > lastIndex) {
      frag.appendChild(document.createTextNode(code.slice(lastIndex, match.index)));
    }

    const token = match[0];
    let cls = '';

    if (
      token.startsWith('//') ||
      token.startsWith('/*') ||
      (useHashComment && token.startsWith('#')) ||
      (useDashComment && token.startsWith('--'))
    ) {
      cls = 'tok-comment';
    } else if (
      token.startsWith('"') ||
      token.startsWith("'") ||
      token.startsWith('`')
    ) {
      cls = 'tok-string';
    } else if (/^\d/.test(token)) {
      cls = 'tok-number';
    } else if (KEYWORD_SET.has(token)) {
      cls = 'tok-keyword';
    } else if (code[match.index + token.length] === '(' || /^\s*\(/.test(code.slice(match.index + token.length, match.index + token.length + 4))) {
      cls = 'tok-function';
    }

    if (cls) {
      frag.appendChild(el('span', cls, token));
    } else {
      frag.appendChild(document.createTextNode(token));
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < code.length) {
    frag.appendChild(document.createTextNode(code.slice(lastIndex)));
  }

  return frag;
}

/* ==========================================================================
   Safe DOM-based Markdown Renderer
   ========================================================================== */

/**
 * Renders inline Markdown tokens (`code`, links, bold, italic, strikethrough) safely.
 * @param {string} text
 * @returns {DocumentFragment}
 */
function renderInlineMarkdown(text) {
  const frag = document.createDocumentFragment();
  const inlineRegex =
    /(`[^`\n]+`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([^*\n]+)\*\*\*|\*\*([^*\n]+)\*\*|(?<![A-Za-z0-9_])__([^_\n]+)__(?![A-Za-z0-9_])|~~([^~\n]+)~~|\*([^*\n]+)\*|(?<![A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_]))/g;

  let lastIndex = 0;
  let match;

  while ((match = inlineRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }

    const full = match[0];

    if (full.startsWith('`')) {
      frag.appendChild(el('code', 'inline-code', full.slice(1, -1)));
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const safeHref = sanitizeUrl(match[3]);
      if (safeHref) {
        const anchor = el('a', '', match[2]);
        anchor.href = safeHref;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        frag.appendChild(anchor);
      } else {
        frag.appendChild(document.createTextNode(match[2]));
      }
    } else if (match[4] !== undefined) {
      const strong = document.createElement('strong');
      strong.appendChild(el('em', '', match[4]));
      frag.appendChild(strong);
    } else if (match[5] !== undefined || match[6] !== undefined) {
      const strong = document.createElement('strong');
      strong.appendChild(renderInlineMarkdown(match[5] ?? match[6]));
      frag.appendChild(strong);
    } else if (match[7] !== undefined) {
      const del = document.createElement('del');
      del.appendChild(renderInlineMarkdown(match[7]));
      frag.appendChild(del);
    } else if (match[8] !== undefined || match[9] !== undefined) {
      const em = document.createElement('em');
      em.appendChild(renderInlineMarkdown(match[8] ?? match[9]));
      frag.appendChild(em);
    } else {
      frag.appendChild(document.createTextNode(full));
    }

    lastIndex = match.index + full.length;
  }

  if (lastIndex < text.length) {
    frag.appendChild(document.createTextNode(text.slice(lastIndex)));
  }

  return frag;
}

/**
 * Splits a Markdown table row into trimmed cell values.
 * @param {string} line
 * @returns {string[]}
 */
function parseTableCells(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

/**
 * Checks if a line is a GFM table separator row (e.g. `| --- | :---: |`).
 * @param {string} line
 * @returns {boolean}
 */
function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

/**
 * Builds a styled code block DOM element with language badge and copy button.
 * @param {string} code
 * @param {string} lang
 * @returns {HTMLElement}
 */
function buildCodeBlockElement(code, lang) {
  const wrapper = el('div', 'code-block');
  const header = el('div', 'code-block-header');
  const langLabel = el('span', 'code-lang', lang || 'text');

  const copyBtn = el('button', 'code-copy-btn');
  copyBtn.type = 'button';
  copyBtn.setAttribute('aria-label', 'Copy code');
  copyBtn.dataset.action = 'copy-code';
  copyBtn.dataset.code = code;
  copyBtn.appendChild(createIcon('copy', 13));
  copyBtn.appendChild(el('span', '', 'Copy'));

  header.append(langLabel, copyBtn);

  const pre = document.createElement('pre');
  const codeEl = document.createElement('code');
  codeEl.appendChild(highlightCodeToFragment(code, lang));
  pre.appendChild(codeEl);

  wrapper.append(header, pre);
  return wrapper;
}

/**
 * Converts Markdown text into a safe DocumentFragment containing semantic HTML nodes.
 * Supports code fences (even unclosed during streaming), headings, lists, blockquotes,
 * tables, horizontal rules, paragraphs, and inline formatting.
 * @param {string} source
 * @returns {DocumentFragment}
 */
export function renderMarkdownToFragment(source) {
  const frag = document.createDocumentFragment();
  const lines = String(source || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  const isBlockStart = (line) => {
    return (
      /^\s*```/.test(line) ||
      /^\s{0,3}#{1,6}\s+/.test(line) ||
      /^\s{0,3}([-*_])\1{2,}\s*$/.test(line) ||
      /^\s*>\s?/.test(line) ||
      /^\s*[-*+]\s+/.test(line) ||
      /^\s*\d+[.)]\s+/.test(line)
    );
  };

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^\s*```([a-zA-Z0-9_+#.-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // Consume closing fence
      frag.appendChild(buildCodeBlockElement(codeLines.join('\n'), lang));
      continue;
    }

    // Headings
    const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const heading = document.createElement(`h${level}`);
      heading.appendChild(renderInlineMarkdown(headingMatch[2]));
      frag.appendChild(heading);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s{0,3}([-*_])\s*(\1\s*){2,}$/.test(line)) {
      frag.appendChild(document.createElement('hr'));
      i += 1;
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headerCells = parseTableCells(line);
      i += 2; // Skip header and separator

      const wrap = el('div', 'table-wrap');
      const table = document.createElement('table');
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const cell of headerCells) {
        const th = document.createElement('th');
        th.appendChild(renderInlineMarkdown(cell));
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const rowCells = parseTableCells(lines[i]);
        const tr = document.createElement('tr');
        for (let c = 0; c < headerCells.length; c += 1) {
          const td = document.createElement('td');
          td.appendChild(renderInlineMarkdown(rowCells[c] ?? ''));
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
        i += 1;
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      frag.appendChild(wrap);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      const bq = document.createElement('blockquote');
      bq.appendChild(renderMarkdownToFragment(quoteLines.join('\n')));
      frag.appendChild(bq);
      continue;
    }

    // Unordered or Ordered List
    const ulMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    const olMatch = line.match(/^(\s*)\d+[.)]\s+(.*)$/);
    if (ulMatch || olMatch) {
      const isOrdered = Boolean(olMatch);
      const listEl = document.createElement(isOrdered ? 'ol' : 'ul');
      const baseIndent = (ulMatch || olMatch)[1].length;

      while (i < lines.length) {
        const cur = lines[i];
        const m = isOrdered
          ? cur.match(/^(\s*)\d+[.)]\s+(.*)$/)
          : cur.match(/^(\s*)[-*+]\s+(.*)$/);

        if (!m) {
          // Stop list if blank line or unindented block
          if (!cur.trim()) break;
          if (/^\s{2,}/.test(cur) && listEl.lastElementChild) {
            listEl.lastElementChild.appendChild(document.createElement('br'));
            listEl.lastElementChild.appendChild(renderInlineMarkdown(cur.trim()));
            i += 1;
            continue;
          }
          break;
        }

        const indent = m[1].length;
        if (indent > baseIndent + 1 && listEl.lastElementChild) {
          // Render nested list items cleanly
          const nestedLines = [];
          while (i < lines.length) {
            const sub = lines[i];
            const subMatch = sub.match(/^(\s*)(?:[-*+]|\d+[.)])\s+/);
            if (!subMatch || subMatch[1].length <= baseIndent) break;
            nestedLines.push(sub.slice(subMatch[1].length));
            i += 1;
          }
          listEl.lastElementChild.appendChild(renderMarkdownToFragment(nestedLines.join('\n')));
          continue;
        }

        if (indent < baseIndent) break;

        const li = document.createElement('li');
        li.appendChild(renderInlineMarkdown(m[2]));
        listEl.appendChild(li);
        i += 1;
      }

      frag.appendChild(listEl);
      continue;
    }

    // Paragraph (coalesce contiguous plain lines)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !isBlockStart(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }

    const p = document.createElement('p');
    paraLines.forEach((pLine, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      p.appendChild(renderInlineMarkdown(pLine));
    });
    frag.appendChild(p);
  }

  return frag;
}

/**
 * Splits streaming Markdown at the latest blank-line boundary outside fenced code blocks.
 * Completed blocks before the split can be rendered once instead of rebuilt on every chunk.
 * @param {string} source
 * @returns {{ stable: string, tail: string }}
 */
export function splitStableMarkdown(source) {
  const normalized = String(source || '').replace(/\r\n/g, '\n');
  let inFence = false;
  let lastSafeSplit = 0;
  let pos = 0;
  const len = normalized.length;

  while (pos < len) {
    const nl = normalized.indexOf('\n', pos);
    const lineEnd = nl === -1 ? len : nl;
    const line = normalized.slice(pos, lineEnd);

    if (/^\s*```/.test(line)) {
      inFence = !inFence;
    } else if (!inFence && line.trim() === '' && nl !== -1) {
      // Safe boundary right after a blank line outside a code fence
      lastSafeSplit = nl + 1;
    }

    if (nl === -1) break;
    pos = nl + 1;
  }

  return {
    stable: normalized.slice(0, lastSafeSplit),
    tail: normalized.slice(lastSafeSplit),
  };
}

/* ==========================================================================
   Main UI Controller
   ========================================================================== */

export class ChatUI {
  constructor() {
    this.el = {
      appShell: document.getElementById('app-shell'),
      sidebar: document.getElementById('sidebar'),
      sidebarOverlay: document.getElementById('sidebar-overlay'),
      btnCollapseSidebar: document.getElementById('btn-collapse-sidebar'),
      btnExpandSidebar: document.getElementById('btn-expand-sidebar'),
      btnNewChat: document.getElementById('btn-new-chat'),
      btnHeaderNewChat: document.getElementById('btn-header-new-chat'),
      brandHome: document.getElementById('brand-home'),
      searchInput: document.getElementById('search-conversations'),
      btnClearSearch: document.getElementById('btn-clear-search'),
      conversationList: document.getElementById('conversation-list'),
      btnThemeToggle: document.getElementById('btn-theme-toggle'),
      themeIcon: document.getElementById('theme-icon'),
      themeLabel: document.getElementById('theme-label'),
      btnOpenSettings: document.getElementById('btn-open-settings'),
      sidebarApiDot: document.getElementById('sidebar-api-dot'),

      chatTitle: document.getElementById('chat-title'),
      modelBadge: document.getElementById('model-badge'),
      modelBadgeLabel: document.getElementById('model-badge-label'),
      btnApiStatus: document.getElementById('btn-api-status'),
      apiStatusText: document.getElementById('api-status-text'),
      btnClearChat: document.getElementById('btn-clear-chat'),

      chatViewport: document.getElementById('chat-viewport'),
      welcomeScreen: document.getElementById('welcome-screen'),
      apiSetupBanner: document.getElementById('api-setup-banner'),
      btnBannerSettings: document.getElementById('btn-banner-settings'),
      promptGrid: document.getElementById('prompt-grid'),
      messagesList: document.getElementById('messages-list'),
      btnScrollBottom: document.getElementById('btn-scroll-bottom'),

      chatForm: document.getElementById('chat-form'),
      messageInput: document.getElementById('message-input'),
      charCounter: document.getElementById('char-counter'),
      btnSend: document.getElementById('btn-send'),
      btnStop: document.getElementById('btn-stop'),

      settingsModal: document.getElementById('settings-modal'),
      btnCloseSettings: document.getElementById('btn-close-settings'),
      modalKeyBadge: document.getElementById('modal-key-badge'),
      apiKeyInput: document.getElementById('api-key-input'),
      btnToggleKey: document.getElementById('btn-toggle-key'),
      btnSaveKey: document.getElementById('btn-save-key'),
      btnTestKey: document.getElementById('btn-test-key'),
      btnRemoveKey: document.getElementById('btn-remove-key'),
      keyTestFeedback: document.getElementById('key-test-feedback'),
      modelSelect: document.getElementById('model-select'),
      customModelGroup: document.getElementById('custom-model-group'),
      customModelInput: document.getElementById('custom-model-input'),
      systemInstructionInput: document.getElementById('system-instruction-input'),
      btnClearAllHistory: document.getElementById('btn-clear-all-history'),
      appVersion: document.getElementById('app-version'),

      confirmModal: document.getElementById('confirm-modal'),
      confirmTitle: document.getElementById('confirm-title'),
      confirmMessage: document.getElementById('confirm-message'),
      btnConfirmClose: document.getElementById('btn-confirm-close'),
      btnConfirmCancel: document.getElementById('btn-confirm-cancel'),
      btnConfirmOk: document.getElementById('btn-confirm-ok'),

      toastContainer: document.getElementById('toast-container'),
    };

    this.messageNodes = new Map();
    this.streamCache = new Map();
    this.copyTimers = new WeakMap();
    this.confirmResolver = null;
    this.initStaticContent();
  }

  /**
   * Populates static UI elements once during initialization.
   */
  initStaticContent() {
    this.el.appVersion.textContent = APP_CONFIG.version;

    // Populate model dropdown
    this.el.modelSelect.textContent = '';
    for (const model of APP_CONFIG.models) {
      const opt = document.createElement('option');
      opt.value = model.id;
      opt.textContent = model.label;
      this.el.modelSelect.appendChild(opt);
    }

    // Populate welcome screen example prompt cards
    this.el.promptGrid.textContent = '';
    for (const item of APP_CONFIG.examplePrompts) {
      const card = el('button', 'prompt-card');
      card.type = 'button';
      card.dataset.prompt = item.prompt;

      const iconWrap = el('span', 'prompt-card-icon');
      iconWrap.appendChild(createIcon(item.icon, 16));

      const title = el('span', 'prompt-card-title', item.title);
      const text = el('span', 'prompt-card-text', item.prompt);

      card.append(iconWrap, title, text);
      this.el.promptGrid.appendChild(card);
    }

    this.setupDialogBackdropDismiss(this.el.settingsModal);
    this.setupDialogBackdropDismiss(this.el.confirmModal, () => this.resolveConfirm(false));
  }

  /**
   * Enables clicking outside a native <dialog> card to dismiss it safely.
   * @param {HTMLDialogElement} dialog
   * @param {() => void} [onDismiss]
   */
  setupDialogBackdropDismiss(dialog, onDismiss) {
    let pointerDownOnBackdrop = false;

    dialog.addEventListener('mousedown', (event) => {
      pointerDownOnBackdrop = event.target === dialog;
    });

    dialog.addEventListener('click', (event) => {
      if (pointerDownOnBackdrop && event.target === dialog) {
        if (onDismiss) onDismiss();
        else dialog.close();
      }
      pointerDownOnBackdrop = false;
    });
  }

  /* ---------- Theme ---------- */

  applyTheme(theme) {
    const resolved = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', resolved);

    this.el.themeIcon.textContent = '';
    this.el.themeIcon.appendChild(createIcon(resolved === 'dark' ? 'sun' : 'moon', 17));
    this.el.themeLabel.textContent = resolved === 'dark' ? 'Light Mode' : 'Dark Mode';

    const radio = document.querySelector(`input[name="theme-choice"][value="${resolved}"]`);
    if (radio) radio.checked = true;
  }

  /* ---------- Sidebar ---------- */

  setSidebarCollapsed(collapsed) {
    this.el.appShell.classList.toggle('sidebar-collapsed', Boolean(collapsed));
    this.el.btnCollapseSidebar.setAttribute('aria-expanded', String(!collapsed));
    this.el.btnExpandSidebar.setAttribute('aria-expanded', String(!collapsed));
  }

  setMobileSidebarOpen(open) {
    this.el.appShell.classList.toggle('sidebar-mobile-open', Boolean(open));
    this.el.sidebarOverlay.setAttribute('aria-hidden', String(!open));
    this.el.btnExpandSidebar.setAttribute('aria-expanded', String(open));
  }

  isMobileViewport() {
    return window.matchMedia('(max-width: 900px)').matches;
  }

  renderConversationList(groups, activeId, searchQuery = '') {
    const container = this.el.conversationList;
    container.textContent = '';

    if (groups.length === 0) {
      const empty = el(
        'div',
        'conv-empty',
        searchQuery.trim()
          ? `No conversations match “${searchQuery.trim()}”.`
          : 'Your recent conversations will appear here.'
      );
      container.appendChild(empty);
      return;
    }

    for (const group of groups) {
      const groupHeading = el('div', 'conv-group-label', group.label);
      container.appendChild(groupHeading);

      for (const conv of group.items) {
        const item = el('div', `conv-item${conv.id === activeId ? ' is-active' : ''}`);
        item.setAttribute('role', 'listitem');

        const selectBtn = el('button', 'conv-select-btn');
        selectBtn.type = 'button';
        selectBtn.dataset.action = 'select-conversation';
        selectBtn.dataset.id = conv.id;
        selectBtn.title = conv.title;
        if (conv.id === activeId) {
          selectBtn.setAttribute('aria-current', 'true');
        }

        const icon = createIcon('chat', 15);
        icon.classList.add('conv-select-icon');
        const label = el('span', 'conv-title-text', conv.title);
        selectBtn.append(icon, label);

        const delBtn = el('button', 'conv-delete-btn');
        delBtn.type = 'button';
        delBtn.dataset.action = 'delete-conversation';
        delBtn.dataset.id = conv.id;
        delBtn.setAttribute('aria-label', `Delete conversation: ${conv.title}`);
        delBtn.title = 'Delete conversation';
        delBtn.appendChild(createIcon('trash', 14));

        item.append(selectBtn, delBtn);
        container.appendChild(item);
      }
    }
  }

  /* ---------- Status & Header ---------- */

  updateApiStatus(isReady, { label = '', badgeText = '' } = {}) {
    this.el.btnApiStatus.classList.toggle('is-ready', isReady);
    this.el.btnApiStatus.classList.toggle('is-missing', !isReady);
    this.el.apiStatusText.textContent = label || (isReady ? 'Worker Ready' : 'Check Worker');

    this.el.sidebarApiDot.classList.toggle('is-ready', isReady);
    this.el.sidebarApiDot.classList.toggle('is-missing', !isReady);
    this.el.sidebarApiDot.title = isReady ? 'Cloudflare Worker ready' : 'Worker URL or CF_AIG_TOKEN not configured';

    this.el.apiSetupBanner.hidden = isReady;

    this.el.modalKeyBadge.className = `badge ${isReady ? 'badge-success' : 'badge-warning'}`;
    this.el.modalKeyBadge.textContent = badgeText || (isReady ? 'Worker Active' : 'Not configured');
    this.el.btnRemoveKey.disabled = !this.el.apiKeyInput.value.trim();
  }

  updateModelBadge(modelId) {
    this.el.modelBadgeLabel.textContent = modelId;
  }

  updateChatHeader(conversation) {
    this.el.chatTitle.textContent = conversation?.title || 'New Chat';
    this.el.btnClearChat.disabled = !conversation || conversation.messages.length === 0;
  }

  /* ---------- Messages ---------- */

  /**
   * Builds a single message row DOM element.
   * @param {{ id: string, role: string, content: string, timestamp: number, isError?: boolean }} msg
   * @param {{ isStreaming?: boolean, isLastAssistant?: boolean }} [options]
   * @returns {HTMLElement}
   */
  createMessageElement(msg, { isStreaming = false, isLastAssistant = false } = {}) {
    const isUser = msg.role === 'user';
    const row = el('article', `message-row ${isUser ? 'is-user' : 'is-assistant'}`);
    row.dataset.messageId = msg.id;

    if (msg.isError) row.classList.add('is-error');
    if (isStreaming) row.classList.add('is-streaming');

    const avatar = el('div', `message-avatar ${isUser ? 'user-avatar' : 'ai-avatar'}`);
    avatar.setAttribute('aria-hidden', 'true');
    if (isUser) {
      avatar.textContent = 'U';
    } else {
      const img = document.createElement('img');
      img.src = './assets/logo.svg';
      img.alt = '';
      img.width = 32;
      img.height = 32;
      avatar.appendChild(img);
    }

    const col = el('div', 'message-content-col');
    const bubble = el('div', 'message-bubble');

    if (isUser) {
      bubble.textContent = msg.content;
    } else if (msg.isError) {
      const errWrap = el('div', 'error-msg-inline');
      errWrap.appendChild(createIcon('alert', 17));
      errWrap.appendChild(el('span', '', msg.content));
      bubble.appendChild(errWrap);
    } else if (isStreaming && !msg.content) {
      bubble.appendChild(this.createTypingIndicator());
    } else {
      const md = el('div', 'markdown-body');
      md.appendChild(renderMarkdownToFragment(msg.content));
      bubble.appendChild(md);
    }

    const meta = el('div', 'message-meta');
    meta.appendChild(el('time', 'message-time', formatTimestamp(msg.timestamp)));

    if (!isUser && !isStreaming) {
      const actions = el('div', 'msg-actions');

      if (!msg.isError && msg.content.trim()) {
        const copyBtn = el('button', 'msg-action-btn');
        copyBtn.type = 'button';
        copyBtn.dataset.action = 'copy-message';
        copyBtn.dataset.id = msg.id;
        copyBtn.setAttribute('aria-label', 'Copy response');
        copyBtn.appendChild(createIcon('copy', 13));
        copyBtn.appendChild(el('span', '', 'Copy'));
        actions.appendChild(copyBtn);
      }

      if (isLastAssistant) {
        const regenBtn = el('button', 'msg-action-btn');
        regenBtn.type = 'button';
        regenBtn.dataset.action = 'regenerate-message';
        regenBtn.dataset.id = msg.id;
        regenBtn.setAttribute('aria-label', 'Regenerate response');
        regenBtn.appendChild(createIcon('refresh', 13));
        regenBtn.appendChild(el('span', '', 'Regenerate'));
        actions.appendChild(regenBtn);
      }

      meta.appendChild(actions);
    }

    col.append(bubble, meta);

    if (isUser) {
      row.append(col, avatar);
    } else {
      row.append(avatar, col);
    }

    return row;
  }

  createTypingIndicator() {
    const wrap = el('div', 'typing-indicator');
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-label', 'Gemini is thinking');
    for (let i = 0; i < 3; i += 1) {
      wrap.appendChild(el('span', 'typing-dot'));
    }
    wrap.appendChild(el('span', 'streaming-note', 'Thinking…'));
    return wrap;
  }

  renderConversationMessages(conversation, { isStreaming = false } = {}) {
    const list = this.el.messagesList;
    list.textContent = '';
    this.messageNodes.clear();
    this.streamCache.clear();

    const messages = conversation?.messages || [];
    const hasMessages = messages.length > 0;

    this.el.welcomeScreen.hidden = hasMessages;
    list.hidden = !hasMessages;

    if (!hasMessages) {
      this.updateScrollButtonVisibility();
      return;
    }

    const lastIdx = messages.length - 1;
    messages.forEach((msg, idx) => {
      const isLastAssistant = idx === lastIdx && msg.role === 'assistant';
      const streamingThis = isStreaming && isLastAssistant;
      const node = this.createMessageElement(msg, {
        isStreaming: streamingThis,
        isLastAssistant,
      });
      this.messageNodes.set(msg.id, node);
      list.appendChild(node);
    });

    this.scrollToBottom({ instant: true });
  }

  appendMessage(msg, { isStreaming = false, isLastAssistant = false } = {}) {
    this.el.welcomeScreen.hidden = true;
    this.el.messagesList.hidden = false;

    // Keep the Regenerate button exclusively on the latest assistant message
    this.el.messagesList
      .querySelectorAll('button[data-action="regenerate-message"]')
      .forEach((btn) => btn.remove());

    const node = this.createMessageElement(msg, { isStreaming, isLastAssistant });
    this.messageNodes.set(msg.id, node);
    this.el.messagesList.appendChild(node);
    this.scrollToBottom();
    return node;
  }

  /**
   * Efficiently updates an active assistant message while streaming or on completion.
   * @param {object} msg
   * @param {{ isStreaming?: boolean, isLastAssistant?: boolean }} [options]
   */
  updateAssistantMessage(msg, { isStreaming = false, isLastAssistant = true } = {}) {
    const shouldStick = this.isNearBottom(140);
    const existing = this.messageNodes.get(msg.id);

    if (!existing) {
      this.appendMessage(msg, { isStreaming, isLastAssistant });
      return;
    }

    if (isStreaming && !msg.isError) {
      existing.classList.add('is-streaming');
      const bubble = existing.querySelector('.message-bubble');
      if (bubble) {
        let md = bubble.querySelector('.markdown-body');
        if (!md) {
          bubble.textContent = '';
          md = el('div', 'markdown-body');
          bubble.appendChild(md);
        }

        // Incremental block rendering: only render newly completed blocks once,
        // and re-render only the active trailing block as chunks stream in.
        let cache = this.streamCache.get(msg.id);
        if (!cache || !cache.stableEl.isConnected || !cache.tailEl.isConnected) {
          md.textContent = '';
          const stableEl = el('div', 'md-stable');
          const tailEl = el('div', 'md-tail');
          md.append(stableEl, tailEl);
          cache = { stableLength: 0, stableEl, tailEl, lastTail: '' };
          this.streamCache.set(msg.id, cache);
        }

        const { stable, tail } = splitStableMarkdown(msg.content);
        if (stable.length > cache.stableLength) {
          const newlyCompleted = stable.slice(cache.stableLength);
          cache.stableEl.appendChild(renderMarkdownToFragment(newlyCompleted));
          cache.stableLength = stable.length;
        }

        if (tail !== cache.lastTail) {
          cache.tailEl.textContent = '';
          if (tail.trim()) {
            cache.tailEl.appendChild(renderMarkdownToFragment(tail));
          }
          cache.lastTail = tail;
        }
      }
    } else {
      this.streamCache.delete(msg.id);
      const replacement = this.createMessageElement(msg, {
        isStreaming: false,
        isLastAssistant,
      });
      existing.replaceWith(replacement);
      this.messageNodes.set(msg.id, replacement);
    }

    if (shouldStick) {
      this.scrollToBottom({ instant: isStreaming });
    } else {
      this.updateScrollButtonVisibility();
    }
  }

  isNearBottom(threshold = 120) {
    const vp = this.el.chatViewport;
    return vp.scrollHeight - vp.scrollTop - vp.clientHeight <= threshold;
  }

  scrollToBottom({ instant = false } = {}) {
    const vp = this.el.chatViewport;
    if (instant) {
      if (typeof vp.scrollTo === 'function') {
        vp.scrollTo({ top: vp.scrollHeight, behavior: 'instant' });
      } else {
        vp.scrollTop = vp.scrollHeight;
      }
    } else {
      vp.scrollTo({ top: vp.scrollHeight, behavior: 'smooth' });
    }
    this.el.btnScrollBottom.hidden = true;
  }

  updateScrollButtonVisibility() {
    const show = !this.el.messagesList.hidden && !this.isNearBottom(180);
    this.el.btnScrollBottom.hidden = !show;
  }

  /* ---------- Composer ---------- */

  updateCharCounter(length) {
    const max = APP_CONFIG.maxInputLength;
    this.el.charCounter.textContent = `${length.toLocaleString()} / ${max.toLocaleString()}`;
    this.el.charCounter.classList.toggle('is-near-limit', length >= max * 0.85 && length < max);
    this.el.charCounter.classList.toggle('is-at-limit', length >= max);
  }

  autoResizeInput() {
    const input = this.el.messageInput;
    // Fallback resize for browsers without CSS field-sizing: content
    input.style.height = 'auto';
    const nextHeight = Math.min(input.scrollHeight, 200);
    const applied = Math.max(nextHeight, 28);
    input.style.height = `${applied}px`;

    // Keep the floating scroll-to-bottom button cleanly above expanded multi-line input
    const extraHeight = Math.max(0, applied - 28);
    const baseBottom = this.isMobileViewport() ? 132 : 148;
    this.el.btnScrollBottom.style.bottom = `${baseBottom + extraHeight}px`;
  }

  setComposerBusy(isGenerating) {
    this.el.btnStop.hidden = !isGenerating;
    this.el.btnSend.classList.toggle('is-loading', isGenerating);
    if (isGenerating) {
      this.el.btnSend.disabled = true;
      this.el.btnSend.hidden = true;
    } else {
      this.el.btnSend.hidden = false;
      this.updateSendButtonState();
    }
  }

  updateSendButtonState() {
    const hasText = this.el.messageInput.value.trim().length > 0;
    const isBusy = !this.el.btnStop.hidden;
    this.el.btnSend.disabled = !hasText || isBusy;
  }

  /* ---------- Copy Feedback ---------- */

  flashCopiedButton(button, defaultText = 'Copy') {
    if (!button) return;
    const prevTimer = this.copyTimers.get(button);
    if (prevTimer) {
      window.clearTimeout(prevTimer);
    }

    button.classList.add('is-copied');
    button.textContent = '';
    button.appendChild(createIcon('check', 13));
    button.appendChild(el('span', '', 'Copied'));

    const timer = window.setTimeout(() => {
      this.copyTimers.delete(button);
      if (!button.isConnected) return;
      button.classList.remove('is-copied');
      button.textContent = '';
      button.appendChild(createIcon('copy', 13));
      button.appendChild(el('span', '', defaultText));
    }, 1800);
    this.copyTimers.set(button, timer);
  }

  /* ---------- Settings Modal ---------- */

  openSettingsModal({ apiKey, model, systemInstruction, theme }) {
    this.el.apiKeyInput.value = apiKey || '';
    this.el.apiKeyInput.type = 'password';
    this.updateKeyVisibilityIcon(false);

    const knownModel = APP_CONFIG.models.some((m) => m.id === model && m.id !== 'custom');
    if (knownModel) {
      this.el.modelSelect.value = model;
      this.el.customModelGroup.hidden = true;
      this.el.customModelInput.value = '';
    } else {
      this.el.modelSelect.value = 'custom';
      this.el.customModelGroup.hidden = false;
      this.el.customModelInput.value = model || '';
    }

    this.el.systemInstructionInput.value = systemInstruction || '';
    this.applyTheme(theme);
    this.setKeyFeedback('');

    if (!this.el.settingsModal.open) {
      this.el.settingsModal.showModal();
    }
  }

  closeSettingsModal() {
    if (this.el.settingsModal.open) {
      this.el.settingsModal.close();
    }
  }

  updateKeyVisibilityIcon(visible) {
    this.el.btnToggleKey.textContent = '';
    this.el.btnToggleKey.appendChild(createIcon(visible ? 'eyeOff' : 'eye', 17));
    this.el.btnToggleKey.setAttribute('aria-label', visible ? 'Hide API key' : 'Show API key');
    this.el.btnToggleKey.title = visible ? 'Hide API key' : 'Show API key';
  }

  setKeyFeedback(message, tone = 'info') {
    const node = this.el.keyTestFeedback;
    if (!message) {
      node.hidden = true;
      node.textContent = '';
      return;
    }
    node.hidden = false;
    node.className = `field-feedback is-${tone}`;
    node.textContent = message;
  }

  /* ---------- Confirm Modal ---------- */

  showConfirm({ title = 'Confirm action', message = 'Are you sure?', confirmText = 'Confirm' }) {
    if (this.confirmResolver) {
      this.resolveConfirm(false);
    }

    this.el.confirmTitle.textContent = title;
    this.el.confirmMessage.textContent = message;
    this.el.btnConfirmOk.textContent = confirmText;

    return new Promise((resolve) => {
      this.confirmResolver = resolve;
      this.el.confirmModal.showModal();
    });
  }

  resolveConfirm(result) {
    if (this.el.confirmModal.open) {
      this.el.confirmModal.close();
    }
    if (this.confirmResolver) {
      const done = this.confirmResolver;
      this.confirmResolver = null;
      done(Boolean(result));
    }
  }

  /* ---------- Toasts ---------- */

  showToast(message, type = 'info', duration = 3600) {
    const toast = el('div', `toast toast-${type}`);
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

    const dot = el('span', 'toast-dot');
    dot.setAttribute('aria-hidden', 'true');
    const text = el('span', '', message);

    toast.append(dot, text);
    this.el.toastContainer.appendChild(toast);

    window.setTimeout(() => {
      toast.classList.add('is-leaving');
      window.setTimeout(() => toast.remove(), 220);
    }, duration);
  }
}
