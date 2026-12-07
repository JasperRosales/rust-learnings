// Encapsulation: your bytes get wrapped in TCP, IP and Ethernet headers.

import { stepper, canvas, box, text, S } from './kit.js';

const code = `use std::io::Write;
use std::net::TcpStream;

fn main() -> std::io::Result<()> {
    let mut stream = TcpStream::connect("93.184.215.14:80")?;
    stream.write_all(b"GET / HTTP/1.1\\r\\nHost: example.com\\r\\n\\r\\n")?;
    Ok(())
}`;

const LAYERS = [
  { key: 'app', name: 'Application', who: 'your Rust code', hdr: null, color: 'ok' },
  { key: 'tcp', name: 'Transport (TCP)', who: 'OS kernel', hdr: 'TCP header: src port 52814 → dst port 80, seq 1, ack 1, flags PSH|ACK, window 64240', color: 'info' },
  { key: 'ip', name: 'Network (IP)', who: 'OS kernel', hdr: 'IPv4 header: 192.168.1.20 → 93.184.215.14, TTL 64, protocol 6 (TCP)', color: 'warn' },
  { key: 'eth', name: 'Link (Ethernet / Wi-Fi)', who: 'driver + network card', hdr: 'Ethernet: dst MAC (your router) ← src MAC (your card), type 0x0800 (IPv4)', color: 'oxide' },
];

const steps = [
  { line: 6, depth: 1, note: 'Your program only produces <b>bytes</b>: an HTTP request. <code>write_all</code> hands them to the kernel through the socket. That is the entire Application layer.' },
  { line: 6, depth: 2, note: 'The kernel\'s TCP code wraps the bytes in a <b>segment</b>. The header carries ports (which program), sequence numbers (ordering, retransmission) and flags. Ports are how one machine runs many network programs at once.' },
  { line: 6, depth: 3, note: 'IP wraps the segment in a <b>packet</b> with source and destination addresses. Routers along the path only read this header to decide where it goes next.' },
  { line: 6, depth: 4, note: 'The link layer wraps the packet in a <b>frame</b> addressed to the next hop (your router), not the final server. The network card turns it into electrical, radio or light signals.' },
  { line: 6, depth: 4, wire: true, note: 'On the wire. Each router strips the link frame, reads the IP header, and re-wraps it for the next hop. TCP and your bytes ride along untouched.' },
  { line: 5, depth: 1, server: true, note: 'At the server the layers are peeled in reverse, and the bytes come out of <code>read()</code> on the server\'s socket. A socket is the program\'s handle on one end of this pipeline: an (IP address, port) pair plus kernel buffers.' },
];

function render(stage, st) {
  const svg = canvas(440, 290, 'Network layers wrapping a message');
  const shown = LAYERS.slice(0, st.depth);
  // nested boxes: outermost layer first
  const order = [...shown].reverse();
  order.forEach((L, i) => {
    const inset = i * 16;
    svg.append(box(6 + inset, 10 + inset * 1.7, 428 - inset * 2, 200 - inset * 3.4, L.color));
    svg.append(text(14 + inset, 26 + inset * 1.7, `${L.name}: ${L.who}`, 'tiny'));
  });
  const inner = (shown.length - 1) * 16;
  const payloadY = 10 + inner * 1.7 + 26;
  svg.append(text(16 + inner, payloadY + 12, 'GET / HTTP/1.1\\r\\nHost: example.com\\r\\n\\r\\n', 'small bold'));
  // header list
  let y = 228;
  const headers = shown.filter((L) => L.hdr).reverse();
  if (st.server) {
    svg.append(text(6, y, 'server side: headers removed, bytes delivered to read()', 'small ok'));
  } else {
    headers.forEach((L) => {
      svg.append(S('rect', { x: 6, y: y - 10, width: 10, height: 10, rx: 2, class: `vbox ${L.color}` }));
      svg.append(text(22, y, L.hdr, 'tiny'));
      y += 16;
    });
  }
  if (st.wire) {
    svg.append(text(434, 26, '→ 0101 1101 0010 …', 'small oxide', 'end'));
  }
  stage.innerHTML = '';
  stage.append(svg);
}

export function mount(frame) {
  stepper(frame, { title: 'Encapsulation: what happens to write_all', code, steps, render });
}
