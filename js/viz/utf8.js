// A String is UTF-8 bytes. See chars, their byte widths, and which slice
// indices are valid char boundaries.

import { h, panel } from './kit.js';

const enc = new TextEncoder();

export function mount(frame) {
  const body = panel(frame, 'Inside a String: chars versus bytes', 'Type anything. Each char becomes 1 to 4 UTF-8 bytes, so s.len() counts bytes, not letters. Then pick an end index for &s[0..n].');
  const input = h('input.vinput', { type: 'text', value: 'héllo, 🦀!', style: { width: '100%', maxWidth: '360px' }, 'aria-label': 'Text to encode' });
  const chars = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '10px 0' } });
  const stats = h('div.vout');
  const slider = h('input', { type: 'range', min: '0', value: '2', 'aria-label': 'Slice end index' });
  const sliceOut = h('div.vout');
  body.append(h('div.vrow', input), chars, stats, h('div.vrow', { style: { marginTop: '12px' } }, h('label', 'Slice end n'), slider), sliceOut);

  let boundaries = new Set();
  let bytes = new Uint8Array();

  function paint() {
    const text = input.value;
    bytes = enc.encode(text);
    boundaries = new Set([0]);
    chars.innerHTML = '';
    let off = 0;
    for (const ch of text) {
      const b = enc.encode(ch);
      const box = h('div', { style: { border: '1px solid var(--line)', borderRadius: '6px', padding: '4px', background: 'var(--bg)' } },
        h('div', { style: { textAlign: 'center', fontSize: '1.15rem', lineHeight: '1.4' } }, ch === ' ' ? '␠' : ch),
        h('div', { style: { fontFamily: 'var(--font-mono)', fontSize: '0.62rem', color: 'var(--ink-3)', textAlign: 'center' } }, `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`),
        h('div', { style: { display: 'flex', gap: '2px', marginTop: '3px' } },
          [...b].map((x, k) => h('span.cell.' + (b.length === 1 ? 'ok' : b.length === 2 ? 'info' : 'hot'), { style: { padding: '2px 3px', fontSize: '0.62rem' } }, x.toString(16).padStart(2, '0'), h('small', String(off + k))))),
      );
      chars.append(box);
      off += b.length;
      boundaries.add(off);
    }
    stats.textContent =
      `s.len()            == ${bytes.length}   // bytes\n` +
      `s.chars().count()  == ${[...text].length}   // Unicode scalar values\n` +
      `s.bytes().count()  == ${bytes.length}`;
    slider.max = String(bytes.length);
    if (Number(slider.value) > bytes.length) slider.value = String(bytes.length);
    paintSlice();
  }

  function paintSlice() {
    const n = Number(slider.value);
    if (boundaries.has(n)) {
      const s = new TextDecoder().decode(bytes.slice(0, n));
      sliceOut.innerHTML = `&amp;s[0..${n}] == <span class="ok">${JSON.stringify(s).replace(/</g, '&lt;')}</span>`;
    } else {
      sliceOut.innerHTML = `&amp;s[0..${n}] <span class="err">panics: byte index ${n} is not a char boundary</span>\nuse s.get(0..${n}) to get None instead of a panic, or iterate with s.char_indices()`;
    }
  }

  input.addEventListener('input', paint);
  slider.addEventListener('input', paintSlice);
  paint();
}
