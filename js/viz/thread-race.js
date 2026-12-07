// A lost update: why unsynchronised counters break, and what fetch_add fixes.

import { h, stepper, canvas, box, text } from './kit.js';

const racy = [
  { t1: 'load 0', t2: '', mem: 0, regs: [0, null], note: 'Thread 1 reads the counter (0) into a CPU register.' },
  { t1: '', t2: 'load 0', mem: 0, regs: [0, 0], note: 'Before T1 writes back, the scheduler runs Thread 2. It also reads 0.' },
  { t1: 'add → 1', t2: '', mem: 0, regs: [1, 0], note: 'T1 adds one in its register.' },
  { t1: 'store 1', t2: '', mem: 1, regs: [1, 0], note: 'T1 writes 1 back to memory.' },
  { t1: '', t2: 'add → 1', mem: 1, regs: [1, 1], note: 'T2 adds one to its stale copy: 1.' },
  { t1: '', t2: 'store 1', mem: 1, regs: [1, 1], bad: true, note: '<span class="lbl err">lost update:</span> two increments ran, the counter says 1. In C this is a silent data race (undefined behaviour). In safe Rust the code that does this does not compile: you cannot share a <code>&amp;mut</code> between threads.' },
];

const atomic = [
  { t1: 'fetch_add(1)', t2: 'waits', mem: 1, regs: [0, null], note: '<code>fetch_add</code> is one indivisible read-modify-write instruction (<code>lock xadd</code> on x86). T1 gets the old value 0; memory is now 1.' },
  { t1: '', t2: 'fetch_add(1)', mem: 2, regs: [0, 1], note: 'T2\'s fetch_add cannot interleave with T1\'s. It sees 1 and leaves 2.' },
  { t1: '', t2: '', mem: 2, regs: [0, 1], good: true, note: '<span class="lbl ok">correct:</span> two increments, counter is 2, no lock needed. <code>Ordering</code> controls how this operation orders other memory accesses around it; for a plain counter <code>Relaxed</code> is enough.' },
];

export function mount(frame) {
  const tabs = h('div.vtabs', { style: { padding: '10px 14px 0', marginBottom: '0' } });
  let host = h('div');
  frame.append(host);
  const sets = [['Plain load / add / store', racy], ['AtomicUsize::fetch_add', atomic]];
  const show = (i) => {
    const fresh = h('div');
    host.replaceWith(fresh);
    host = fresh;
    stepper(host, { title: 'Two threads, one counter', steps: sets[i][1], render });
    host.querySelector('.viz-head').after(tabs);
    tabs.querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', k === i));
  };
  sets.forEach(([label], i) => {
    const b = h('button.vbtn', { type: 'button' }, label);
    b.addEventListener('click', () => show(i));
    tabs.append(b);
  });
  show(0);
}

function render(stage, st) {
  const svg = canvas(440, 170, 'Two threads updating one counter');
  [['Thread 1', st.t1, st.regs[0]], ['Thread 2', st.t2, st.regs[1]]].forEach(([name, op, reg], i) => {
    const x = i === 0 ? 6 : 300;
    svg.append(box(x, 10, 134, 74, op ? 'oxide' : ''));
    svg.append(text(x + 10, 30, name, 'bold'));
    svg.append(text(x + 10, 50, op || 'idle', op ? 'small' : 'tiny'));
    svg.append(text(x + 10, 70, `register: ${reg ?? '–'}`, 'tiny'));
  });
  const cls = st.bad ? 'err' : st.good ? 'ok' : 'warn';
  svg.append(box(160, 100, 120, 56, cls));
  svg.append(text(220, 122, 'counter', 'tiny', 'middle'));
  svg.append(text(220, 144, String(st.mem), 'bold', 'middle'));
  stage.innerHTML = '';
  stage.append(svg);
}
