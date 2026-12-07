// Raw HTTP/1.1 on the wire: click a part to see what it means.

import { h, panel } from './kit.js';

const CRLF = '\\r\\n';
const request = [
  ['method', 'GET', 'The method says what to do. GET reads; POST, PUT and DELETE change things.'],
  ['sp', ' ', ''],
  ['path', '/hello?name=ferris', 'The path and query string: which resource on the server.'],
  ['sp', ' ', ''],
  ['version', 'HTTP/1.1', 'Protocol version. HTTP/1.1 is plain text over TCP, which is why you can build it by hand.'],
  ['crlf', CRLF, 'Every line ends with carriage return + line feed: the bytes 0x0D 0x0A.'],
  ['header', 'Host: localhost:7878', 'Host is required in HTTP/1.1; one IP address can serve many sites.'],
  ['crlf', CRLF, ''],
  ['header', 'User-Agent: curl/8.5.0', 'Headers are "Name: value" lines. Names are case-insensitive.'],
  ['crlf', CRLF, ''],
  ['header', 'Accept: */*', ''],
  ['crlf', CRLF, ''],
  ['blank', CRLF, 'An empty line ends the headers. Your parser reads until it sees \\r\\n\\r\\n. A GET has no body, so the request is complete.'],
];
const response = [
  ['version', 'HTTP/1.1', 'The server answers in the same version.'],
  ['sp', ' ', ''],
  ['status', '200 OK', 'Status code plus a human-readable reason. 2xx success, 3xx redirect, 4xx client error, 5xx server error.'],
  ['crlf', CRLF, ''],
  ['header', 'Content-Type: text/plain; charset=utf-8', 'Tells the client how to interpret the body bytes.'],
  ['crlf', CRLF, ''],
  ['header', 'Content-Length: 14', 'Body length in bytes. Without it (or chunked encoding) the client cannot tell where the body ends on a kept-alive connection. This is framing again.'],
  ['crlf', CRLF, ''],
  ['blank', CRLF, 'Blank line: headers over, body next.'],
  ['body', 'Hello, ferris!', 'Exactly Content-Length bytes of body. Then the connection can carry the next request.'],
];

const COLORS = { method: 'hot', path: 'info', version: 'ok', status: 'ok', header: 'info', crlf: 'err', blank: 'err', body: 'hot', sp: '' };

export function mount(frame) {
  const body = panel(frame, 'HTTP/1.1 is just text over a TCP socket', 'This is the exact byte stream a browser and server exchange. Click any part.');
  const explain = h('div.viz-note', { 'aria-live': 'polite' }, 'Click a part of the request or response.');
  const block = (title, parts) => {
    const pre = h('pre.vout', { style: { lineHeight: '1.9', whiteSpace: 'pre-wrap' } });
    parts.forEach(([kind, txt, why]) => {
      if (kind === 'sp') { pre.append(' '); return; }
      const el = h('button.cell.' + (COLORS[kind] || 'info'), {
        type: 'button',
        style: { display: 'inline', padding: '1px 4px', margin: '0 1px', fontSize: '0.78rem', cursor: why ? 'pointer' : 'default' },
      }, txt);
      if (why) el.addEventListener('click', () => { explain.innerHTML = `<span class="lbl note">${kind}:</span> ${why}`; });
      pre.append(el);
      if (kind === 'crlf' || kind === 'blank') pre.append('\n');
    });
    return h('div', { style: { marginBottom: '10px' } }, h('div', { style: { fontSize: 'var(--fs-0)', color: 'var(--ink-2)' } }, title), pre);
  };
  body.append(block('request  (client → server)', request), block('response  (server → client)', response));
  frame.append(explain);
}
