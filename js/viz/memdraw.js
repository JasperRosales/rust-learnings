// Draws a stack (frames of variables) and a heap (allocations), with arrows
// from variables to what they point at. Used by several memory diagrams.
//
// state = {
//   frames: [{ name, vars: [{ name, type, val, state: 'live'|'moved'|'new', to: 'h1' | 'v:name' }] }],
//   heap:   [{ id, label, sub, state: 'live'|'freed'|'new' }],
// }

import { canvas, box, text, arrow, S } from './kit.js';

const ROW = 34;
const STACK_X = 4;
const STACK_W = 214;
const HEAP_X = 292;
const HEAP_W = 132;

export function drawMemory(stage, state) {
  const frames = state.frames || [];
  const heap = state.heap || [];
  const rows = frames.reduce((a, f) => a + Math.max(f.vars.length, 1) + 1, 0);
  const height = Math.max(40 + rows * ROW + frames.length * 10, 40 + heap.length * 56) + 10;
  const svg = canvas(HEAP_X + HEAP_W + 4, height, 'Stack and heap diagram');

  svg.append(text(STACK_X, 16, 'stack', 'head'), text(HEAP_X, 16, 'heap', 'head'));

  const varPos = new Map();
  const arrows = [];
  let y = 30;
  for (const f of frames) {
    const n = Math.max(f.vars.length, 1);
    const fh = n * ROW + 26;
    svg.append(box(STACK_X, y, STACK_W, fh, 'frame' + (f.state === 'new' ? ' oxide' : ''), 4));
    svg.append(text(STACK_X + 8, y + 15, `${f.name}()`, 'small bold'));
    let vy = y + 22;
    for (const v of f.vars) {
      const cls = v.state === 'moved' ? 'dead' : v.state === 'new' ? 'oxide' : v.state === 'err' ? 'err' : '';
      svg.append(box(STACK_X + 8, vy, STACK_W - 16, ROW - 6, cls, 4));
      svg.append(text(STACK_X + 16, vy + 18, v.name, v.state === 'moved' ? 'strike' : 'bold'));
      if (v.type) svg.append(text(STACK_X + 16 + v.name.length * 7.6 + 6, vy + 18, `: ${v.type}`, 'tiny'));
      const valText = v.state === 'moved' ? 'moved' : v.val ?? '';
      svg.append(text(STACK_X + STACK_W - 16, vy + 18, valText, v.state === 'moved' ? 'tiny' : 'small', 'end'));
      varPos.set(v.name, { x: STACK_X + 8, y: vy + (ROW - 6) / 2, right: STACK_X + STACK_W - 8 });
      if (v.to && v.state !== 'moved') arrows.push({ from: v.name, to: v.to, kind: v.ref ? 'info' : 'ink' });
      vy += ROW;
    }
    y += fh + 10;
  }

  const heapPos = new Map();
  let hy = 30;
  for (const b of heap) {
    const cls = b.state === 'freed' ? 'dead' : b.state === 'new' ? 'oxide' : 'warn';
    svg.append(box(HEAP_X, hy, HEAP_W, 44, cls, 4));
    svg.append(text(HEAP_X + HEAP_W / 2, hy + 19, b.label, b.state === 'freed' ? 'strike' : 'bold', 'middle'));
    svg.append(text(HEAP_X + HEAP_W / 2, hy + 35, b.state === 'freed' ? 'freed (dropped)' : b.sub || '', 'tiny', 'middle'));
    heapPos.set(b.id, { x: HEAP_X, y: hy + 22, freed: b.state === 'freed' });
    hy += 56;
  }

  for (const a of arrows) {
    const from = varPos.get(a.from);
    if (!from) continue;
    if (a.to.startsWith('v:')) {
      const to = varPos.get(a.to.slice(2));
      if (!to) continue;
      const bend = 18 + Math.abs(from.y - to.y) * 0.15;
      svg.append(S('path', {
        d: `M${from.x} ${from.y} C${from.x - bend} ${from.y} ${to.x - bend} ${to.y} ${to.x} ${to.y}`,
        fill: 'none', class: 'stroke-info', 'stroke-width': 2, 'marker-end': 'url(#ah-info)',
      }));
      continue;
    }
    const to = heapPos.get(a.to);
    if (!to) continue;
    svg.append(arrow(from.right, from.y, to.x - 2, to.y, to.freed ? 'err' : 'ink', { curve: 40, dash: to.freed }));
  }

  stage.innerHTML = '';
  stage.append(svg);
}
