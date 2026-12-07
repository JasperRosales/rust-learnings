// Threads competing for a Mutex or an RwLock.

import { h, panel } from './kit.js';

const THREADS = ['T1', 'T2', 'T3', 'T4'];

export function mount(frame) {
  const body = panel(frame, 'Mutex versus RwLock', 'Ask for the lock from different threads and watch who gets in and who waits. A Mutex admits one thread at a time. An RwLock admits many readers or exactly one writer.');
  let mode = 'mutex';
  let holders = []; // {t, kind: 'read'|'write'}
  let queue = [];
  const log = [];

  const modeBar = h('div.vtabs');
  const grid = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' } });
  const state = h('div.vout');
  body.append(modeBar, grid, state);

  for (const [m, label] of [['mutex', 'Mutex<Vec<i32>>'], ['rwlock', 'RwLock<Vec<i32>>']]) {
    const b = h('button.vbtn', { type: 'button', 'data-m': m }, label);
    b.addEventListener('click', () => { mode = m; holders = []; queue = []; log.length = 0; paint(); });
    modeBar.append(b);
  }

  const status = (t) => holders.find((x) => x.t === t) ? 'holding' : queue.find((x) => x.t === t) ? 'waiting' : 'idle';

  function canEnter(kind) {
    if (mode === 'mutex' || kind === 'write') return holders.length === 0;
    return !holders.some((x) => x.kind === 'write') && !queue.some((x) => x.kind === 'write');
  }

  function request(t, kind) {
    if (status(t) !== 'idle') return;
    const call = mode === 'mutex' ? 'lock()' : kind === 'read' ? 'read()' : 'write()';
    if (canEnter(kind) && queue.length === 0) {
      holders.push({ t, kind });
      log.unshift(`${t}: ${call} -> got the guard`);
    } else {
      queue.push({ t, kind });
      log.unshift(`${t}: ${call} -> blocks, waiting`);
    }
    paint();
  }

  function release(t) {
    const i = holders.findIndex((x) => x.t === t);
    if (i < 0) return;
    holders.splice(i, 1);
    log.unshift(`${t}: guard dropped -> lock released`);
    // Admit waiters in order: one writer, or a run of readers.
    while (queue.length && canEnterFromQueue(queue[0].kind)) {
      const w = queue.shift();
      holders.push(w);
      log.unshift(`${w.t}: woke up and got the ${mode === 'mutex' ? 'lock' : w.kind + ' lock'}`);
      if (mode === 'mutex' || w.kind === 'write') break;
    }
    paint();
  }

  function canEnterFromQueue(kind) {
    if (mode === 'mutex' || kind === 'write') return holders.length === 0;
    return !holders.some((x) => x.kind === 'write');
  }

  function paint() {
    modeBar.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
    grid.innerHTML = '';
    for (const t of THREADS) {
      const st = status(t);
      const held = holders.find((x) => x.t === t);
      const card = h('div.cell' + (st === 'holding' ? '.ok' : st === 'waiting' ? '.err' : ''), { style: { textAlign: 'left', padding: '8px' } },
        h('strong', t), h('small', st === 'holding' ? `holds ${mode === 'mutex' ? 'MutexGuard' : held.kind === 'read' ? 'read guard' : 'write guard'}` : st));
      const row = h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '6px' } });
      if (st === 'idle') {
        if (mode === 'mutex') row.append(btn('lock()', () => request(t, 'write')));
        else row.append(btn('read()', () => request(t, 'read')), btn('write()', () => request(t, 'write')));
      } else if (st === 'holding') row.append(btn('drop(guard)', () => release(t)));
      card.append(row);
      grid.append(card);
    }
    const who = holders.map((x) => (mode === 'rwlock' ? `${x.t}(${x.kind})` : x.t)).join(', ') || 'nobody';
    const waiting = queue.map((x) => (mode === 'rwlock' ? `${x.t}(${x.kind})` : x.t)).join(', ') || 'nobody';
    state.textContent = `inside: ${who}\nwaiting: ${waiting}\n\n${log.slice(0, 6).join('\n')}`;
  }

  function btn(label, fn) {
    const b = h('button.vbtn', { type: 'button' }, label);
    b.addEventListener('click', fn);
    return b;
  }
  paint();
}
