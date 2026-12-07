// mpsc: many producers send into one queue, one consumer receives.

import { h, panel } from './kit.js';

export function mount(frame) {
  const body = panel(frame, 'An mpsc channel', 'Two producer threads own Sender clones; main owns the Receiver. recv() blocks on an empty queue while any Sender is alive, and returns Err once every Sender is dropped and the queue is empty.');
  let bound = 0; // 0 = unbounded channel(), else sync_channel(bound)
  let senders = { tx1: true, tx2: true };
  let queue = [];
  let n = 1;
  let blocked = null;
  let received = [];
  const log = [];

  const kindBar = h('div.vtabs');
  const lanes = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', alignItems: 'center' } });
  const out = h('div.vout');
  body.append(kindBar, lanes, out);

  for (const [b, label] of [[0, 'mpsc::channel()'], [2, 'mpsc::sync_channel(2)']]) {
    const btn = h('button.vbtn', { type: 'button', 'data-b': b }, label);
    btn.addEventListener('click', () => { bound = b; reset(); });
    kindBar.append(btn);
  }

  function reset() {
    senders = { tx1: true, tx2: true };
    queue = [];
    n = 1;
    blocked = null;
    received = [];
    log.length = 0;
    paint();
  }

  function send(tx) {
    if (!senders[tx]) return;
    if (bound && queue.length >= bound) {
      log.unshift(`${tx}.send(${n}) blocks: the bounded queue is full (backpressure)`);
      return paint();
    }
    queue.push({ v: n, from: tx });
    log.unshift(`${tx}.send(${n}) -> Ok(())`);
    n++;
    if (blocked) {
      const m = queue.shift();
      received.push(m.v);
      log.unshift(`main wakes up: recv() -> Ok(${m.v})`);
      blocked = null;
    }
    paint();
  }

  function recv() {
    if (queue.length) {
      const m = queue.shift();
      received.push(m.v);
      log.unshift(`rx.recv() -> Ok(${m.v})  (sent by ${m.from})`);
    } else if (senders.tx1 || senders.tx2) {
      blocked = true;
      log.unshift('rx.recv() blocks: queue empty but a Sender is still alive');
    } else {
      log.unshift('rx.recv() -> Err(RecvError): all Senders dropped. A `for msg in rx` loop ends here.');
    }
    paint();
  }

  function drop(tx) {
    if (!senders[tx]) return;
    senders[tx] = false;
    log.unshift(`drop(${tx})`);
    if (blocked && !senders.tx1 && !senders.tx2 && !queue.length) {
      blocked = null;
      log.unshift('main wakes up: recv() -> Err(RecvError), the channel is closed');
    }
    paint();
  }

  function btn(label, fn, disabled) {
    const b = h('button.vbtn', { type: 'button', disabled: !!disabled }, label);
    b.addEventListener('click', fn);
    return b;
  }

  function producer(tx) {
    const alive = senders[tx];
    return h('div.cell' + (alive ? '.info' : '.empty'), { style: { padding: '8px', textAlign: 'left' } },
      h('strong', `thread ${tx === 'tx1' ? 'A' : 'B'}`), h('small', alive ? `owns ${tx}: Sender<i32>` : `${tx} dropped`),
      h('div', { style: { display: 'flex', gap: '4px', marginTop: '6px', flexWrap: 'wrap' } },
        btn('send', () => send(tx), !alive), btn('drop', () => drop(tx), !alive)));
  }

  function paint() {
    kindBar.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.b) === bound));
    lanes.innerHTML = '';
    const left = h('div', { style: { display: 'grid', gap: '8px' } }, producer('tx1'), producer('tx2'));
    const slots = bound || Math.max(queue.length, 4);
    const pipe = h('div', { style: { display: 'flex', gap: '4px', justifyContent: 'flex-end', flexWrap: 'wrap', padding: '10px', border: '2px dashed var(--line)', borderRadius: '10px', minHeight: '56px', alignItems: 'center' } });
    for (let i = slots - 1; i >= 0; i--) {
      const m = queue[i];
      pipe.append(h('div.cell' + (m ? '.hot' : '.empty'), { style: { minWidth: '38px' } }, m ? String(m.v) : '·', h('small', m ? m.from : '')));
    }
    const mid = h('div', h('div', { style: { fontSize: 'var(--fs-0)', color: 'var(--ink-3)', textAlign: 'center', marginBottom: '4px' } }, bound ? `queue (capacity ${bound}) → front` : 'queue (unbounded) → front'), pipe);
    const right = h('div.cell' + (blocked ? '.err' : '.ok'), { style: { padding: '8px', textAlign: 'left' } },
      h('strong', 'main'), h('small', blocked ? 'blocked in recv()' : 'owns rx: Receiver<i32>'),
      h('div', { style: { marginTop: '6px' } }, btn('recv()', recv, blocked)));
    lanes.append(left, mid, right);
    out.textContent = `received so far: [${received.join(', ')}]\n\n${log.slice(0, 7).join('\n')}`;
  }
  reset();
}
