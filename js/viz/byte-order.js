// Endianness: the same integer as big-endian (network order) and little-endian bytes.

import { h, panel } from './kit.js';

const TYPES = { u16: 2, u32: 4, u64: 8 };

export function mount(frame) {
  const body = panel(frame, 'Byte order: to_be_bytes and to_le_bytes', 'A multi-byte integer must be split into bytes before it goes on the wire. Protocols almost always use big-endian ("network byte order"); x86 and ARM CPUs store little-endian in memory.');
  const input = h('input.vinput', { type: 'text', value: '0x12345678', style: { width: '14em' }, 'aria-label': 'Number' });
  const type = h('select.vinput', { 'aria-label': 'Integer type' }, Object.keys(TYPES).map((t) => h('option', { value: t, selected: t === 'u32' }, t)));
  const out = h('div');
  body.append(h('div.vrow', h('label', 'value'), input, type), out);

  function paint() {
    const n = TYPES[type.value];
    let v;
    try {
      v = BigInt(input.value.trim().replace(/_/g, ''));
    } catch {
      out.innerHTML = '<p class="err" style="font-size:var(--fs-1)">Enter a whole number like 8080 or 0x1F90.</p>';
      return;
    }
    const max = (1n << BigInt(n * 8)) - 1n;
    const overflow = v < 0n || v > max;
    v = ((v % (max + 1n)) + (max + 1n)) % (max + 1n);
    const be = [];
    for (let i = n - 1; i >= 0; i--) be.push(Number((v >> BigInt(i * 8)) & 0xffn));
    const le = [...be].reverse();
    const row = (label, bytes, cls) => h('div', { style: { marginTop: '10px' } },
      h('div', { style: { fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-0)', color: 'var(--ink-2)', marginBottom: '4px' } }, label),
      h('div.vgrid', { style: { gridTemplateColumns: `repeat(${n}, minmax(44px, 64px))` } },
        bytes.map((b, i) => h('div.cell.' + cls, b.toString(16).padStart(2, '0').toUpperCase(), h('small', `[${i}]`)))));
    out.innerHTML = '';
    out.append(
      overflow ? h('p.warn', { style: { fontSize: 'var(--fs-0)' } }, `Does not fit in ${type.value}; showing the value modulo 2^${n * 8}.`) : '',
      h('div.vout', `let x: ${type.value} = ${v} ; // 0x${v.toString(16).toUpperCase().padStart(n * 2, '0')}`),
      row(`x.to_be_bytes()  big-endian: most significant byte first (what goes on the network)`, be, 'info'),
      row(`x.to_le_bytes()  little-endian: least significant byte first (x86 / ARM memory)`, le, 'hot'),
      h('div.vout', `${type.value}::from_be_bytes([${be.map((b) => '0x' + b.toString(16).padStart(2, '0')).join(', ')}]) == ${v}\n${type.value}::from_le_bytes(the same bytes)  == ${fromLe(be)}  <- wrong order, wrong number`),
    );
  }
  function fromLe(bytes) {
    let r = 0n;
    bytes.forEach((b, i) => { r |= BigInt(b) << BigInt(i * 8); });
    return r;
  }
  input.addEventListener('input', paint);
  type.addEventListener('change', paint);
  paint();
}
