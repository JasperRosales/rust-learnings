// Syntax highlighting for Rust, TOML and shell snippets. Hand-written
// tokenizers: enough to make code readable, no grammar files needed.

import { esc } from './dom.js';

const KW = new Set(('as async await break const continue crate dyn else enum extern false fn for if impl in ' +
  'let loop match mod move mut pub ref return static struct super trait true type unsafe use where while union yield').split(' '));
const PRIM = new Set('i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str'.split(' '));

const span = (cls, text) => `<span class="t-${cls}">${esc(text)}</span>`;

export function highlight(code, lang) {
  if (lang === 'rust' || lang === 'rs') return rust(code);
  if (lang === 'toml') return toml(code);
  if (lang === 'bash' || lang === 'sh' || lang === 'shell' || lang === 'console') return shell(code);
  return esc(code);
}

export function rust(src) {
  let out = '';
  let i = 0;
  let prevWord = '';
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const rest = src.slice(i, i + 64);
    let m;

    if (c === '/' && src[i + 1] === '/') {
      let j = src.indexOf('\n', i);
      if (j < 0) j = n;
      out += span('com', src.slice(i, j));
      i = j;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      let depth = 0;
      let j = i;
      while (j < n) {
        if (src[j] === '/' && src[j + 1] === '*') { depth++; j += 2; }
        else if (src[j] === '*' && src[j + 1] === '/') { depth--; j += 2; if (!depth) break; }
        else j++;
      }
      out += span('com', src.slice(i, j));
      i = j;
      continue;
    }
    if ((m = /^b?r(#*)"/.exec(rest)) && (i === 0 || !/\w/.test(src[i - 1]))) {
      const close = '"' + m[1];
      let j = src.indexOf(close, i + m[0].length);
      j = j < 0 ? n : j + close.length;
      out += span('str', src.slice(i, j));
      i = j;
      continue;
    }
    if (c === '"' || (c === 'b' && src[i + 1] === '"' && !/\w/.test(src[i - 1] || ''))) {
      let j = i + (c === 'b' ? 2 : 1);
      while (j < n && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      j = Math.min(j + 1, n);
      out += span('str', src.slice(i, j));
      i = j;
      continue;
    }
    if (c === "'" || (c === 'b' && src[i + 1] === "'")) {
      const off = c === 'b' ? 1 : 0;
      const r = src.slice(i + off, i + off + 16);
      if ((m = /^'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}|.)|[^\\'\n])'/.exec(r))) {
        out += span('str', src.slice(i, i + off + m[0].length));
        i += off + m[0].length;
        continue;
      }
      if (!off && (m = /^'[A-Za-z_]\w*/.exec(r))) {
        out += span('life', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (c === '#' && (src[i + 1] === '[' || (src[i + 1] === '!' && src[i + 2] === '['))) {
      let depth = 0;
      let j = i;
      for (; j < n; j++) {
        if (src[j] === '[') depth++;
        else if (src[j] === ']' && --depth === 0) { j++; break; }
      }
      out += span('attr', src.slice(i, j));
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) && !/[\w]/.test(src[i - 1] || '')) {
      m = /^(?:0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+|[0-9][0-9_]*(?:\.[0-9][0-9_]*)?(?:[eE][+-]?[0-9_]+)?)(?:[iu](?:8|16|32|64|128|size)|f32|f64)?/.exec(rest);
      out += span('num', m[0]);
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      m = /^[A-Za-z_]\w*/.exec(rest);
      const w = m[0];
      const after = src.slice(i + w.length, i + w.length + 3);
      let cls = null;
      if (after[0] === '!' && after[1] !== '=') {
        out += span('mac', w + '!');
        i += w.length + 1;
        prevWord = w;
        continue;
      }
      if (w === 'self') cls = 'self';
      else if (KW.has(w)) cls = 'kw';
      else if (w === 'Self' || PRIM.has(w) || /^[A-Z]/.test(w)) cls = 'type';
      else if (prevWord === 'fn' || /^\s*(\(|::<)/.test(src.slice(i + w.length, i + w.length + 8))) cls = 'fn';
      out += cls ? span(cls, w) : esc(w);
      prevWord = w;
      i += w.length;
      continue;
    }
    if (!/\s/.test(c)) prevWord = '';
    out += esc(c);
    i++;
  }
  return out;
}

function toml(src) {
  return src.split('\n').map((line) => {
    let m;
    if ((m = /^(\s*)(#.*)$/.exec(line))) return esc(m[1]) + span('com', m[2]);
    if ((m = /^(\s*)(\[\[?[^\]]+\]\]?)(.*)$/.exec(line))) return esc(m[1]) + span('type', m[2]) + esc(m[3]);
    if ((m = /^(\s*)([\w.-]+)(\s*=\s*)(.*)$/.exec(line))) return esc(m[1]) + span('fn', m[2]) + esc(m[3]) + tomlValue(m[4]);
    return tomlValue(line);
  }).join('\n');
}

function tomlValue(v) {
  return v.replace(/("[^"]*"|'[^']*'|\b\d[\d._]*\b|\btrue\b|\bfalse\b|#.*$)|([^"'#\d]+|.)/g, (all, tok, other) => {
    if (other !== undefined) return esc(other);
    if (tok[0] === '#') return span('com', tok);
    if (tok[0] === '"' || tok[0] === "'") return span('str', tok);
    if (tok === 'true' || tok === 'false') return span('kw', tok);
    return span('num', tok);
  });
}

function shell(src) {
  // With "$ " prompts present, only prompted lines are commands; the rest is output.
  const prompted = /^\$ /m.test(src);
  return src.split('\n').map((line) => {
    if (/^\s*#/.test(line)) return span('com', line);
    const m = /^(\$ )?(.*)$/.exec(line);
    const prompt = m[1] ? span('com', '$ ') : '';
    const body = m[2];
    if (prompted && !m[1]) return esc(line);
    const parts = body.split(/(\s+)/);
    let first = true;
    return prompt + parts.map((p) => {
      if (/^\s+$/.test(p) || !p) return esc(p);
      if (first) { first = false; return span('fn', p); }
      if (p.startsWith('-')) return span('attr', p);
      if (/^["'].*["']$/.test(p)) return span('str', p);
      if (p.startsWith('#')) return span('com', p);
      return esc(p);
    }).join('');
  }).join('\n');
}
