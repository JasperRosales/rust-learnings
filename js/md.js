// A small Markdown dialect for lessons.
//
//   ---                      front matter (key: value)
//   ## Heading               headings (h2-h4), collected for the outline
//   ```rust run file=x.rs    fenced code; words after the language are flags
//   :::note / help / warning / error   rustc-style callouts
//   :::details Title         collapsible deep dive
//   :::checklist             "- item" lines, rendered in the practice area
//   :::quiz                  "? question", "- wrong", "+ right", "> why"
//   :::exercise Title        prose + ```rust exercise / ```rust solution
//   ::viz[name]              an interactive visualisation

import { esc } from './dom.js';

export function parseLesson(source) {
  let src = source.replace(/\r\n?/g, '\n');
  const meta = {};
  if (src.startsWith('---\n')) {
    const end = src.indexOf('\n---', 4);
    for (const line of src.slice(4, end).split('\n')) {
      const m = /^(\w+):\s*(.*)$/.exec(line);
      if (m) meta[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1');
    }
    src = src.slice(src.indexOf('\n', end + 1) + 1);
  }
  if (meta.nodes) meta.nodes = meta.nodes.split('|').map((s) => s.trim()).filter(Boolean);
  const ctx = { codes: [], headings: [], checklist: [], quiz: [], exercises: [], vizzes: [], slugs: new Map() };
  const html = blocks(src.split('\n'), ctx);
  delete ctx.slugs;
  return { meta, html, ...ctx };
}

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([\w+-]*)(.*)$/;
const DIRECTIVE = /^:::(\w+)\s*(.*)$/;

function blocks(lines, ctx) {
  const out = [];
  let para = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;

    if (!line.trim()) { flush(); continue; }

    if ((m = FENCE.exec(line))) {
      flush();
      const fence = m[2];
      const body = [];
      i++;
      while (i < lines.length && lines[i].trim() !== fence) body.push(lines[i++]);
      out.push(codeSlot(m[3] || 'text', m[4], body.join('\n'), ctx));
      continue;
    }

    if ((m = DIRECTIVE.exec(line)) && m[1] !== '') {
      flush();
      const [body, next] = directiveBody(lines, i + 1);
      i = next;
      out.push(directive(m[1], m[2], body, ctx));
      continue;
    }

    if ((m = /^::viz\[([\w-]+)\]\s*$/.exec(line))) {
      flush();
      ctx.vizzes.push(m[1]);
      out.push(`<div class="viz-slot" data-viz="${m[1]}"></div>`);
      continue;
    }

    if ((m = /^(#{2,4})\s+(.*)$/.exec(line))) {
      flush();
      const level = m[1].length;
      const id = slug(m[2], ctx.slugs);
      if (level <= 3) ctx.headings.push({ level, id, text: stripInline(m[2]) });
      out.push(`<h${level} id="${id}">${inline(m[2])}</h${level}>`);
      continue;
    }

    if (/^---+\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }

    if (line.startsWith('|') && lines[i + 1] && /^\|[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      flush();
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      i--;
      out.push(table(rows));
      continue;
    }

    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      flush();
      const items = [];
      while (i < lines.length && (lines[i].trim() === '' ? /^\s+\S/.test(lines[i + 1] || '') : /^(\s*([-*]|\d+\.)\s+|\s{2,}\S)/.test(lines[i]))) {
        items.push(lines[i++]);
      }
      i--;
      out.push(list(items, ctx));
      continue;
    }

    para.push(line.trim());
  }
  flush();
  return out.join('\n');
}

function directiveBody(lines, start) {
  const body = [];
  let depth = 0;
  let fence = null;
  let i = start;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (fence) {
      if (line.trim() === fence) fence = null;
    } else if (f) {
      fence = f[2];
    } else if (/^:::\w/.test(line)) {
      depth++;
    } else if (/^:::\s*$/.test(line)) {
      if (depth === 0) break;
      depth--;
    }
    body.push(line);
  }
  return [body, i];
}

function directive(name, arg, body, ctx) {
  switch (name) {
    case 'note': case 'help': case 'warning': case 'error':
      return `<div class="callout ${name}"><span class="label">${name}:</span>${blocks(body, ctx)}</div>`;
    case 'details':
      return `<details class="deep"><summary>${inline(arg || 'More detail')}</summary><div class="prose">${blocks(body, ctx)}</div></details>`;
    case 'checklist':
      for (const l of body) {
        const m = /^\s*[-*]\s+(.*)$/.exec(l);
        if (m) ctx.checklist.push(m[1]);
      }
      return '';
    case 'quiz':
      ctx.quiz.push(...quiz(body));
      return '';
    case 'exercise':
      ctx.exercises.push({ title: arg || 'Exercise', html: blocks(body, ctx) });
      return '';
    default:
      return blocks(body, ctx);
  }
}

function quiz(body) {
  const qs = [];
  let cur = null;
  for (const raw of body) {
    const line = raw.trim();
    if (!line) continue;
    const tag = line[0];
    const text = line.slice(1).trim();
    if (tag === '?') { cur = { q: text, options: [], answer: -1, why: '' }; qs.push(cur); }
    else if (!cur) continue;
    else if (tag === '-') cur.options.push(text);
    else if (tag === '+') { cur.answer = cur.options.length; cur.options.push(text); }
    else if (tag === '>') cur.why += (cur.why ? ' ' : '') + text;
    else cur.q += ' ' + line;
  }
  return qs;
}

function codeSlot(lang, info, code, ctx) {
  const flags = new Set();
  let file = '';
  for (const tok of info.trim().split(/\s+/).filter(Boolean)) {
    const kv = /^(\w+)=(.*)$/.exec(tok);
    if (kv && kv[1] === 'file') file = kv[2];
    else flags.add(tok);
  }
  const idx = ctx.codes.push({ lang: lang.toLowerCase(), flags, file, code }) - 1;
  return `<div class="code-slot" data-code="${idx}"></div>`;
}

function table(rows) {
  const cells = (r) => r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  const head = cells(rows[0]);
  const bodyRows = rows.slice(2).map(cells);
  return `<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${bodyRows
    .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}

function list(lines, ctx) {
  const base = /^\s*/.exec(lines[0])[0].length;
  const ordered = /^\s*\d+\./.test(lines[0]);
  const items = [];
  for (const l of lines) {
    const indent = /^\s*/.exec(l)[0].length;
    const m = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(l);
    if (m && indent <= base + 1) items.push({ text: m[2], sub: [] });
    else if (items.length) items[items.length - 1].sub.push(l.slice(Math.min(indent, base + 2)));
  }
  const tag = ordered ? 'ol' : 'ul';
  const lis = items.map((it) => {
    const nested = it.sub.some((s) => /^\s*([-*]|\d+\.)\s+/.test(s));
    if (nested) return `<li>${inline(it.text)}${blocks(it.sub, ctx)}</li>`;
    return `<li>${inline([it.text, ...it.sub.map((s) => s.trim())].join(' '))}</li>`;
  });
  return `<${tag}>${lis.join('')}</${tag}>`;
}

/** Inline markdown: `code`, **bold**, *em*, [link](url). */
export function inline(text) {
  const codes = [];
  let s = text.replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, url) => {
    const safe = /^(https?:|#|\.\/|\/)/.test(url) ? url : '#';
    const ext = /^https?:/.test(safe) ? ' target="_blank" rel="noopener"' : '';
    return `<a href="${safe}"${ext}>${t}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => `<code>${esc(codes[n])}</code>`);
}

export function stripInline(text) {
  return text.replace(/`([^`]+)`/g, '$1').replace(/\*\*?([^*]+)\*\*?/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
}

function slug(text, seen) {
  const base = stripInline(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
  const n = seen.get(base) || 0;
  seen.set(base, n + 1);
  return n ? `${base}-${n + 1}` : base;
}
