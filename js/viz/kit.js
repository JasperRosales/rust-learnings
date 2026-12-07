// Shared parts for diagrams: a code stepper and tiny SVG helpers.

import { h, esc } from '../dom.js';
import { rust } from '../highlight.js';

const NS = 'http://www.w3.org/2000/svg';

/** Create an SVG element: S('rect', {x: 1}, child...) */
export function S(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) el.append(typeof k === 'string' ? document.createTextNode(k) : k);
  return el;
}

/** An <svg> with an arrowhead marker per colour class. */
export function canvas(w, hgt, label) {
  const svg = S('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'viz-svg', role: 'img', 'aria-label': label || '' });
  const defs = S('defs');
  for (const c of ['ink', 'ok', 'err', 'info', 'warn', 'oxide']) {
    defs.append(S('marker', { id: `ah-${c}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
      S('path', { d: 'M0 0 10 5 0 10z', class: `fill-${c}` })));
  }
  svg.append(defs);
  return svg;
}

export function arrow(x1, y1, x2, y2, color = 'ink', opts = {}) {
  const d = opts.curve
    ? `M${x1} ${y1} C${x1 + opts.curve} ${y1} ${x2 - opts.curve} ${y2} ${x2} ${y2}`
    : `M${x1} ${y1} L${x2} ${y2}`;
  return S('path', { d, class: `stroke-${color} ${opts.dash ? 'dash' : ''}`, fill: 'none', 'stroke-width': opts.width || 2, 'marker-end': `url(#ah-${color})` });
}

export function box(x, y, w, hgt, cls = '', rx = 6) {
  return S('rect', { x, y, width: w, height: hgt, rx, class: `vbox ${cls}` });
}

export function text(x, y, str, cls = '', anchor = 'start') {
  return S('text', { x, y, class: `vt ${cls}`, 'text-anchor': anchor }, String(str));
}

/**
 * Step-through diagram: code on the left with the current line lit, a stage
 * on the right redrawn by `render(stage, step, index)`, and a note below.
 */
export function stepper(frame, { title, code, steps, render, intro }) {
  let i = 0;
  let timer = null;
  const prev = h('button.vbtn', { type: 'button', 'aria-label': 'Previous step' }, '‹ Back');
  const next = h('button.vbtn.primary', { type: 'button', 'aria-label': 'Next step' }, 'Step ›');
  const play = h('button.vbtn', { type: 'button' }, 'Play');
  const reset = h('button.vbtn', { type: 'button', 'aria-label': 'Back to the first step' }, 'Reset');
  const count = h('span.vcount');

  const lines = code ? code.replace(/\n$/, '').split('\n') : [];
  const codeEl = code ? h('pre.viz-code', { 'aria-label': 'Program being stepped through' }) : null;
  if (codeEl) {
    const hl = rust(code.replace(/\n$/, '')).split('\n');
    codeEl.innerHTML = hl.map((l, n) => `<span class="ln" data-n="${n + 1}"><i>${n + 1}</i>${l || ' '}</span>`).join('');
  }
  const stage = h('div.viz-stage');
  const note = h('div.viz-note', { 'aria-live': 'polite' });

  frame.classList.add('stepper');
  frame.tabIndex = 0;
  frame.append(...[
    h('div.viz-head', h('strong.viz-title', title), h('div.viz-controls', reset, prev, count, next, play)),
    intro ? h('p.viz-intro', intro) : null,
    h('div.viz-body' + (codeEl ? '' : '.solo'), codeEl, stage),
    note,
  ].filter(Boolean));

  function go(n) {
    i = Math.max(0, Math.min(steps.length - 1, n));
    const st = steps[i];
    const lit = new Set([].concat(st.line ?? []));
    codeEl?.querySelectorAll('.ln').forEach((el) => {
      const on = lit.has(Number(el.dataset.n));
      el.classList.toggle('lit', on);
      el.classList.toggle('err', on && st.error === true);
    });
    note.innerHTML = st.note || '';
    count.textContent = `${i + 1} / ${steps.length}`;
    prev.disabled = i === 0;
    next.disabled = i === steps.length - 1;
    render(stage, st, i);
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    play.textContent = 'Play';
  }

  prev.addEventListener('click', () => { stop(); go(i - 1); });
  next.addEventListener('click', () => { stop(); go(i + 1); });
  reset.addEventListener('click', () => { stop(); go(0); });
  play.addEventListener('click', () => {
    if (timer) return stop();
    if (i === steps.length - 1) go(0);
    play.textContent = 'Pause';
    timer = setInterval(() => {
      if (i >= steps.length - 1 || !document.body.contains(frame)) return stop();
      go(i + 1);
    }, 1900);
  });
  frame.addEventListener('keydown', (e) => {
    if (e.target !== frame) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); stop(); go(i + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); stop(); go(i - 1); }
  });
  go(0);
  return { go };
}

/** Frame with a title row and free-form body, for non-stepping widgets. */
export function panel(frame, title, intro) {
  const body = h('div.viz-free');
  frame.append(...[h('div.viz-head', h('strong.viz-title', title)), intro ? h('p.viz-intro', intro) : null, body].filter(Boolean));
  return body;
}

export { h, esc };
