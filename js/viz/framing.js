// TCP is a byte stream: read() boundaries are arbitrary. Framing puts
// message boundaries back, by delimiter or by length prefix.

import { h, panel } from './kit.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

export function mount(frame) {
  const body = panel(frame, 'Message framing over a byte stream', 'You write three messages. TCP delivers the bytes in order, but each read() returns whatever happens to be in the buffer: half a message, or two at once. Reshuffle the reads and watch the decoder rebuild the messages anyway.');
  const msgsInput = h('input.vinput', { type: 'text', value: 'hello, rust, sockets are fun', style: { width: '100%', maxWidth: '340px' }, 'aria-label': 'Messages, comma separated' });
  const modeTabs = h('div.vtabs');
  const shuffle = h('button.vbtn.primary', { type: 'button' }, 'Reshuffle read sizes');
  const streamEl = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '2px', margin: '10px 0' } });
  const readsEl = h('div.vout');
  body.append(h('div.vrow', h('label', 'messages (comma separated)'), msgsInput), modeTabs, h('div.vrow', shuffle), streamEl, readsEl);

  let mode = 'len';
  let cuts = [];
  for (const [m, label] of [['len', 'u16 length prefix (big-endian)'], ['line', 'newline delimiter']]) {
    const b = h('button.vbtn', { type: 'button', 'data-m': m }, label);
    b.addEventListener('click', () => { mode = m; reshuffle(); });
    modeTabs.append(b);
  }

  function encode() {
    const msgs = msgsInput.value.split(',').map((s) => s.trim()).filter(Boolean);
    const parts = [];
    for (const m of msgs) {
      const bytes = enc.encode(m);
      if (mode === 'len') {
        parts.push({ kind: 'hdr', bytes: [bytes.length >> 8, bytes.length & 255] });
        parts.push({ kind: 'body', bytes: [...bytes] });
      } else {
        parts.push({ kind: 'body', bytes: [...bytes] });
        parts.push({ kind: 'hdr', bytes: [10] });
      }
    }
    return parts;
  }

  function reshuffle() {
    const total = encode().reduce((a, p) => a + p.bytes.length, 0);
    cuts = [];
    let at = 0;
    while (at < total) {
      at += 1 + Math.floor(Math.random() * 9);
      cuts.push(Math.min(at, total));
    }
    paint();
  }

  function paint() {
    modeTabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
    const parts = encode();
    const flat = [];
    parts.forEach((p) => p.bytes.forEach((b) => flat.push({ b, kind: p.kind })));
    const cutSet = new Set(cuts);
    streamEl.innerHTML = '';
    flat.forEach((x, i) => {
      const label = x.kind === 'hdr' ? (mode === 'len' ? x.b.toString(16).padStart(2, '0') : '\\n') : String.fromCharCode(x.b);
      const cell = h('div.cell.' + (x.kind === 'hdr' ? 'hot' : 'info'), { style: { padding: '3px 4px', minWidth: '22px' } }, label);
      if (cutSet.has(i + 1) && i + 1 < flat.length) cell.style.marginRight = '10px';
      if (cutSet.has(i + 1) && i + 1 < flat.length) cell.style.boxShadow = '6px 0 0 -4px var(--err)';
      streamEl.append(cell);
    });
    // decode read by read
    const lines = [];
    let buf = [];
    let start = 0;
    cuts.forEach((end, k) => {
      const chunk = flat.slice(start, end).map((x) => x.b);
      start = end;
      buf = buf.concat(chunk);
      const got = [];
      for (;;) {
        if (mode === 'len') {
          if (buf.length < 2) break;
          const len = (buf[0] << 8) | buf[1];
          if (buf.length < 2 + len) break;
          got.push(dec.decode(new Uint8Array(buf.slice(2, 2 + len))));
          buf = buf.slice(2 + len);
        } else {
          const nl = buf.indexOf(10);
          if (nl < 0) break;
          got.push(dec.decode(new Uint8Array(buf.slice(0, nl))));
          buf = buf.slice(nl + 1);
        }
      }
      lines.push(`read #${k + 1}: ${String(chunk.length).padStart(2)} bytes   ${got.length ? 'complete: ' + got.map((g) => JSON.stringify(g)).join(', ') : 'no full message yet'}   (buffered: ${buf.length})`);
    });
    readsEl.textContent = lines.join('\n');
  }

  shuffle.addEventListener('click', reshuffle);
  msgsInput.addEventListener('input', reshuffle);
  reshuffle();
}
