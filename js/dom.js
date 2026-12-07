// Small DOM helpers shared by every view.

export function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** h('div.cls#id', {attrs}, ...children) — tiny hyperscript. */
export function h(tag, attrs, ...children) {
  const m = /^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i.exec(tag);
  const el = document.createElement((m && m[1]) || 'div');
  if (m && m[2]) {
    for (const part of m[2].match(/[.#][\w-]+/g)) {
      if (part[0] === '.') el.classList.add(part.slice(1));
      else el.id = part.slice(1);
    }
  }
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Parse an SVG fragment string into an element. */
export function svg(markup) {
  const t = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  t.innerHTML = markup;
  return t.firstElementChild;
}

export const icons = {
  play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
  reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  ext: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  chev: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4"><path d="m6 9 6 6 6-6"/></svg>',
};

/** A ring that fills with progress; a check mark once complete. */
export function pip(ratio) {
  const r = 5.5;
  const c = 2 * Math.PI * r;
  if (ratio >= 1) {
    return `<svg class="pip done" viewBox="0 0 14 14" aria-label="complete"><circle cx="7" cy="7" r="${r}"/><path d="m4.4 7.2 1.8 1.8 3.4-3.6"/></svg>`;
  }
  const arc = ratio > 0
    ? `<circle class="arc" cx="7" cy="7" r="${r}" stroke-dasharray="${(c * ratio).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 7 7)"/>`
    : '';
  return `<svg class="pip" viewBox="0 0 14 14" aria-label="${Math.round(ratio * 100)}% done"><circle cx="7" cy="7" r="${r}"/>${arc}</svg>`;
}

let toastTimer;
export function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = h('div.toast', { role: 'status' }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 2600);
}

/** cargo-style progress bar made of characters, e.g. [=====>     ] */
export function cargoBar(ratio, width = 24) {
  const filled = Math.round(ratio * width);
  if (filled >= width) return '[' + '='.repeat(width) + ']';
  return '[' + '='.repeat(Math.max(0, filled - 1)) + (filled > 0 ? '>' : '') + ' '.repeat(width - Math.max(filled, 0)) + ']';
}
