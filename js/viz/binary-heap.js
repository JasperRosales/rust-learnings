// BinaryHeap is a max-heap stored in a Vec: watch push sift up and pop sift down.

import { h, panel, canvas, text, S } from './kit.js';

export function mount(frame) {
  const body = panel(frame, 'BinaryHeap: a tree stored in a Vec', 'The largest value is always at index 0. Children of index i live at 2i+1 and 2i+2. push adds at the end and swaps upward; pop moves the last item to the top and swaps downward.');
  let heap = [42, 30, 17, 12, 25, 9];
  let lit = new Set();
  const input = h('input.vinput', { type: 'number', value: '35', style: { width: '5em' }, 'aria-label': 'Value to push' });
  const tree = h('div');
  const arr = h('div.vgrid', { style: { gridTemplateColumns: 'repeat(auto-fill, minmax(44px, 1fr))', margin: '8px 0' } });
  const log = h('div.vout');
  const pushBtn = h('button.vbtn.primary', { type: 'button' }, 'push');
  const popBtn = h('button.vbtn', { type: 'button' }, 'pop()');
  const randBtn = h('button.vbtn', { type: 'button' }, 'push random');
  body.append(h('div.vrow', input, pushBtn, randBtn, popBtn), tree, arr, log);

  function push(v) {
    if (heap.length >= 15) { log.textContent = 'This demo stops at 15 items so the tree fits. Pop a few.'; return; }
    heap.push(v);
    let i = heap.length - 1;
    const path = [i];
    const swaps = [];
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p] >= heap[i]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      swaps.push(`${heap[i]}↔${heap[p]}`);
      i = p;
      path.push(i);
    }
    lit = new Set(path);
    log.textContent = `push(${v}): placed at index ${heap.length - 1}, sifted up ${swaps.length} time(s)${swaps.length ? ': ' + swaps.join(', ') : ''}. O(log n).`;
    paint();
  }

  function pop() {
    if (!heap.length) { log.textContent = 'pop() -> None (empty heap)'; lit = new Set(); return paint(); }
    const top = heap[0];
    const last = heap.pop();
    const path = [];
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      path.push(0);
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l] > heap[m]) m = l;
        if (r < heap.length && heap[r] > heap[m]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
        path.push(i);
      }
    }
    lit = new Set(path);
    log.textContent = `pop() -> Some(${top}). Moved ${last} to the top, then sifted it down ${Math.max(0, path.length - 1)} level(s).`;
    paint();
  }

  function paint() {
    const W = 460;
    const levels = Math.max(1, Math.ceil(Math.log2(heap.length + 1)));
    const svg = canvas(W, levels * 62 + 10, 'Heap drawn as a tree');
    const pos = heap.map((_, i) => {
      const d = Math.floor(Math.log2(i + 1));
      const first = 2 ** d - 1;
      const slots = 2 ** d;
      return { x: ((i - first + 0.5) / slots) * W, y: 28 + d * 62 };
    });
    heap.forEach((_, i) => {
      if (i === 0) return;
      const p = pos[(i - 1) >> 1];
      svg.append(S('line', { x1: p.x, y1: p.y, x2: pos[i].x, y2: pos[i].y, class: 'line' }));
    });
    heap.forEach((v, i) => {
      svg.append(S('circle', { cx: pos[i].x, cy: pos[i].y, r: 19, class: `vbox ${lit.has(i) ? 'oxide' : i === 0 ? 'ok' : ''}` }));
      svg.append(text(pos[i].x, pos[i].y + 4, v, 'bold', 'middle'));
      svg.append(text(pos[i].x + 22, pos[i].y - 12, `[${i}]`, 'tiny'));
    });
    tree.innerHTML = '';
    tree.append(svg);
    arr.innerHTML = '';
    heap.forEach((v, i) => arr.append(h('div.cell' + (lit.has(i) ? '.hot' : i === 0 ? '.ok' : ''), String(v), h('small', `[${i}]`))));
  }

  pushBtn.addEventListener('click', () => push(Math.trunc(Number(input.value) || 0)));
  randBtn.addEventListener('click', () => push(1 + Math.floor(Math.random() * 99)));
  popBtn.addEventListener('click', pop);
  log.textContent = 'heap.peek() == Some(&42). Push a value to watch it sift up.';
  paint();
}
