// A TCP connection's life: handshake, data, and the four-way close,
// lined up with the std::net calls that trigger each step.

import { stepper, canvas, box, text, arrow } from './kit.js';

const code = `// server
let listener = TcpListener::bind("127.0.0.1:7878")?;
let (mut conn, peer) = listener.accept()?;
let n = conn.read(&mut buf)?;
conn.write_all(b"pong")?;
let n = conn.read(&mut buf)?; // Ok(0): client closed
drop(conn);

// client
let mut stream = TcpStream::connect("127.0.0.1:7878")?;
stream.write_all(b"ping")?;
stream.read(&mut buf)?;
drop(stream);`;

// msgs: [fromClient, label, color]
const steps = [
  { line: 2, c: 'CLOSED', s: 'LISTEN', msgs: [], note: '<code>bind</code> + listen: the server socket claims port 7878 and the kernel starts accepting connections into a backlog queue. No client yet.' },
  { line: 10, c: 'SYN_SENT', s: 'LISTEN', msgs: [[true, 'SYN  seq=x', 'info']], note: '<code>TcpStream::connect</code> sends a SYN (synchronise) with a random starting sequence number x. connect() is now blocked, waiting.' },
  { line: 10, c: 'SYN_SENT', s: 'SYN_RCVD', msgs: [[true, 'SYN  seq=x', 'info'], [false, 'SYN-ACK  seq=y ack=x+1', 'info']], note: 'The server\'s <b>kernel</b> answers with SYN-ACK. Your server code has not run yet: the handshake happens below <code>accept()</code>.' },
  { line: 10, c: 'ESTABLISHED', s: 'ESTABLISHED', msgs: [[true, 'SYN  seq=x', 'info'], [false, 'SYN-ACK  seq=y ack=x+1', 'info'], [true, 'ACK  ack=y+1', 'info']], note: 'The client ACKs. Three-way handshake complete; <code>connect()</code> returns <code>Ok(stream)</code>. The connection waits in the server\'s accept queue.' },
  { line: 3, c: 'ESTABLISHED', s: 'ESTABLISHED', msgs: [], note: '<code>accept()</code> pops the finished connection and returns a <b>new</b> socket (<code>conn</code>) plus the peer address. The listener keeps listening for others.' },
  { line: [11, 4], c: 'ESTABLISHED', s: 'ESTABLISHED', msgs: [[true, 'PSH "ping"  seq=x+1', 'ok'], [false, 'ACK', 'ink']], note: '<code>write_all(b"ping")</code> sends a data segment. The receiving kernel ACKs it and buffers it until <code>read()</code> copies it out.' },
  { line: [5, 12], c: 'ESTABLISHED', s: 'ESTABLISHED', msgs: [[false, 'PSH "pong"', 'ok'], [true, 'ACK', 'ink']], note: 'Data flows the other way on the same connection. TCP is full duplex: both sides can send at any time.' },
  { line: 13, c: 'FIN_WAIT_1', s: 'CLOSE_WAIT', msgs: [[true, 'FIN', 'warn']], note: 'Dropping <code>stream</code> closes the socket: the client sends FIN, meaning "I will send no more".' },
  { line: 6, c: 'FIN_WAIT_2', s: 'CLOSE_WAIT', msgs: [[true, 'FIN', 'warn'], [false, 'ACK', 'ink']], note: 'The server kernel ACKs. Now the server\'s <code>read()</code> returns <code>Ok(0)</code>: <b>zero bytes means end of stream</b>. Every TCP read loop must handle it.' },
  { line: 7, c: 'TIME_WAIT', s: 'LAST_ACK', msgs: [[false, 'FIN', 'warn'], [true, 'ACK', 'ink']], note: 'The server drops <code>conn</code>, sending its own FIN. The client ACKs and waits in TIME_WAIT (up to a few minutes) so stray old segments die out.' },
  { line: [], c: 'CLOSED', s: 'CLOSED', msgs: [], note: 'Both sides closed. Because of RAII, you never call <code>close()</code> in Rust: the socket closes when its owner is dropped.' },
];

function render(stage, st) {
  const svg = canvas(440, 300, 'TCP sequence diagram');
  const CX = 80;
  const SX = 360;
  svg.append(text(CX, 16, 'client', 'bold', 'middle'), text(SX, 16, 'server', 'bold', 'middle'));
  const stateBox = (x, s) => {
    const cls = s === 'ESTABLISHED' ? 'ok' : s === 'CLOSED' ? 'dead' : s === 'LISTEN' ? 'info' : 'warn';
    svg.append(box(x - 66, 24, 132, 26, cls, 13));
    svg.append(text(x, 41, s, 'small bold', 'middle'));
  };
  stateBox(CX, st.c);
  stateBox(SX, st.s);
  svg.append(arrow(CX, 54, CX, 292, 'ink', { dash: true, width: 1.2 }));
  svg.append(arrow(SX, 54, SX, 292, 'ink', { dash: true, width: 1.2 }));
  st.msgs.forEach(([fromClient, label, color], i) => {
    const y1 = 74 + i * 66;
    const y2 = y1 + 40;
    const [x1, x2] = fromClient ? [CX + 4, SX - 4] : [SX - 4, CX + 4];
    const p = arrow(x1, y1, x2, y2, color, { width: 2.2 });
    p.classList.add('pop');
    svg.append(p);
    const t = text((CX + SX) / 2, (y1 + y2) / 2 - 8, label, 'small bold', 'middle');
    svg.append(t);
  });
  if (!st.msgs.length) svg.append(text(220, 170, st.c === 'CLOSED' && st.s === 'CLOSED' ? 'connection gone' : 'no packets on the wire for this step', 'tiny', 'middle'));
  stage.innerHTML = '';
  stage.append(svg);
}

export function mount(frame) {
  stepper(frame, { title: 'A TCP connection, start to finish', code, steps, render });
}
