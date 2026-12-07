// Byte-by-byte layout of common types on a 64-bit target.

import { h, panel } from './kit.js';

// fields: [label, bytes, kind] where kind colours the cells; 'pad' is padding.
const TYPES = [
  { t: 'u8', align: 1, fields: [['value', 1, 'a']] },
  { t: 'u32', align: 4, fields: [['value', 4, 'a']] },
  { t: 'u64', align: 8, fields: [['value', 8, 'a']] },
  { t: 'bool', align: 1, fields: [['0 or 1', 1, 'a']], note: 'One whole byte, even though it holds one bit of information.' },
  { t: 'char', align: 4, fields: [['Unicode scalar value', 4, 'a']], note: 'Always 4 bytes, unlike a UTF-8 encoded char inside a String (1 to 4 bytes).' },
  { t: '()', align: 1, fields: [], note: 'The unit type is zero-sized. Vec<()> never allocates.' },
  { t: '[u8; 5]', align: 1, fields: [['[0]', 1, 'a'], ['[1]', 1, 'b'], ['[2]', 1, 'a'], ['[3]', 1, 'b'], ['[4]', 1, 'a']], note: 'Arrays are elements back to back. The length is part of the type, not stored.' },
  { t: '(u8, u32)', align: 4, fields: [['.1: u32', 4, 'a'], ['.0: u8', 1, 'b'], ['pad', 3, 'pad']], note: 'The default representation may reorder fields to reduce padding. Size must be a multiple of the alignment (4).' },
  { t: 'struct A { a: u8, b: u32, c: u16 }', align: 4, fields: [['b: u32', 4, 'a'], ['c: u16', 2, 'b'], ['a: u8', 1, 'c'], ['pad', 1, 'pad']], note: 'Reordered to biggest-first: 8 bytes.' },
  { t: '#[repr(C)] struct A { a: u8, b: u32, c: u16 }', align: 4, fields: [['a: u8', 1, 'c'], ['pad', 3, 'pad'], ['b: u32', 4, 'a'], ['c: u16', 2, 'b'], ['pad', 2, 'pad']], note: 'repr(C) keeps declaration order, as C would. Same fields, 12 bytes. Use it for FFI or network structs.' },
  { t: '&u64', align: 8, fields: [['address', 8, 'ptr']], note: 'A thin pointer: one machine word.' },
  { t: '&str', align: 8, fields: [['ptr', 8, 'ptr'], ['len', 8, 'b']], note: 'A fat pointer: address plus length in bytes.' },
  { t: '&[u32]', align: 8, fields: [['ptr', 8, 'ptr'], ['len', 8, 'b']], note: 'Slices are fat pointers too: address plus element count.' },
  { t: '&dyn Display', align: 8, fields: [['data ptr', 8, 'ptr'], ['vtable ptr', 8, 'c']], note: 'Trait objects carry a pointer to a vtable of methods.' },
  { t: 'String', align: 8, fields: [['ptr', 8, 'ptr'], ['capacity', 8, 'b'], ['len', 8, 'a']], note: 'Three words on the stack; the text itself is on the heap. Vec<T> has the same shape.' },
  { t: 'Box<u64>', align: 8, fields: [['ptr', 8, 'ptr']], note: 'One pointer. The u64 lives on the heap.' },
  { t: 'Option<Box<u64>>', align: 8, fields: [['ptr (0 = None)', 8, 'ptr']], note: 'Niche optimisation: a Box is never null, so None is stored as a null pointer. Same size as Box.' },
  { t: 'Option<u32>', align: 4, fields: [['tag', 1, 'tag'], ['pad', 3, 'pad'], ['value', 4, 'a']], note: 'Every u32 bit pattern is valid, so the enum needs a separate tag.' },
  { t: 'Option<NonZeroU32>', align: 4, fields: [['value (0 = None)', 4, 'a']], note: 'NonZeroU32 can never be 0, which leaves a niche for None.' },
  { t: 'enum Shape { Circle(f64), Rect(f64, f64) }', align: 8, fields: [['tag', 1, 'tag'], ['pad', 7, 'pad'], ['f64', 8, 'a'], ['f64 (Rect only)', 8, 'b']], note: 'An enum is as big as its largest variant plus a tag.' },
];

const COLORS = { a: 'ok', b: 'info', c: 'hot', ptr: 'hot', tag: 'err', pad: 'empty' };

export function mount(frame) {
  const body = panel(frame, 'Memory layout of Rust types (64-bit target)', 'Pick a type. Each cell is one byte; dashed cells are padding the compiler inserts to keep fields aligned.');
  const select = h('select.vinput', { 'aria-label': 'Type' }, TYPES.map((x, i) => h('option', { value: i }, x.t)));
  const out = h('div');
  body.append(h('div.vrow', h('label', 'Type'), select), out);

  function show(i) {
    const ty = TYPES[i];
    const size = ty.fields.reduce((a, f) => a + f[1], 0);
    const grid = h('div.vgrid', { style: { gridTemplateColumns: 'repeat(8, minmax(28px, 1fr))', maxWidth: '520px' } });
    let off = 0;
    for (const [label, n, kind] of ty.fields) {
      for (let k = 0; k < n; k++) {
        const cell = h('div.cell.' + COLORS[kind], { title: `${label}, byte ${off}` }, k === 0 ? h('span', label) : h('span', { 'aria-hidden': 'true' }, '·'), h('small', String(off)));
        if (k === 0 && n > 1) cell.style.fontWeight = '600';
        cell.style.fontSize = '0.66rem';
        grid.append(cell);
        off++;
      }
    }
    if (!size) grid.append(h('div.cell.empty', { style: { gridColumn: 'span 8' } }, 'zero bytes'));
    out.innerHTML = '';
    out.append(
      grid,
      h('div.vout', `std::mem::size_of::<${ty.t.startsWith('struct') || ty.t.startsWith('#') || ty.t.startsWith('enum') ? ty.t.match(/(?:struct|enum) (\w+)/)[1] : ty.t}>()  == ${size}\nstd::mem::align_of::<…>() == ${ty.align}`),
      ty.note ? h('p', { style: { marginTop: '8px', fontSize: 'var(--fs-1)', color: 'var(--ink-2)' } }, ty.note) : null,
    );
  }
  select.addEventListener('change', () => show(Number(select.value)));
  show(TYPES.findIndex((x) => x.t === 'String'));
  select.value = String(TYPES.findIndex((x) => x.t === 'String'));
}
