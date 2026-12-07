// Push into a Vec and watch len, capacity and reallocations.

import { h, panel } from './kit.js';

export function mount(frame) {
  const body = panel(frame, 'How a Vec grows', 'A Vec is (pointer, length, capacity). Push past the capacity and it allocates a bigger buffer, usually double, copies the elements over and frees the old one.');
  let len = 0;
  let cap = 0;
  let addr = 0x5a10;
  let items = [];
  let next = 1;
  const log = [];

  const header = h('div.vout');
  const cells = h('div.vgrid', { style: { gridTemplateColumns: 'repeat(auto-fill, minmax(40px, 1fr))', marginTop: '10px' } });
  const logEl = h('div.vout', { style: { maxHeight: '140px', overflow: 'auto' } });
  const controls = h('div.vrow',
    btn('push(x)', push), btn('pop()', pop), btn('shrink_to_fit()', shrink),
    btn('Vec::with_capacity(10)', () => reset(10)), btn('Vec::new()', () => reset(0)),
  );
  body.append(controls, header, cells, logEl);

  function btn(label, fn) {
    const b = h('button.vbtn', { type: 'button' }, label);
    b.addEventListener('click', fn);
    return b;
  }

  function realloc(newCap, why) {
    const old = addr;
    addr += 0x40 + cap * 4;
    log.unshift(cap === 0
      ? `allocate ${newCap * 4} bytes at 0x${addr.toString(16)} (cap 0 -> ${newCap})`
      : `${why}: cap ${cap} -> ${newCap}, copy ${len} items 0x${old.toString(16)} -> 0x${addr.toString(16)}, free old buffer`);
    cap = newCap;
  }

  function push() {
    if (len === cap) realloc(cap === 0 ? 4 : cap * 2, 'grow');
    items.push(next++);
    len++;
    paint(len - 1);
  }

  function pop() {
    if (!len) {
      log.unshift('pop() on an empty Vec returns None');
      return paint();
    }
    const v = items.pop();
    len--;
    log.unshift(`pop() -> Some(${v}); capacity stays ${cap}`);
    paint();
  }

  function shrink() {
    if (cap === len) {
      log.unshift('shrink_to_fit(): already tight');
      return paint();
    }
    if (len === 0) {
      log.unshift(`shrink_to_fit(): free the buffer, cap ${cap} -> 0`);
      cap = 0;
    } else realloc(len, 'shrink_to_fit');
    paint();
  }

  function reset(c) {
    items = [];
    len = 0;
    cap = 0;
    next = 1;
    log.length = 0;
    if (c) realloc(c, 'with_capacity');
    else log.unshift('Vec::new() does not allocate until the first push');
    paint();
  }

  function paint(fresh = -1) {
    header.textContent = `v: Vec<i32> { ptr: ${cap ? '0x' + addr.toString(16) : 'dangling (no allocation)'}, len: ${len}, cap: ${cap} }`;
    cells.innerHTML = '';
    for (let i = 0; i < cap; i++) {
      const filled = i < len;
      cells.append(h('div.cell' + (i === fresh ? '.hot' : filled ? '.ok' : '.empty'), filled ? String(items[i]) : '–', h('small', `[${i}]`)));
    }
    if (!cap) cells.append(h('div.cell.empty', { style: { gridColumn: '1 / -1' } }, 'no heap buffer'));
    logEl.textContent = log.slice(0, 12).join('\n') || 'Press push(x).';
  }

  reset(0);
}
