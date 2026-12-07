// Flip bits of a byte and see it as u8 and i8, then overflow it four ways.

import { h, panel } from './kit.js';

export function mount(frame) {
  const body = panel(frame, 'Eight bits, two meanings', 'Click bits to flip them. The same byte reads as u8 (0 to 255) or i8 (-128 to 127, two\'s complement). Then add to it and compare the overflow methods.');
  let bits = 0b0110_0100; // 100

  const bitRow = h('div.vgrid', { style: { gridTemplateColumns: 'repeat(8, 44px)' } });
  const readout = h('div.vout');
  const addInput = h('input.vinput', { type: 'number', value: '200', min: '-255', max: '255', style: { width: '6em' }, 'aria-label': 'Amount to add' });
  const results = h('div');

  const ops = h('div.vrow',
    btn('+1', () => set(bits + 1)), btn('-1', () => set(bits - 1)),
    btn('<< 1', () => set(bits << 1)), btn('>> 1 (u8)', () => set(bits >> 1)),
    btn('!x (NOT)', () => set(~bits)), btn('0', () => set(0)), btn('255', () => set(255)), btn('128', () => set(128)),
  );

  body.append(bitRow, ops, readout, h('div.vrow', { style: { marginTop: '14px' } }, h('label', 'Add to the u8 value:'), addInput), results);

  function btn(label, fn) {
    const b = h('button.vbtn', { type: 'button' }, label);
    b.addEventListener('click', fn);
    return b;
  }

  function set(v) {
    bits = ((v % 256) + 256) % 256;
    paint();
  }

  function paint() {
    bitRow.innerHTML = '';
    for (let i = 7; i >= 0; i--) {
      const on = (bits >> i) & 1;
      const b = h('button.cell' + (on ? '.hot' : ''), { type: 'button', 'aria-pressed': String(!!on), 'aria-label': `bit ${i}` },
        String(on), h('small', i === 7 ? 'sign' : `2^${i}`));
      b.addEventListener('click', () => set(bits ^ (1 << i)));
      bitRow.append(b);
    }
    const signed = bits >= 128 ? bits - 256 : bits;
    readout.textContent =
      `binary  0b${bits.toString(2).padStart(8, '0')}\n` +
      `hex     0x${bits.toString(16).toUpperCase().padStart(2, '0')}\n` +
      `as u8   ${bits}\n` +
      `as i8   ${signed}${bits >= 128 ? '   (top bit set: negative, value - 256)' : ''}`;
    paintAdd();
  }

  function paintAdd() {
    const n = Math.trunc(Number(addInput.value) || 0);
    const raw = bits + n;
    const over = raw > 255 || raw < 0;
    const wrapped = ((raw % 256) + 256) % 256;
    const sat = Math.max(0, Math.min(255, raw));
    const op = n >= 0 ? 'add' : 'sub';
    const m = Math.abs(n);
    const sign = n >= 0 ? '+' : '-';
    const rows = [
      [`x ${sign} ${m}  (debug build)`, over ? 'panic: attempt to ' + (n >= 0 ? 'add' : 'subtract') + ' with overflow' : String(raw), over ? 'err' : 'ok'],
      [`x ${sign} ${m}  (release build)`, over ? `${wrapped}  (wraps silently)` : String(raw), over ? 'warn' : 'ok'],
      [`x.wrapping_${op}(${m})`, String(wrapped), 'info'],
      [`x.checked_${op}(${m})`, over ? 'None' : `Some(${raw})`, over ? 'warn' : 'ok'],
      [`x.saturating_${op}(${m})`, String(sat), 'info'],
      [`x.overflowing_${op}(${m})`, `(${wrapped}, ${over})`, 'info'],
    ];
    results.innerHTML = '';
    const table = h('table', { style: { borderCollapse: 'collapse', fontFamily: 'var(--font-mono)', fontSize: '0.78rem', marginTop: '6px' } });
    for (const [expr, val, cls] of rows) {
      table.append(h('tr',
        h('td', { style: { padding: '4px 14px 4px 0', color: 'var(--ink-2)' } }, `let x: u8 = ${bits};  ${expr}`),
        h('td', { style: { padding: '4px 0' }, class: cls }, val)));
    }
    results.append(table);
  }

  addInput.addEventListener('input', paintAdd);
  paint();
}
