// Registry of interactive diagrams. Each module is loaded only when a lesson
// uses it, and exports `mount(el)`.

import { h } from '../dom.js';

const loaders = {
  'ownership': () => import('./ownership.js'),
  'stack-heap': () => import('./stack-heap.js'),
  'borrow-timeline': () => import('./borrow-timeline.js'),
  'memory-layout': () => import('./memory-layout.js'),
  'int-bits': () => import('./int-bits.js'),
  'utf8': () => import('./utf8.js'),
  'vec-growth': () => import('./vec-growth.js'),
  'binary-heap': () => import('./binary-heap.js'),
  'rc-count': () => import('./rc-count.js'),
  'locks': () => import('./locks.js'),
  'channels': () => import('./channels.js'),
  'question-mark': () => import('./question-mark.js'),
  'async-executor': () => import('./async-executor.js'),
  'dispatch': () => import('./dispatch.js'),
  'net-layers': () => import('./net-layers.js'),
  'tcp-handshake': () => import('./tcp-handshake.js'),
  'tcp-vs-udp': () => import('./tcp-vs-udp.js'),
  'byte-order': () => import('./byte-order.js'),
  'framing': () => import('./framing.js'),
  'http-anatomy': () => import('./http-anatomy.js'),
  'module-tree': () => import('./module-tree.js'),
  'thread-race': () => import('./thread-race.js'),
};

export function mountViz(slot, name) {
  const load = loaders[name];
  const frame = h('div.viz', { 'data-name': name });
  slot.replaceWith(frame);
  if (!load) {
    frame.textContent = `Unknown diagram: ${name}`;
    return;
  }
  frame.innerHTML = '<p class="viz-loading">Loading diagram…</p>';
  load()
    .then((m) => {
      frame.innerHTML = '';
      m.mount(frame);
    })
    .catch((e) => {
      frame.innerHTML = `<p class="viz-loading">This diagram failed to load (${e.message}). Reload the page to try again.</p>`;
    });
}
