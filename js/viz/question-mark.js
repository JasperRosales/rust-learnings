// The ? operator: unwrap Ok and keep going, or convert the error and return.

import { h, stepper, canvas, box, text, arrow, S } from './kit.js';

const code = `fn read_port(config: &str) -> Result<u16, ConfigError> {
    let line = find_key(config, "port")?;
    let port = line.trim().parse::<u16>()?;
    Ok(port)
}

fn main() {
    match read_port(INPUT) {
        Ok(p) => println!("listening on {p}"),
        Err(e) => println!("bad config: {e}"),
    }
}`;

const scenarios = [
  {
    name: 'INPUT = "port = 8080"',
    steps: [
      { line: 8, note: '<code>main</code> calls <code>read_port</code>. Its return type promises a <code>Result</code>, which is what makes <code>?</code> legal inside it.', vars: [] },
      { line: 2, expr: 'find_key(config, "port")  ==  Ok(" 8080")', branch: 'ok', vars: [['line', '" 8080"']], note: 'The call returned <code>Ok</code>. <code>?</code> unwraps it, so <code>line</code> is a plain <code>&amp;str</code>, not a <code>Result</code>.' },
      { line: 3, expr: '" 8080".trim().parse::<u16>()  ==  Ok(8080)', branch: 'ok', vars: [['line', '" 8080"'], ['port', '8080']], note: 'Parsing succeeds; <code>?</code> unwraps again.' },
      { line: 4, vars: [['line', '" 8080"'], ['port', '8080']], ret: 'Ok(8080)', note: 'Every step succeeded, so the function wraps the value in <code>Ok</code> and returns it.' },
      { line: 9, vars: [], output: 'listening on 8080', note: 'The caller matches on the <code>Result</code> and takes the <code>Ok</code> arm.' },
    ],
  },
  {
    name: 'INPUT = "port = http"',
    steps: [
      { line: 8, note: '<code>main</code> calls <code>read_port</code> with a port that is not a number.', vars: [] },
      { line: 2, expr: 'find_key(config, "port")  ==  Ok(" http")', branch: 'ok', vars: [['line', '" http"']], note: 'The key exists, so this <code>?</code> unwraps to <code>" http"</code>.' },
      { line: 3, error: true, expr: '"http".parse::<u16>()  ==  Err(ParseIntError { InvalidDigit })', branch: 'err', vars: [['line', '" http"']], ret: 'Err(ConfigError::BadPort(..))', note: '<span class="lbl err">early return:</span> <code>?</code> sees <code>Err</code>. It calls <code>From::from(e)</code> to turn the <code>ParseIntError</code> into the function\'s <code>ConfigError</code>, then returns. Line 4 never runs.' },
      { line: 10, vars: [], output: 'bad config: port is not a number: invalid digit found in string', note: 'The caller gets the converted error and takes the <code>Err</code> arm.' },
    ],
  },
  {
    name: 'INPUT = "host = x"',
    steps: [
      { line: 8, note: '<code>main</code> calls <code>read_port</code> with no port line at all.', vars: [] },
      { line: 2, error: true, expr: 'find_key(config, "port")  ==  Err(ConfigError::Missing("port"))', branch: 'err', vars: [], ret: 'Err(ConfigError::Missing("port"))', note: '<span class="lbl err">early return:</span> the very first <code>?</code> hits an <code>Err</code>. It is already a <code>ConfigError</code>, so <code>From::from</code> is the identity conversion. Lines 3 and 4 never run.' },
      { line: 10, vars: [], output: 'bad config: missing key: port', note: 'Same caller code handles every failure path. That is the point of <code>?</code>: errors travel up, logic stays flat.' },
    ],
  },
];

function render(stage, st) {
  const svg = canvas(440, 270, 'How the ? operator branches');
  if (st.expr) {
    svg.append(box(10, 8, 420, 34, st.branch === 'err' ? 'err' : 'ok'));
    svg.append(text(220, 29, st.expr, 'small', 'middle'));
    svg.append(arrow(220, 42, 220, 62, 'ink'));
    svg.append(S('path', { d: 'M220 64 L246 86 L220 108 L194 86 Z', class: 'vbox oxide' }));
    svg.append(text(220, 91, '?', 'bold oxide', 'middle'));
    const okOn = st.branch === 'ok';
    svg.append(arrow(194, 86, 118, 120, okOn ? 'ok' : 'ink', { dash: !okOn }));
    svg.append(arrow(246, 86, 322, 120, okOn ? 'ink' : 'err', { dash: okOn }));
    svg.append(box(10, 122, 200, 46, okOn ? 'ok' : 'dead'));
    svg.append(text(110, 141, 'Ok(v)  →  v', 'bold', 'middle'));
    svg.append(text(110, 158, 'keep going', 'tiny', 'middle'));
    svg.append(box(230, 122, 200, 46, okOn ? 'dead' : 'err'));
    svg.append(text(330, 141, 'Err(e)  →  return', 'bold', 'middle'));
    svg.append(text(330, 158, 'Err(From::from(e))', 'tiny', 'middle'));
  } else {
    svg.append(text(10, 24, st.output ? 'stdout' : 'no ? on this line', 'head'));
    if (st.output) {
      svg.append(box(10, 34, 420, 34, st.output.startsWith('bad') ? 'err' : 'ok'));
      svg.append(text(22, 55, st.output, 'small'));
    }
  }
  const y0 = 196;
  svg.append(text(10, y0, 'locals in read_port', 'head'));
  const vars = st.vars || [];
  if (!vars.length) svg.append(text(10, y0 + 22, '(none yet)', 'tiny'));
  vars.forEach(([k, v], i) => svg.append(text(10, y0 + 22 + i * 18, `${k} = ${v}`, 'small')));
  if (st.ret) {
    svg.append(text(250, y0, 'returns', 'head'));
    svg.append(box(250, y0 + 8, 180, 30, st.ret.startsWith('Ok') ? 'ok' : 'err'));
    svg.append(text(340, y0 + 28, st.ret.length > 26 ? st.ret.slice(0, 25) + '…' : st.ret, 'small', 'middle'));
  }
  stage.innerHTML = '';
  stage.append(svg);
}

export function mount(frame) {
  const tabs = h('div.vtabs', { style: { padding: '10px 14px 0', marginBottom: '0' } });
  let host = h('div');
  frame.append(host);
  const show = (i) => {
    const fresh = h('div');
    host.replaceWith(fresh);
    host = fresh;
    stepper(host, { title: 'The ? operator, step by step', code, steps: scenarios[i].steps, render });
    host.querySelector('.viz-head').after(tabs);
    tabs.querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', k === i));
  };
  scenarios.forEach((sc, i) => {
    const b = h('button.vbtn', { type: 'button' }, sc.name);
    b.addEventListener('click', () => show(i));
    tabs.append(b);
  });
  show(0);
}
