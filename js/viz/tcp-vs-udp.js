// Send numbered messages over a lossy, reordering link with TCP and with UDP.

import { h, panel } from './kit.js';

export function mount(frame) {
  const body = panel(frame, 'TCP versus UDP on a bad network', 'Send six messages through a link that drops and reorders packets. TCP retransmits and delivers in order. UDP delivers whatever arrives, whenever it arrives.');
  const loss = h('input', { type: 'range', min: '0', max: '50', value: '25', 'aria-label': 'Loss percentage' });
  const lossLabel = h('span', { style: { fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-0)' } });
  const go = h('button.vbtn.primary', { type: 'button' }, 'Send 1..6');
  const lanes = h('div', { style: { display: 'grid', gap: '12px' } });
  body.append(h('div.vrow', go, h('label', 'packet loss'), loss, lossLabel), lanes);

  const mk = (name, desc) => {
    const track = h('div', { style: { position: 'relative', height: '46px', borderRadius: '8px', background: 'var(--bg)', border: '1px solid var(--line)', overflow: 'hidden' } });
    const got = h('div', { style: { fontFamily: 'var(--font-mono)', fontSize: '0.78rem', minHeight: '1.6em' } });
    const lane = h('div', h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-0)', marginBottom: '4px' } }, h('strong', name), h('span.muted', desc)), track, h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '4px' } }, h('span.muted', { style: { fontSize: 'var(--fs-0)' } }, 'app reads:'), got));
    lanes.append(lane);
    return { track, got };
  };
  const tcp = mk('TCP  (TcpStream)', 'reliable, ordered byte stream');
  const udp = mk('UDP  (UdpSocket)', 'independent datagrams, no guarantees');

  let running = false;
  const paintLoss = () => { lossLabel.textContent = `${loss.value}%`; };
  loss.addEventListener('input', paintLoss);
  paintLoss();

  go.addEventListener('click', () => {
    if (running) return;
    running = true;
    go.disabled = true;
    const p = Number(loss.value) / 100;
    run(p).finally(() => { running = false; go.disabled = false; });
  });

  async function run(p) {
    for (const l of [tcp, udp]) { l.track.innerHTML = ''; l.got.textContent = ''; }
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dur = reduce ? 300 : 1400;
    const fate = Array.from({ length: 6 }, () => ({ lost: Math.random() < p, delay: Math.random() * 500 }));

    // UDP: each datagram once, lost or delivered in arrival order.
    const udpGot = [];
    const udpRuns = fate.map((f, i) => fly(udp.track, i + 1, i * 220 + f.delay, dur, f.lost).then((ok) => {
      if (ok) { udpGot.push(i + 1); udp.got.textContent = udpGot.join(' '); }
    }));

    // TCP: lost segments are resent after a timeout; delivery to the app waits for gaps.
    const buffer = new Set();
    let nextSeq = 1;
    const tcpGot = [];
    const deliver = () => {
      while (buffer.has(nextSeq)) { tcpGot.push(nextSeq); buffer.delete(nextSeq); nextSeq++; }
      tcp.got.innerHTML = tcpGot.join(' ') + (buffer.size ? ` <span class="warn">(holding ${[...buffer].sort().join(',')} until the gap fills)</span>` : '');
    };
    const tcpRuns = fate.map(async (f, i) => {
      let lost = f.lost;
      let start = i * 220 + f.delay;
      let attempt = 0;
      for (;;) {
        const ok = await fly(tcp.track, i + 1, start, dur, lost, attempt > 0);
        if (ok) { buffer.add(i + 1); deliver(); return; }
        attempt++;
        start = 600; // retransmission timeout
        lost = Math.random() < p / 2;
      }
    });
    await Promise.all([...udpRuns, ...tcpRuns]);
    const missing = 6 - udpGot.length;
    udp.got.innerHTML = (udpGot.join(' ') || '(nothing)') + (missing ? ` <span class="err">(${missing} lost forever)</span>` : '') +
      (udpGot.some((v, k) => k && v < udpGot[k - 1]) ? ' <span class="warn">(out of order)</span>' : '');
  }

  function fly(track, n, delay, dur, lost, retry) {
    return new Promise((resolve) => {
      setTimeout(() => {
        const dot = h('div.cell' + (retry ? '.warn' : '.info'), { style: { position: 'absolute', top: '8px', left: '4px', padding: '3px 7px', transition: `left ${dur}ms linear, opacity .3s` } }, String(n));
        track.append(dot);
        requestAnimationFrame(() => requestAnimationFrame(() => { dot.style.left = lost ? '48%' : 'calc(100% - 34px)'; }));
        setTimeout(() => {
          if (lost) {
            dot.textContent = '✕';
            dot.className = 'cell err';
            setTimeout(() => dot.remove(), 500);
            resolve(false);
          } else {
            dot.className = 'cell ok';
            setTimeout(() => dot.remove(), 900);
            resolve(true);
          }
        }, lost ? dur / 2 : dur);
      }, delay);
    });
  }
}
